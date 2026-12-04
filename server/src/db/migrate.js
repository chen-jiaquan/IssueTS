// 执行 server/migrations/*.sql（按文件名升序），记录到 schema_migrations
// 用法: npm --prefix server run migrate
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool } from './pool.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const migrationsDir = path.resolve(__dirname, '../../migrations')

// 历史库曾以同一版本号记录两个文件；改名后把旧记录映射为新文件名，避免重复执行 SQL。
const RENAMED_VERSIONS = {
  'V20a__todo_completed_at.sql': 'V20__todo_completed_at.sql',
  'V23a__protect_system_roles.sql': 'V23__protect_system_roles.sql',
  'V24a__protect_core_dicts.sql': 'V24__protect_core_dicts.sql',
  'V27a__settings_permission_no_assign_false.sql': 'V27__settings_permission_no_assign_false.sql',
  'V28a__work_calendar.sql': 'V28__work_calendar.sql',
  'V41a__project_plan_actual_amount.sql': 'V41__project_plan_actual_amount.sql',
  'V46a__calendar_read_for_all_roles.sql': 'V46__calendar_read_for_all_roles.sql',
  'V62a__project_manager_fields.sql': 'V62__project_manager_fields.sql',
  'V65a__project_edition_code.sql': 'V65__project_edition_code.sql',
}
const versionOf = (name) => /^V(\d+[a-z]*)__/.exec(name)?.[1] || null

// 按数值版本排序：V1 < V2 < ... < V10 < V20 < V20a，避免字典序把 V10 排在 V1 之前
const compareVersion = (a, b) => {
  const na = parseInt(a, 10)
  const nb = parseInt(b, 10)
  if (na !== nb) return na - nb
  return a.localeCompare(b)
}

async function ensureTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`)
}

export async function migrate() {
  const client = await pool.connect()
  try {
    await ensureTable(client)
    const { rows } = await client.query('SELECT name FROM schema_migrations')
    const applied = new Set(rows.map((r) => r.name))

    // 存量库兼容：旧文件名已应用过，则直接登记新文件名，不再重复执行内容。
    for (const [newName, oldName] of Object.entries(RENAMED_VERSIONS)) {
      if (!applied.has(newName) && applied.has(oldName)) {
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [newName])
        applied.add(newName)
      }
    }

    let files
    try {
      files = (await readdir(migrationsDir))
        .filter((f) => f.endsWith('.sql'))
        .sort((a, b) => {
          const va = versionOf(a)
          const vb = versionOf(b)
          if (va && vb) return compareVersion(va, vb)
          if (va) return -1
          if (vb) return 1
          return a.localeCompare(b)
        })
    } catch {
      console.log('[migrate] migrations 目录不存在，跳过')
      return
    }

    // 新增迁移必须使用唯一版本号，防止同版本文件顺序变化导致终态不一致。
    const byVersion = new Map()
    for (const file of files) {
      const version = versionOf(file)
      if (!version) continue
      byVersion.set(version, [...(byVersion.get(version) || []), file])
    }
    const duplicates = [...byVersion.entries()].filter(([, names]) => names.length > 1)
    if (duplicates.length) {
      throw new Error(`[migrate] 存在重复版本号: ${duplicates.map(([v, names]) => `${v}(${names.join(', ')})`).join('; ')}`)
    }

    for (const file of files) {
      if (applied.has(file)) continue
      const sql = await readFile(path.join(migrationsDir, file), 'utf8')
      console.log(`[migrate] 应用 ${file} ...`)
      await client.query('BEGIN')
      try {
        await client.query(sql)
        // 新库初始化：V1 建表后先落地预置角色，后续迁移中的授权 SQL 依赖这些角色编码。
        // 存量库 V1 已应用，不会重复执行；ON CONFLICT 保证幂等。
        if (file === 'V1__init.sql') {
          await client.query(`
            INSERT INTO roles(code, name, "desc", external, color, preset) VALUES
              ('R01','管理员','系统最高权限',false,'#ef4444',true),
              ('R02','项目经理','项目与交付统筹',false,'#a371f7',true),
              ('R03','交付顾问','内部实施与验证',false,'#4c9aff',true),
              ('R04','开发人员','问题修复与方案',false,'#d29922',true),
              ('R05','客户测试人员','外部 · 提单与复测',true,'#22c55e',true)
            ON CONFLICT (code) DO NOTHING`)
        }
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file])
        await client.query('COMMIT')
        console.log(`[migrate] ${file} 完成`)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`${file} 执行失败: ${err.message}`)
      }
    }
    console.log('[migrate] 全部迁移已完成')
  } finally {
    client.release()
    await pool.end()
  }
}

// 直接运行时执行
if (process.argv[1] && process.argv[1].endsWith('migrate.js')) {
  migrate().catch((err) => {
    console.error('[migrate] 失败:', err.message)
    process.exit(1)
  })
}
