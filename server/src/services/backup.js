// 系统备份：全量 pg_dump 与按项目 SQL 补丁；仅由管理员路由调用。
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, realpath, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { config } from '../config/index.js'
import { pool } from '../db/pool.js'
import { ERR, HttpError } from '../utils/resp.js'

const run = promisify(execFile)
// 通过 stdin 写入内容，避免口令出现在命令行参数中。
const runWithInput = (cmd, args, input, opts = {}) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, opts)
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.stderr.on('data', (d) => { stderr += d })
  child.on('error', reject)
  child.on('close', (code) => {
    if (code === 0) resolve({ stdout, stderr })
    else reject(new Error(stderr || `${cmd} 退出码 ${code}`))
  })
  child.stdin.on('error', reject)
  child.stdin.end(input)
})
const SKIP_TABLES = new Set(['backup_config', 'backup_records', 'schema_migrations'])
const quoteIdent = (value) => `"${String(value).replaceAll('"', '""')}"`
const quoteLiteral = (value) => `'${String(value).replaceAll("'", "''")}'`
const tableKey = (schema, table) => `${schema}.${table}`
const normalizeRegclass = (value) => {
  const cleaned = String(value).replaceAll('"', '')
  return cleaned.includes('.') ? cleaned : `public.${cleaned}`
}

function arrayLiteral(values) {
  const items = values.map((v) => `"${String(v).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`)
  return `${quoteLiteral(`{${items.join(',')}}`)}::text[]`
}

// pg 驱动把 PostgreSQL 的 date 读成 UTC 前一天的 Date（2026-01-01 → 2025-12-31T16:00:00Z），
// 因此 date 类型必须按本地日历日格式化；timestamptz 用 UTC ISO 字符串。
function dateLiteral(value) {
  const y = value.getFullYear()
  const m = String(value.getMonth() + 1).padStart(2, '0')
  const d = String(value.getDate()).padStart(2, '0')
  return quoteLiteral(`${y}-${m}-${d}`)
}

// date/timestamptz 字段由 pg 驱动读成 Date，必须转成正确字面量，
// 否则 String(v) 会得到 "Thu Jan 01 2026 00:00:00 GMT+0800 (中国标准时间)" 而无法被 PostgreSQL 解析。
function scalarToSql(value, base = '') {
  if (value === null || value === undefined) return 'NULL'
  if (value instanceof Date) return base === 'date' ? dateLiteral(value) : quoteLiteral(value.toISOString())
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  return quoteLiteral(value)
}

function toSqlValue(value, column = {}) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  const udt = String(column.udt_name || '').toLowerCase()
  if (value instanceof Date) return udt === 'date' ? dateLiteral(value) : quoteLiteral(value.toISOString())
  if (udt === 'jsonb' || udt === 'json') return `${quoteLiteral(JSON.stringify(value))}::${udt}`
  if (Array.isArray(value)) {
    if (udt.startsWith('_')) {
      const base = udt.slice(1)
      return `ARRAY[${value.map((v) => scalarToSql(v, base)).join(',')}]::${quoteIdent(base)}[]`
    }
    return `${quoteLiteral(JSON.stringify(value))}::jsonb`
  }
  if (typeof value === 'object') return `${quoteLiteral(JSON.stringify(value))}::jsonb`
  return quoteLiteral(value)
}

// 兼容旧版项目备份 SQL：date[] 元素曾被写成 JS Date.toString()，
// PostgreSQL 无法解析，恢复前按原时区日历日转成 YYYY-MM-DD（原文本自带单引号，这里只替换日期内容）。
function normalizeLegacySql(sql) {
  const jsDate = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT([+-]\d{4}) \([^)]*\)/g
  return String(sql).replace(jsDate, (match, offset) => {
    const d = new Date(match)
    if (Number.isNaN(d.getTime())) return match
    // Date.toString() 带时区，toISOString 会偏移；按原 GMT 偏移还原本地日历日。
    const sign = offset.startsWith('-') ? -1 : 1
    const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5))
    const local = new Date(d.getTime() + sign * minutes * 60 * 1000)
    return local.toISOString().slice(0, 10)
  })
}

// 项目备份 SQL 恢复：执行失败时给出明确原因，避免统一变成“服务器内部错误”。
async function executeRestoreSql(sql) {
  try {
    await pool.query(normalizeLegacySql(sql))
  } catch (err) {
    const detail = String(err?.message || err).split('\n')[0]
    throw new HttpError(400, ERR.VALIDATION, `备份文件恢复失败：${detail}`)
  }
}

function normalizeBackupDir(value) {
  const input = typeof value === 'string' ? value.trim() : ''
  if (!input) return { input: '', resolved: config.backupDir }
  const resolved = path.isAbsolute(input)
    ? path.resolve(input)
    : path.resolve(config.projectRoot, input)
  return { input, resolved }
}

function isInsideDir(base, target) {
  const rel = path.relative(base, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

// 备份目录不得指向项目根、Web 静态目录、上传目录或源码目录，防止转储被公开下载。
// 允许配置的备份目录（默认项目根下的 backups）及其子目录，否则留空用默认目录也会被误判。
function assertSafeBackupBase(dir) {
  const resolved = path.resolve(dir)
  if (isInsideDir(path.resolve(config.backupDir), resolved)) return
  const forbidden = [
    config.projectRoot,
    config.publicDir,
    config.uploadDir,
    path.resolve(config.projectRoot, 'server'),
    path.resolve(config.projectRoot, 'web'),
  ]
  if (forbidden.some((root) => isInsideDir(path.resolve(root), resolved))) {
    throw new HttpError(400, ERR.VALIDATION, '备份目录不能指向项目根、Web、上传或源码目录')
  }
}

// 写入前解析真实路径并再次校验，防止符号链接把备份写进上述禁止目录。
async function resolveBackupTarget(input) {
  const candidate = path.resolve(String(input || ''))
  await mkdir(candidate, { recursive: true })
  const real = await realpath(candidate)
  assertSafeBackupBase(real)
  return real
}

// 所有来自请求的路径必须先 realpath 再确认位于配置备份目录内，符号链接也不得越界。
async function resolveInsideBackupDir(input, { allowMissing = false } = {}) {
  const base = path.resolve(config.backupDir)
  await mkdir(base, { recursive: true })
  const realBase = await realpath(base)
  const candidate = path.resolve(String(input || ''))
  if (!isInsideDir(realBase, candidate)) {
    throw new HttpError(403, ERR.FORBIDDEN, '路径超出备份目录')
  }
  const real = await realpath(candidate).catch(() => {
    if (allowMissing) return candidate
    throw new HttpError(404, ERR.NOT_FOUND, '目录或文件不存在')
  })
  if (!isInsideDir(realBase, real)) {
    throw new HttpError(403, ERR.FORBIDDEN, '路径超出备份目录')
  }
  return real
}

function computeNextRun(cfg, from = new Date()) {
  const next = new Date(from)
  if (cfg.frequency === 'interval') {
    return new Date(next.getTime() + Number(cfg.interval_hours || 24) * 3600 * 1000)
  }
  next.setHours(Number(cfg.hour || 0), Number(cfg.minute || 0), 0, 0)
  if (next <= from) next.setDate(next.getDate() + 1)
  return next
}

async function normalizeProjects(scope, projects) {
  if (scope !== 'all' && scope !== 'projects') {
    throw new HttpError(400, ERR.VALIDATION, '备份范围只能是 all 或 projects')
  }
  if (scope === 'all') return []
  const list = [...new Set((Array.isArray(projects) ? projects : []).map(String).filter((p) => p && p !== 'ALL'))]
  if (!list.length) throw new HttpError(400, ERR.VALIDATION, '按项目备份时请至少选择一个具体项目')
  const { rows } = await pool.query('SELECT code FROM projects WHERE code = ANY($1::text[])', [list])
  const found = new Set(rows.map((r) => r.code))
  const invalid = list.filter((code) => !found.has(code))
  if (invalid.length) throw new HttpError(400, ERR.VALIDATION, `项目不存在：${invalid.join('、')}`)
  return list
}

function parseRow(row) {
  if (!row) return null
  return {
    ...row,
    projects: Array.isArray(row.projects) ? row.projects : (() => {
      try { return JSON.parse(row.projects) } catch { return [] }
    })(),
    size_bytes: row.size_bytes === null ? null : Number(row.size_bytes),
  }
}

export async function getBackupConfig() {
  const { rows } = await pool.query('SELECT * FROM backup_config WHERE id=1')
  return parseRow(rows[0])
}

export async function browseBackupPath(inputPath = '', kind = 'dir') {
  const rawPath = typeof inputPath === 'string' ? inputPath.trim() : ''
  const current = await resolveInsideBackupDir(rawPath || config.backupDir)
  let info
  try { info = await stat(current) } catch {
    throw new HttpError(400, ERR.VALIDATION, '目录不存在或不可访问')
  }
  if (!info.isDirectory()) throw new HttpError(400, ERR.VALIDATION, '浏览路径必须是目录')

  const entries = await readdir(current, { withFileTypes: true })
  const items = []
  for (const entry of entries) {
    const entryPath = path.join(current, entry.name)
    if (entry.isDirectory()) {
      items.push({ name: entry.name, path: entryPath, type: 'dir' })
      continue
    }
    if (kind !== 'file' || !entry.isFile()) continue
    if (!['.dump', '.sql'].includes(path.extname(entry.name).toLowerCase())) continue
    const fileInfo = await stat(entryPath)
    items.push({
      name: entry.name, path: entryPath, type: 'file',
      size_bytes: fileInfo.size, modified_at: fileInfo.mtime,
    })
  }
  items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1)))
  return {
    current,
    parent: path.dirname(current),
    root: path.parse(current).root,
    items,
  }
}

export async function saveBackupConfig(payload = {}, actor = '') {
  const enabled = payload.enabled !== false
  const frequency = payload.frequency === 'interval' ? 'interval' : 'daily'
  const scope = payload.scope === 'projects' ? 'projects' : 'all'
  const hour = Number(payload.hour ?? 2)
  const minute = Number(payload.minute ?? 0)
  const intervalHours = Number(payload.interval_hours ?? 24)
  const retentionDays = Number(payload.retention_days ?? 30)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new HttpError(400, ERR.VALIDATION, '小时须为 0-23')
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new HttpError(400, ERR.VALIDATION, '分钟须为 0-59')
  if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 720) throw new HttpError(400, ERR.VALIDATION, '备份间隔须为 1-720 小时')
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) throw new HttpError(400, ERR.VALIDATION, '保留天数须为 1-365')
  const backupDir = normalizeBackupDir(payload.backup_dir)
  assertSafeBackupBase(backupDir.resolved)
  const projects = await normalizeProjects(scope, payload.projects)
  const nextRunAt = enabled ? computeNextRun({ frequency, hour, minute, interval_hours: intervalHours }) : null
  const { rows } = await pool.query(
    `UPDATE backup_config SET enabled=$1, frequency=$2, hour=$3, minute=$4, interval_hours=$5,
       scope=$6, projects=$7, backup_dir=$8, retention_days=$9, next_run_at=$10, updated_by=$11, updated_at=now()
     WHERE id=1 RETURNING *`,
    [enabled, frequency, hour, minute, intervalHours, scope, JSON.stringify(projects), backupDir.input, retentionDays, nextRunAt, actor],
  )
  return parseRow(rows[0])
}

export async function markAutoSchedule(status = 'running') {
  const cfg = await getBackupConfig()
  if (!cfg) return
  const nextRunAt = cfg.enabled ? computeNextRun(cfg) : null
  await pool.query(
    `UPDATE backup_config SET last_run_at=now(), last_status=$1, next_run_at=$2 WHERE id=1`,
    [status, nextRunAt],
  )
}

export async function listBackupRecords(limit = 100) {
  const size = Math.max(1, Math.min(500, Number(limit) || 100))
  const { rows } = await pool.query(
    `SELECT id, mode, scope, projects, status, file_name, file_format, size_bytes, checksum,
            backup_dir, started_at, finished_at, triggered_by, error, restored_at, restored_by
     FROM backup_records ORDER BY started_at DESC, id DESC LIMIT $1`, [size],
  )
  return rows.map(parseRow)
}

export async function getBackupStats() {
  const { rows } = await pool.query(`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE status='success')::int AS success,
           count(*) FILTER (WHERE status='failed')::int AS failed,
           count(*) FILTER (WHERE status='running')::int AS running,
           count(*) FILTER (WHERE mode='auto')::int AS auto_count,
           count(*) FILTER (WHERE mode='manual')::int AS manual_count,
           COALESCE(sum(size_bytes) FILTER (WHERE status='success'),0)::bigint AS total_bytes,
           max(started_at) FILTER (WHERE status='success') AS last_success_at
     FROM backup_records`)
  return { ...rows[0], total_bytes: Number(rows[0].total_bytes) }
}

export async function getBackupRecord(id) {
  const { rows } = await pool.query('SELECT * FROM backup_records WHERE id=$1', [id])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '备份记录不存在')
  return parseRow(rows[0])
}

function pgEnv() {
  return { ...process.env, PGPASSWORD: config.db.password || '' }
}

async function dockerPg(tool, args) {
  // 口令写入容器内临时 .pgpass（仅通过 stdin 传输），argv 中只出现文件路径。
  const passFile = `/tmp/issuests-pgpass-${randomUUID()}`
  if (config.db.password) {
    await runWithInput('docker', [
      'exec', '-i', config.postgresContainer, 'sh', '-c',
      `umask 077 && cat > ${passFile} && chmod 600 ${passFile}`,
    ], `${config.db.host === 'postgres' ? '*' : config.db.host}:${config.db.port}:*:${config.db.user}:${config.db.password}\n`,
    { env: process.env })
  }
  try {
    return await run('docker', [
      'exec', ...(config.db.password ? ['-e', `PGPASSFILE=${passFile}`] : []), config.postgresContainer,
      tool, '-U', config.db.user, '-d', config.db.database, ...args,
    ], { env: process.env, maxBuffer: 32 * 1024 * 1024 })
  } finally {
    if (config.db.password) {
      await run('docker', ['exec', config.postgresContainer, 'rm', '-f', passFile]).catch(() => {})
    }
  }
}

async function localPg(tool, args) {
  return run(tool, [
    '-h', config.db.host, '-p', String(config.db.port), '-U', config.db.user,
    '-d', config.db.database, ...args,
  ], { env: pgEnv(), maxBuffer: 32 * 1024 * 1024 })
}

async function createFullDump(recordId, backupDir) {
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
  const fileName = `full-${stamp}-${recordId}.dump`
  const localPath = path.join(backupDir, fileName)
  if (config.postgresContainer) {
    const containerPath = `/tmp/issuests-backup-${randomUUID()}.dump`
    await dockerPg('pg_dump', ['-Fc', '--no-owner', '--no-privileges', '-f', containerPath])
    await run('docker', ['cp', `${config.postgresContainer}:${containerPath}`, localPath])
    await run('docker', ['exec', config.postgresContainer, 'rm', '-f', containerPath])
  } else {
    await localPg('pg_dump', ['-Fc', '--no-owner', '--no-privileges', '-f', localPath])
  }
  return localPath
}

async function listPublicTables() {
  const { rows } = await pool.query(`
    SELECT table_schema AS schema, table_name AS table
    FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE'
    ORDER BY table_name`)
  return rows.filter((r) => !SKIP_TABLES.has(r.table))
}

async function listColumns(schema, table) {
  const { rows } = await pool.query(`
    SELECT column_name, udt_name, is_generated, is_identity, identity_generation, column_default
    FROM information_schema.columns
    WHERE table_schema=$1 AND table_name=$2
    ORDER BY ordinal_position`, [schema, table])
  return rows
}

async function listPrimaryKeys(schema, table) {
  const { rows } = await pool.query(`
    SELECT a.attname AS column_name
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid = format('%I.%I',$1::text,$2::text)::regclass AND i.indisprimary
    ORDER BY a.attnum`, [schema, table])
  return rows.map((r) => r.column_name)
}

async function listForeignKeys() {
  const { rows } = await pool.query(`
    SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid=c.connamespace
    WHERE c.contype='f' AND n.nspname='public'`)
  return rows.map((r) => ({ child: normalizeRegclass(r.child), parent: normalizeRegclass(r.parent) }))
}

function projectCondition(table, columns, arrSql) {
  if (table === 'projects') return `${quoteIdent('code')} = ANY(${arrSql})`
  const parts = []
  for (const column of columns) {
    const name = column.column_name
    if (name === 'project' || name === 'project_code') {
      parts.push(`${quoteIdent(name)} = ANY(${arrSql})`)
    } else if (name === 'projects') {
      if (String(column.udt_name).toLowerCase() === 'jsonb') {
        parts.push(`(${quoteIdent(name)} ?| ${arrSql} AND NOT ${quoteIdent(name)} ? 'ALL')`)
      } else {
        parts.push(`(${quoteIdent(name)} && ${arrSql} AND NOT ${quoteIdent(name)} @> ARRAY['ALL']::text[])`)
      }
    }
  }
  return parts.length ? `(${parts.join(' OR ')})` : ''
}

function sortForDelete(keys, foreignKeys) {
  const remaining = new Set(keys)
  const ordered = []
  const edges = foreignKeys.filter((e) => remaining.has(e.child) && remaining.has(e.parent))
  while (remaining.size) {
    const candidates = [...remaining].filter((key) => !edges.some((e) => e.parent === key && remaining.has(e.child)))
    const picked = candidates.length ? candidates : [[...remaining][0]]
    for (const key of picked) { ordered.push(key); remaining.delete(key) }
  }
  return ordered
}

async function buildProjectSql(projects) {
  const arrSql = arrayLiteral(projects)
  const tables = await listPublicTables()
  const foreignKeys = await listForeignKeys()
  const blocks = []
  for (const item of tables) {
    const columns = await listColumns(item.schema, item.table)
    const condition = projectCondition(item.table, columns, arrSql)
    if (!condition) continue
    const { rows } = await pool.query(
      `SELECT * FROM ${quoteIdent(item.schema)}.${quoteIdent(item.table)} WHERE ${condition} ORDER BY 1`,
    )
    if (!rows.length) continue
    const columnMap = new Map(columns.map((c) => [c.column_name, c]))
    const generated = new Set(columns.filter((c) => c.is_generated === 'ALWAYS').map((c) => c.column_name))
    const insertCols = columns.map((c) => c.column_name).filter((c) => !generated.has(c))
    const identityAlways = columns.some((c) => c.is_identity === 'YES' && c.identity_generation === 'ALWAYS')
    const primaryKeys = await listPrimaryKeys(item.schema, item.table)
    const hasConflict = primaryKeys.length && primaryKeys.every((c) => insertCols.includes(c))
    const updates = insertCols.filter((c) => !primaryKeys.includes(c))
    const conflict = hasConflict
      ? (updates.length
        ? `ON CONFLICT (${primaryKeys.map(quoteIdent).join(',')}) DO UPDATE SET ${updates.map((c) => `${quoteIdent(c)}=EXCLUDED.${quoteIdent(c)}`).join(', ')}`
        : `ON CONFLICT (${primaryKeys.map(quoteIdent).join(',')}) DO NOTHING`)
      : 'ON CONFLICT DO NOTHING'
    const target = `${quoteIdent(item.schema)}.${quoteIdent(item.table)}`
    const inserts = rows.map((row) => {
      const values = insertCols.map((c) => toSqlValue(row[c], columnMap.get(c))).join(', ')
      return `INSERT INTO ${target} (${insertCols.map(quoteIdent).join(', ')})${identityAlways ? ' OVERRIDING SYSTEM VALUE' : ''} VALUES (${values}) ${conflict};`
    }).join('\n')
    const deleteSql = item.table === 'projects' ? '' : `DELETE FROM ${target} WHERE ${condition};`
    blocks.push({
      key: tableKey(item.schema, item.table),
      schema: item.schema,
      table: item.table,
      columns,
      deleteSql,
      insertSql: inserts,
    })
  }

  const deleteOrder = sortForDelete(blocks.map((b) => b.key), foreignKeys)
  const byKey = new Map(blocks.map((b) => [b.key, b]))
  const deleteLines = deleteOrder.map((key) => byKey.get(key).deleteSql).filter(Boolean)
  const insertLines = [...deleteOrder].reverse().map((key) => byKey.get(key).insertSql).filter(Boolean)
  const sequenceLines = []
  for (const block of blocks) {
    for (const column of block.columns) {
      if (!String(column.column_default || '').toLowerCase().startsWith('nextval')) continue
      const { rows } = await pool.query(
        `SELECT pg_get_serial_sequence(format('%I.%I',$1::text,$2::text),$3) AS seq`,
        [block.schema, block.table, column.column_name],
      )
      const seq = rows[0]?.seq
      if (!seq) continue
      const target = `${quoteIdent(block.schema)}.${quoteIdent(block.table)}`
      sequenceLines.push(
        `SELECT setval(${quoteLiteral(seq)}, GREATEST((SELECT COALESCE(MAX(${quoteIdent(column.column_name)}),0) FROM ${target}),1), true);`,
      )
    }
  }

  const header = [
    '-- IssueTS 项目备份（项目维度补丁）',
    `-- 项目：${projects.join('、')}`,
    `-- 生成时间：${new Date().toISOString()}`,
    '-- 说明：本文件只包含所选项目的业务数据，恢复时不会删除其他项目数据。',
    '',
  ].join('\n')
  return `${header}\nBEGIN;\n\n${deleteLines.join('\n')}\n\n${insertLines.join('\n')}\n\n${sequenceLines.join('\n')}\nCOMMIT;\n`
}

async function createProjectDump(recordId, projects, backupDir) {
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
  const fileName = `projects-${stamp}-${recordId}.sql`
  const localPath = path.join(backupDir, fileName)
  await writeFile(localPath, await buildProjectSql(projects), 'utf8')
  return localPath
}

async function cleanupExpired() {
  const cfg = await getBackupConfig()
  if (!cfg) return
  const { rows } = await pool.query(
    `SELECT id, file_path FROM backup_records
     WHERE file_path IS NOT NULL AND started_at < now() - ($1::int * INTERVAL '1 day')`,
    [cfg.retention_days],
  )
  for (const row of rows) {
    try { await unlink(row.file_path) } catch { /* 文件可能已清理 */ }
  }
  if (rows.length) {
    await pool.query(`UPDATE backup_records SET file_path=NULL, file_name=NULL WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id)])
  }
}

export async function runBackup(payload = {}, actor = '') {
  const scope = payload.scope === 'projects' ? 'projects' : 'all'
  const mode = payload.mode === 'auto' ? 'auto' : 'manual'
  const backupDir = normalizeBackupDir(payload.backup_dir)
  assertSafeBackupBase(backupDir.resolved)
  backupDir.resolved = await resolveBackupTarget(backupDir.resolved)
  const projects = await normalizeProjects(scope, payload.projects)
  const { rows } = await pool.query(
    `INSERT INTO backup_records(mode, scope, projects, status, triggered_by, backup_dir)
     VALUES ($1,$2,$3,'running',$4,$5) RETURNING *`,
    [mode, scope, JSON.stringify(projects), actor, backupDir.input],
  )
  const record = parseRow(rows[0])
  try {
    await mkdir(backupDir.resolved, { recursive: true })
    const filePath = scope === 'all'
      ? await createFullDump(record.id, backupDir.resolved)
      : await createProjectDump(record.id, projects, backupDir.resolved)
    const content = await readFile(filePath)
    const checksum = createHash('sha256').update(content).digest('hex')
    const info = await stat(filePath)
    const { rows: saved } = await pool.query(
      `UPDATE backup_records SET status='success', file_name=$1, file_path=$2, file_format=$3,
         size_bytes=$4, checksum=$5, finished_at=now()
       WHERE id=$6 RETURNING *`,
      [path.basename(filePath), filePath, scope === 'all' ? 'dump' : 'sql', info.size, checksum, record.id],
    )
    await cleanupExpired()
    return parseRow(saved[0])
  } catch (err) {
    await pool.query(
      `UPDATE backup_records SET status='failed', error=$1, finished_at=now() WHERE id=$2`,
      [err?.message || String(err), record.id],
    )
    throw err
  }
}

async function restoreFullDump(record) {
  if (config.postgresContainer) {
    const containerPath = `/tmp/issuests-restore-${randomUUID()}.dump`
    await run('docker', ['cp', record.file_path, `${config.postgresContainer}:${containerPath}`])
    try {
      await dockerPg('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', containerPath])
    } finally {
      await run('docker', ['exec', config.postgresContainer, 'rm', '-f', containerPath])
    }
  } else {
    await localPg('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', record.file_path])
  }
}

export async function restoreBackup(id, actor = '') {
  const record = await getBackupRecord(id)
  if (record.status !== 'success' || !record.file_path) {
    throw new HttpError(400, ERR.VALIDATION, '仅成功的备份可以恢复，且备份文件必须存在')
  }
  const filePath = await resolveInsideBackupDir(record.file_path)
  try {
    await access(filePath)
  } catch {
    throw new HttpError(404, ERR.NOT_FOUND, '备份文件已不存在，无法恢复')
  }
  if (record.file_format === 'dump') {
    await restoreFullDump({ ...record, file_path: filePath })
  } else if (record.file_format === 'sql') {
    await executeRestoreSql(await readFile(filePath, 'utf8'))
  } else {
    throw new HttpError(400, ERR.VALIDATION, '未知备份文件格式')
  }
  const { rows } = await pool.query(
    `UPDATE backup_records SET restored_at=now(), restored_by=$1 WHERE id=$2 RETURNING *`, [actor, id],
  )
  return parseRow(rows[0])
}

export async function restoreBackupFile(filePath, actor = '') {
  const input = typeof filePath === 'string' ? filePath.trim() : ''
  if (!input) throw new HttpError(400, ERR.VALIDATION, '请选择要恢复的备份文件')
  const resolved = await resolveInsideBackupDir(input)
  const ext = path.extname(resolved).toLowerCase()
  if (!['.dump', '.sql'].includes(ext)) {
    throw new HttpError(400, ERR.VALIDATION, '仅支持恢复 .dump 或 .sql 备份文件')
  }
  let info
  try { info = await stat(resolved) } catch {
    throw new HttpError(404, ERR.NOT_FOUND, '备份文件不存在或不可访问')
  }
  if (!info.isFile()) throw new HttpError(400, ERR.VALIDATION, '所选路径不是文件')

  if (ext === '.dump') {
    await restoreFullDump({ file_path: resolved })
  } else {
    await executeRestoreSql(await readFile(resolved, 'utf8'))
  }
  await pool.query(
    `UPDATE backup_records SET restored_at=now(), restored_by=$1 WHERE file_path=$2`,
    [actor, resolved],
  )
  return { file_path: resolved, file_name: path.basename(resolved), size_bytes: info.size }
}

export async function getDownloadFile(id) {
  const record = await getBackupRecord(id)
  if (!record.file_path || !record.file_name) {
    throw new HttpError(404, ERR.NOT_FOUND, '备份文件不存在或已被清理')
  }
  const filePath = await resolveInsideBackupDir(record.file_path)
  try {
    await access(filePath)
  } catch {
    throw new HttpError(404, ERR.NOT_FOUND, '备份文件已不存在')
  }
  return { filePath, fileName: record.file_name }
}

export async function deleteBackupRecord(id) {
  const record = await getBackupRecord(id)
  if (record.status === 'running') {
    throw new HttpError(400, ERR.VALIDATION, '进行中的备份不能删除')
  }
  const filePath = record.file_path
    ? await resolveInsideBackupDir(record.file_path, { allowMissing: true })
    : null
  await pool.query('DELETE FROM backup_records WHERE id=$1', [id])
  if (filePath) {
    const { rows } = await pool.query(
      'SELECT count(*)::int AS count FROM backup_records WHERE file_path=$1', [record.file_path])
    if (!rows[0].count) {
      await unlink(filePath).catch((e) => {
        if (e?.code !== 'ENOENT') console.error('[backup] 删除备份文件失败', e.message)
      })
    }
  }
  return { id: Number(id), deleted: true }
}
