// 问题服务：列表/详情/增删改/批量/分配/留痕/日志/导入导出
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { ISSUE_WRITABLE_FIELDS, ISSUE_FIELD_LABELS, ISSUE_PERSON_FIELD_MAP } from '../constants/issueFields.js'
import { generateBusinessCode } from './codeGenerator.js'
import { invalidatePivotCache } from './stats.js'
import { assertProjectVisible } from '../middleware/scope.js'
import { normValue, toDateStr, isDateOnly } from '../utils/date.js'
import { parseProjectFilter, scopeWhere } from '../utils/projectFilter.js'
import { notifyIssueAssignmentChanges, notifyIssueResolved } from './issueNotices.js'
import {
  text, uniqueText, assertPersonnelCode, resolvePersonRef, personNameByCode, personCodeForName,
} from './personnelRefs.js'

// 字段中文名（issue_logs.field_label / 导出表头）统一来自 constants/issueFields.js
export const FIELD_LABELS = ISSUE_FIELD_LABELS

const ISSUE_DATE_FIELDS = ['reported_at', 'plan_start', 'plan_end', 'resolved_at', 'customer_test_done']

// 日期字段在写入前归一为 YYYY-MM-DD；空串视为清空。
function normalizeDateField(key, value) {
  if (!ISSUE_DATE_FIELDS.includes(key)) return value
  if (value === null || value === undefined || value === '') return null
  const normalized = toDateStr(value, '')
  if (!isDateOnly(normalized)) {
    throw new HttpError(400, ERR.VALIDATION, `${FIELD_LABELS[key] || key} 日期格式需为 YYYY-MM-DD`, [{ field: key }])
  }
  return normalized
}

// 对外统一返回纯日期字符串，避免 pg DATE 被序列化成带时间的 ISO。
function serializeIssue(row) {
  if (!row) return row
  const out = { ...row, meeting_board: !!row.meeting_board }
  for (const key of ISSUE_DATE_FIELDS) {
    if (out[key] !== null && out[key] !== undefined) out[key] = toDateStr(out[key], out[key])
  }
  return out
}

// 提醒是主流程之外的增强，写入失败不应回滚问题单变更。
async function safeNotify(fn) {
  try {
    return await fn()
  } catch (e) {
    console.error('[issues] 生成工作台提醒失败:', e.message)
    return null
  }
}

// 写入前把姓名/编码统一解析成 { 姓名列用于展示, 编码列用于关联 }。
// 前端仍可只传姓名：能从人员档案定位时一定写入编码，查不到时保留旧自由文本。
async function resolveIssuePersonRefs(body, old = null) {
  const payload = { ...body }
  for (const [key, codeKey] of Object.entries(ISSUE_PERSON_FIELD_MAP)) {
    const hasName = Object.prototype.hasOwnProperty.call(body, key)
    const hasCode = Object.prototype.hasOwnProperty.call(body, codeKey)
    if (!hasName && !hasCode) continue
    const name = hasName ? body[key] : undefined
    const code = hasCode ? body[codeKey] : undefined
    if (!text(name) && !text(code)) {
      payload[key] = name ?? null
      payload[codeKey] = null
      continue
    }
    // 历史值原样带回时允许已停用档案，避免无关编辑被卡住。
    const unchanged = old && normValue(old[key]) === normValue(name)
      && normValue(old[codeKey]) === normValue(code)
    const ref = await resolvePersonRef({ code, name }, { project: payload.project },
      { field: codeKey, label: FIELD_LABELS[key], allowDisabled: !!unchanged })
    payload[key] = ref.name || null
    payload[codeKey] = ref.code || null
  }
  return payload
}

// 日志同时保存展示值与关联编码，留痕可按人员编码追溯。
async function insertIssueLog(client, issue, seq, actor, key, before, after, beforeCode = null, afterCode = null) {
  await client.query(
    `INSERT INTO issue_logs(issue_id, issue_seq, changed_by, field_key, field_label,
                            before_value, after_value, before_code, after_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [issue.id, seq, actor, key, FIELD_LABELS[key] ?? key,
      before, after, beforeCode || null, afterCode || null])
}

// ---------- 单据写入时校验档案是否启用（历史值保持不变则允许） ----------
const DICT_ARCHIVE_KEYS = ['stage', 'type', 'module', 'priority', 'impact', 'status', 'pending_test', 'customer_test']

async function assertArchiveEnabled(sql, params, label) {
  const { rows } = await pool.query(`SELECT enabled FROM ${sql} WHERE ${params.where}`, params.values)
  if (rows.length && rows[0].enabled === false) {
    throw new HttpError(400, ERR.VALIDATION, `${label}档案已禁用，不能选择`, [{ field: params.field }])
  }
}

export async function assertIssueArchivesEnabled(body, old = null) {
  for (const [key, codeKey] of Object.entries(ISSUE_PERSON_FIELD_MAP)) {
    const value = body[key]
    const code = body[codeKey] !== undefined ? body[codeKey] : (value === undefined ? old?.[codeKey] : undefined)
    if (!text(value) && !text(code)) continue
    if (old && normValue(old[key]) === normValue(value) && normValue(old[codeKey]) === normValue(code)) continue
    if (text(code)) {
      await assertPersonnelCode(code, { field: codeKey, label: FIELD_LABELS[key] })
    } else if (!old || normValue(old[key]) !== normValue(value)) {
      // 无编码的历史自由文本沿用原姓名校验，避免误伤旧数据。
      await assertArchiveEnabled('personnel', {
        where: 'name=$1', values: [value], field: key,
      }, FIELD_LABELS[key])
    }
  }
  if (body.project && (!old || normValue(old.project) !== normValue(body.project))) {
    await assertArchiveEnabled('projects', { where: 'code=$1', values: [body.project], field: 'project' }, FIELD_LABELS.project)
  }
  const project = body.project ?? old?.project
  for (const key of DICT_ARCHIVE_KEYS) {
    const value = body[key]
    if (!value || (old && normValue(old[key]) === normValue(value))) continue
    const { rows } = await pool.query(
      'SELECT enabled, project_code FROM dict_items WHERE dict_key=$1 AND value=$2', [key, value])
    if (rows.length && rows[0].enabled === false) {
      throw new HttpError(400, ERR.VALIDATION, `${FIELD_LABELS[key]}档案已禁用，不能选择`, [{ field: key }])
    }
    if (rows.length && rows[0].project_code && project && rows[0].project_code !== project) {
      throw new HttpError(400, ERR.VALIDATION,
        `${FIELD_LABELS[key]}「${value}」仅适用于项目 ${rows[0].project_code}，不能用于 ${project}`, [{ field: key }])
    }
  }
}

// 表头筛选：空值选项的特殊标记（前后端约定；前端显示为「空值」）
export const EMPTY_MARK = '__EMPTY__'
// 多值筛选条件：支持空值标记 → col IS NULL / col = ''
function addMultiFilter(where, params, base, raw, date = false) {
  const parts = parseProjectFilter(raw)
  const wantEmpty = parts.includes(EMPTY_MARK)
  const vals = parts.filter((v) => v !== EMPTY_MARK)
  const ors = []
  if (vals.length) {
    params.push(vals)
    ors.push(`${date ? `${base}::text` : base} = ANY($${params.length})`)
  }
  if (wantEmpty) ors.push(date ? `${base} IS NULL` : `(${base} IS NULL OR ${base} = '')`)
  if (ors.length) where.push(`(${ors.join(' OR ')})`)
}

// ---------- 列表/导出共用的筛选条件（表头多选筛选 + scope） ----------
async function buildIssueWhere(query, scope) {
  const whereClauses = []
  const params = []
  const add = (sql, ...vals) => { params.push(...vals); whereClauses.push(sql.replace('?', `$${params.length}`)) }

  const scoped = scopeWhere(scope, 'project', params.length + 1)
  if (scoped.clause) {
    params.push(...scoped.params)
    whereClauses.push(scoped.clause)
  }
  // 工作台下钻：负责人/开发负责人/提交人任一命中；person_code 优先，姓名仅兼容历史数据。
  const personCode = text(query.person_code)
  const personName = text(query.person)
  if (personCode || personName) {
    const refs = uniqueText([personCode, personName])
    if (personCode) refs.push(await personNameByCode(personCode))
    if (personName) refs.push(await personCodeForName(personName, { project: query.project }))
    const values = uniqueText(refs)
    const idx = params.push(values)
    const cols = ['reporter', 'owner', 'developer'].flatMap((k) => [`${k}_code`, k])
    whereClauses.push(`(${cols.map((c) => `${c} = ANY($${idx}::text[])`).join(' OR ')})`)
  }
  // 文本/枚举列（表头多选筛选，含空值选项）
  for (const key of ['project', 'stage', 'type', 'module', 'priority', 'impact', 'status', 'pending_test', 'customer_test', 'reporter', 'reporter_code', 'owner', 'owner_code', 'developer', 'developer_code']) {
    if (query[key] !== undefined && query[key] !== '') addMultiFilter(whereClauses, params, key, query[key])
  }
  // 会议看板标记：仅取标记为“是”的数据
  if (query.meeting_board !== undefined && query.meeting_board !== '') {
    params.push(String(query.meeting_board) === 'true' || query.meeting_board === '1')
    whereClauses.push(`meeting_board = $${params.length}::boolean`)
  }
  // 日期列：pg DATE 与文本数组比较需转 text（与前端 YYYY-MM-DD 值一致）
  for (const key of ['reported_at', 'plan_start', 'plan_end', 'resolved_at', 'customer_test_done']) {
    if (query[key] !== undefined && query[key] !== '') addMultiFilter(whereClauses, params, key, query[key], true)
  }
  // 统计报表期间过滤：按所选时间字段映射列，起止闭区间（倒置时自动交换）
  const rangeCol = { planEnd: 'plan_end', resolvedAt: 'resolved_at', reportedAt: 'reported_at' }[query.timeField]
  if (rangeCol && (query.dateFrom || query.dateTo)) {
    let from = query.dateFrom
    let to = query.dateTo
    if (from && to && from > to) [from, to] = [to, from]
    if (from) {
      params.push(from)
      whereClauses.push(`${rangeCol} >= $${params.length}::date`)
    }
    if (to) {
      params.push(to)
      whereClauses.push(`${rangeCol} <= $${params.length}::date`)
    }
  }
  // 序号 / 描述列：精确多选（描述列来自当前页取值，含空值选项）
  for (const key of ['seq', 'desc']) {
    if (query[key] !== undefined && query[key] !== '') addMultiFilter(whereClauses, params, key === 'seq' ? 'seq' : '"desc"', query[key], key === 'seq')
  }
  if (query.code) {
    params.push(`%${query.code}%`)
    whereClauses.push(`code ILIKE $${params.length}`)
  }
  if (query.q) {
    params.push(`%${query.q}%`)
    whereClauses.push(`("desc" ILIKE $${params.length} OR solution ILIKE $${params.length})`)
  }
  // 工作台「逾期未关闭」下钻
  if (query.overdue === '1' || query.overdue === 'true') {
    whereClauses.push("plan_end < CURRENT_DATE AND status NOT IN ('已解决','关闭')")
  }

  return {
    whereClauses,
    whereSql: whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '',
    params,
    sortCol: query.sort || 'seq',
    sortDir: query.order === 'desc' ? 'DESC' : 'ASC',
  }
}

// ---------- 列表（表头多选筛选 + 分页 + 排序 + scope） ----------
export async function listIssues(query, scope) {
  const page = query.page ?? 1
  const pageSize = query.pageSize ?? 50
  const { whereSql, params, sortCol, sortDir } = await buildIssueWhere(query, scope)

  const countSql = `SELECT count(*)::int AS total FROM issues ${whereSql}`
  const listSql = `
    SELECT i.*, (SELECT count(*)::int FROM issue_logs l WHERE l.issue_id = i.id) AS logs_count
    FROM issues i ${whereSql}
    ORDER BY ${sortCol} ${sortDir} NULLS LAST, seq ASC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
  const [{ rows: [c] }, { rows }] = await Promise.all([pool.query(countSql, params), pool.query(listSql, params)])
  return { list: rows.map(serializeIssue), total: c.total, page, pageSize }
}

// ---------- 导出：按 seq 游标分批读取匹配记录（limit=0 表示不限制） ----------
export async function* iterateIssuesForExport(query, scope, { batchSize = 1000, limit = 0 } = {}) {
  const { whereClauses, params } = await buildIssueWhere(query, scope)
  let lastSeq = 0
  let emitted = 0
  for (;;) {
    const take = limit > 0 ? Math.min(batchSize, limit - emitted) : batchSize
    if (take <= 0) return
    const batchParams = [...params]
    const clauses = [...whereClauses]
    if (lastSeq) {
      batchParams.push(lastSeq)
      clauses.push(`seq > $${batchParams.length}`)
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const sql = `SELECT i.* FROM issues i ${whereSql} ORDER BY seq ASC LIMIT $${batchParams.length + 1}`
    const { rows } = await pool.query(sql, [...batchParams, take])
    if (!rows.length) return
    for (const row of rows) {
      yield row
      emitted += 1
      if (limit > 0 && emitted >= limit) return
    }
    if (rows.length < take) return
    lastSeq = rows[rows.length - 1].seq
  }
}

// ---------- 表头筛选候选值（全量数据去重，跨页可选，含 scope） ----------
const FILTER_OPT_TEXT_KEYS = ['stage', 'type', 'module', 'priority', 'impact', 'status', 'pending_test', 'customer_test', 'reporter', 'reporter_code', 'owner', 'owner_code', 'developer', 'developer_code']
const FILTER_OPT_DATE_KEYS = ['reported_at', 'plan_start', 'plan_end', 'resolved_at', 'customer_test_done']
export async function filterOptions(scope) {
  const textKeys = FILTER_OPT_TEXT_KEYS
  const dateKeys = FILTER_OPT_DATE_KEYS
  const defs = [
    ...textKeys.flatMap((k) => [
      [`array_agg(DISTINCT ${k}) FILTER (WHERE ${k} IS NOT NULL AND ${k} <> '')`, k],
      [`count(*) FILTER (WHERE ${k} IS NULL OR ${k} = '') > 0`, `${k}__empty`],
    ]),
    ...dateKeys.flatMap((k) => [
      [`array_agg(DISTINCT ${k}::text) FILTER (WHERE ${k} IS NOT NULL)`, k],
      [`count(*) FILTER (WHERE ${k} IS NULL) > 0`, `${k}__empty`],
    ]),
  ]
  const scoped = scopeWhere(scope, 'project', 1)
  const params = [...scoped.params]
  const scopeSql = scoped.clause ? `WHERE ${scoped.clause}` : ''
  const selectSql = defs.map(([expr, alias]) => `${expr} AS "${alias}"`).join(', ')
  const { rows: [row] } = await pool.query(`SELECT ${selectSql} FROM issues ${scopeSql}`, params)
  const out = {}
  for (const k of [...textKeys, ...dateKeys]) {
    out[k] = row?.[k] || []
    if (row?.[`${k}__empty`]) out[k].push(EMPTY_MARK)
  }
  return out
}

// ---------- 详情（含 track 与日志聚合） ----------
export async function getIssueBySeq(seq, scope) {
  const { rows } = await pool.query(`
    SELECT i.*, (SELECT json_agg(l ORDER BY l.changed_at DESC) FROM issue_logs l WHERE l.issue_id = i.id) AS logs
    FROM issues i WHERE i.seq = $1`, [seq])
  const issue = rows[0]
  if (!issue) throw new HttpError(404, ERR.NOT_FOUND, `问题 #${seq} 不存在`)
  if (scope && !scope.includes(issue.project)) throw new HttpError(403, ERR.SCOPE, `无权访问项目：${issue.project}`)
  return serializeIssue(issue)
}

// ---------- 新增（留痕 __create__） ----------
export async function createIssue(body, user) {
  const payload = await resolveIssuePersonRefs(body)
  await assertIssueArchivesEnabled(payload)
  const seqRow = await pool.query('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM issues')
  const seq = seqRow.rows[0].next
  const code = await generateBusinessCode('issue', { project: payload.project, fields: payload })
  const cols = ['code', ...ISSUE_WRITABLE_FIELDS.filter((k) => payload[k] !== undefined)]
  const vals = [code, ...cols.slice(1).map((k) => (
    ['track', 'custom_fields'].includes(k) ? JSON.stringify(payload[k] ?? null) : normalizeDateField(k, payload[k])
  ))]
  const { rows } = await pool.query(
    `INSERT INTO issues(seq, ${cols.map((c) => c === 'desc' ? '"desc"' : c).join(', ')}, created_by)
     VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}, $${cols.length + 2})
     RETURNING *`,
    [seq, ...vals, user.username])
  const issue = rows[0]
  await insertIssueLog(pool, issue, seq, user.username, '__create__', '', String(seq))
  await safeNotify(async () => {
    await notifyIssueAssignmentChanges({
      oldIssue: null, issue, fields: ['owner', 'developer'], labels: FIELD_LABELS, actor: user.username,
    })
  })
  invalidatePivotCache()
  return serializeIssue(issue)
}

// ---------- 编辑（字段级留痕） ----------
export async function updateIssue(seq, body, user, scope) {
  const old = await getIssueBySeq(seq, scope)
  const payload = await resolveIssuePersonRefs(body, old)
  // 目标项目必须在服务层校验，批量修改与单条编辑共用同一规则。
  if (payload.project && payload.project !== old.project) assertProjectVisible({ scope }, payload.project)
  // 乐观锁：前端带回打开记录时的版本号；与库中不一致说明已被他人修改
  const expected = payload.version
  if (expected !== undefined && Number(expected) !== Number(old.version)) {
    throw new HttpError(409, ERR.CONFLICT,
      `问题 #${seq} 已被他人修改（当前版本 ${old.version}），请刷新后重试`)
  }
  await assertIssueArchivesEnabled(payload, old)
  const changed = ISSUE_WRITABLE_FIELDS.filter((k) => payload[k] !== undefined
    && normValue(old[k]) !== normValue(normalizeDateField(k, payload[k])))
  if (!changed.length) return { issue: serializeIssue(old), changed: [] }

  const sets = changed.map((k, i) => `${k === 'desc' ? '"desc"' : k} = $${i + 2}`)
  const vals = changed.map((k) => (
    ['track', 'custom_fields'].includes(k) ? JSON.stringify(payload[k]) : normalizeDateField(k, payload[k])
  ))
  sets.push('version = version + 1')
  const params = [seq, ...vals]
  if (expected !== undefined) params.push(expected)
  const versionCond = expected !== undefined ? ` AND version = $${params.length}` : ''
  const { rows } = await pool.query(
    `UPDATE issues SET ${sets.join(', ')}, updated_at = now() WHERE seq = $1${versionCond} RETURNING *`,
    params)
  if (!rows.length) throw new HttpError(409, ERR.CONFLICT, `问题 #${seq} 已被他人修改，请刷新后重试`)
  const issue = rows[0]
  const changedFields = [...new Set(changed.map((k) =>
    Object.keys(ISSUE_PERSON_FIELD_MAP).find((name) => ISSUE_PERSON_FIELD_MAP[name] === k) || k))]

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const k of changedFields) {
      const codeKey = Object.keys(ISSUE_PERSON_FIELD_MAP).find((name) => ISSUE_PERSON_FIELD_MAP[name] === k)
      await insertIssueLog(client, issue, seq, user.username, k,
        normValue(old[k]), normValue(normalizeDateField(k, payload[k])),
        codeKey ? old[k] : null, codeKey ? issue[k] : null)
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  await safeNotify(async () => {
    await notifyIssueAssignmentChanges({
      oldIssue: old, issue, fields: ['owner', 'developer'], labels: FIELD_LABELS, actor: user.username,
    })
    await notifyIssueResolved({ oldIssue: old, issue, actor: user.username })
  })
  invalidatePivotCache()
  return { issue: serializeIssue(issue), changed: changedFields }
}

// ---------- 删除 ----------
export async function deleteIssue(seq, scope) {
  const issue = await getIssueBySeq(seq, scope)
  await pool.query('DELETE FROM issues WHERE id = $1', [issue.id]) // logs 级联删除
  invalidatePivotCache()
}

// ---------- 批量删除（逐行做 scope 校验，日志随行级联清理） ----------
export async function batchDelete(seqs, scope) {
  const results = []
  for (const seq of seqs) {
    try {
      await deleteIssue(seq, scope)
      results.push({ seq, ok: true })
    } catch (e) {
      results.push({ seq, ok: false, message: e.message })
    }
  }
  return results
}

// ---------- 批量修改（逐行留痕） ----------
export async function batchUpdate(seqs, patch, user, scope) {
  const results = []
  for (const seq of seqs) {
    try {
      const r = await updateIssue(seq, patch, user, scope)
      results.push({ seq, ok: true, changed: r.changed.map((k) => FIELD_LABELS[k] ?? k) })
    } catch (e) {
      results.push({ seq, ok: false, message: e.message })
    }
  }
  return results
}

// ---------- 行内分配（+ 自动生成工作台提醒） ----------
export async function assign(seq, field, value, user, scope, codeValue = null) {
  if (!['owner', 'developer'].includes(field)) {
    throw new HttpError(400, ERR.VALIDATION, '仅负责人和开发人员支持分配提醒', [{ field }])
  }
  const issue = await getIssueBySeq(seq, scope)
  const codeKey = ISSUE_PERSON_FIELD_MAP[field]
  const ref = await resolvePersonRef({ code: codeValue, name: value }, { project: issue.project },
    { field: codeKey, label: FIELD_LABELS[field] })
  const afterName = ref.name || null
  const afterCode = ref.code || null
  if (normValue(issue[field]) === normValue(afterName)
    && normValue(issue[codeKey]) === normValue(afterCode)) return { issue, notice: null }
  await assertIssueArchivesEnabled({ [field]: afterName, [codeKey]: afterCode }, issue)
  const { rows } = await pool.query(
    `UPDATE issues SET ${field} = $2, ${codeKey} = $3, updated_at = now(), version = version + 1
      WHERE id = $1 RETURNING *`, [issue.id, afterName, afterCode])
  await insertIssueLog(pool, issue, seq, user.username, field,
    normValue(issue[field]), normValue(afterName), issue[codeKey], afterCode)
  const notices = await safeNotify(() => notifyIssueAssignmentChanges({
    oldIssue: issue, issue: rows[0], fields: [field], labels: FIELD_LABELS, actor: user.username,
  }))
  return { issue: serializeIssue(rows[0]), notice: notices?.[0] ?? null }
}

// ---------- 单问题日志 ----------
export const logsOfIssue = (seq) =>
  pool.query(
    'SELECT id, changed_at, changed_by, field_key, field_label, before_value, after_value, before_code, after_code FROM issue_logs WHERE issue_seq=$1 ORDER BY changed_at DESC',
    [seq]).then((r) => r.rows)

// ---------- 全局日志查询（筛选+分页） ----------
export async function queryLogs(query, scope) {
  const page = query.page ?? 1
  const pageSize = query.pageSize ?? 50
  const where = []
  const params = []
  if (scope) { params.push(scope); where.push(`i.project = ANY($${params.length}::text[])`) }
  const add = (sql, ...vals) => { params.push(...vals); where.push(sql.replace('?', `$${params.length}`)) }
  if (query.by) add('l.changed_by = ?', query.by)
  if (query.field) add('l.field_key = ?', query.field)
  if (query.issue_seq) add('l.issue_seq = ?', query.issue_seq)
  if (query.from) add('l.changed_at >= ?', `${query.from} 00:00:00`)
  if (query.to) add('l.changed_at <= ?', `${query.to} 23:59:59`)
  if (query.q) {
    params.push(`%${query.q}%`)
    where.push(`(l.after_value ILIKE $${params.length} OR l.before_value ILIKE $${params.length} OR i."desc" ILIKE $${params.length})`)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const base = `FROM issue_logs l JOIN issues i ON i.id = l.issue_id ${whereSql}`
  const [{ rows: [c] }, { rows }] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total ${base}`, params),
    pool.query(`SELECT l.changed_at, l.issue_seq, i."desc" AS issue_desc, l.changed_by,
                l.field_key, l.field_label, l.before_value, l.after_value, l.before_code, l.after_code ${base}
                ORDER BY l.changed_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params),
  ])
  return { list: rows, total: c.total, page, pageSize }
}
