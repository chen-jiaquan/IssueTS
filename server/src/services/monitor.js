import os from 'node:os'
import { pool } from '../db/pool.js'
import { config } from '../config/index.js'
import { getOnlineSessions } from './sessions.js'
import { parseProjectFilter } from '../utils/projectFilter.js'
import { readLicenseFile } from './licenseFile.js'

export function monitorTargets(scope, project) {
  const selected = parseProjectFilter(project)
  const requested = selected.length && !selected.includes('ALL') ? selected : null
  if (!scope) return requested
  const scoped = scope.filter((code) => code !== 'ALL')
  // 可见项目为空表示没有任何可见项目，不能回退为“请求什么就放行什么”。
  if (!scoped.length) return ['__NONE__']
  if (!requested) return scoped
  const hit = requested.filter((code) => scoped.includes(code))
  return hit.length ? hit : ['__NONE__']
}

function parseCompanyFilter(company) {
  const raw = Array.isArray(company) ? company : String(company ?? '').split(',')
  const names = raw.map((name) => String(name ?? '').trim()).filter(Boolean)
  return names.length ? [...new Set(names)] : null
}

const round = (value, digits = 1) => {
  const factor = 10 ** digits
  return Math.round(Number(value || 0) * factor) / factor
}
const toMb = (bytes) => round(Number(bytes || 0) / 1024 / 1024, 1)
const toSeconds = (ms) => round(Number(ms || 0) / 1000, 0)

async function fetchUserMonitor(targets, companies) {
  const [userResult, onlineResult] = await Promise.all([
    pool.query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE u.status = '启用')::int AS enabled,
             count(*) FILTER (WHERE u.status = '停用')::int AS disabled,
             count(*) FILTER (WHERE u.preset)::int AS preset,
             count(*) FILTER (WHERE u.created_at >= now() - interval '30 days')::int AS recent_30d
      FROM users u
      WHERE ($1::text[] IS NULL OR u.projects ? 'ALL' OR u.projects ?| $1::text[])
        AND ($2::text[] IS NULL OR btrim(u.company_name) = ANY($2::text[]))
    `, [targets, companies]),
    getOnlineSessions(targets, companies),
  ])
  return { ...userResult.rows[0], online: onlineResult }
}

// 许可汇总：按公司过滤条件汇总当前启用公司的授权用户数与关联项目数。
// license_count=0 表示不限，此时 users 返回已配置的正数之和，unlimited=true 供前端展示。
async function fetchLicenseSummary(companies) {
  const { companies: licenseCompanies } = await readLicenseFile()
  const filtered = licenseCompanies.filter((row) => row.enabled !== false
    && (!companies || companies.includes(String(row.company_name || '').trim())))
  return {
    company_count: filtered.length,
    users: filtered.reduce((sum, row) => {
      const count = Number(row.license_count || 0)
      return sum + (count > 0 ? count : 0)
    }, 0),
    projects: filtered.reduce((sum, row) => sum + Number(row.project_count || 0), 0),
    unlimited: filtered.some((row) => Number(row.license_count || 0) === 0),
  }
}

// 用户监控专用数据：只返回用户统计、在线会话与许可汇总，不含数据库/服务器信息。
export async function getUserMonitorStatus(scope, project, company) {
  const targets = monitorTargets(scope, project)
  const companies = parseCompanyFilter(company)
  const [users, license] = await Promise.all([
    fetchUserMonitor(targets, companies),
    fetchLicenseSummary(companies),
  ])
  return {
    generated_at: new Date().toISOString(),
    users,
    license,
  }
}

export async function getMonitorStatus(scope, project, company) {
  const targets = monitorTargets(scope, project)
  const companies = parseCompanyFilter(company)
  const generatedAt = new Date().toISOString()
  const [dbResult, users, license] = await Promise.all([
    pool.query(`
      SELECT current_database() AS name,
             current_setting('server_version') AS version,
             pg_size_pretty(pg_database_size(current_database())) AS size_pretty,
             pg_database_size(current_database())::bigint AS size_bytes,
             COALESCE((SELECT numbackends FROM pg_stat_database WHERE datname = current_database()), 0)::int AS connections,
             current_setting('max_connections')::int AS max_connections
    `),
    fetchUserMonitor(targets, companies),
    fetchLicenseSummary(companies),
  ])

  const mem = process.memoryUsage()
  const cpu = process.cpuUsage()
  const cpus = os.cpus()
  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  const load = os.loadavg()

  return {
    generated_at: generatedAt,
    database: {
      ...dbResult.rows[0],
      size_bytes: Number(dbResult.rows[0].size_bytes),
      pool: {
        max: config.db.poolMax,
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
        pending: pool.pendingCount || 0,
      },
    },
    server: {
      node: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      hostname: os.hostname(),
      uptime_seconds: Math.floor(process.uptime()),
      os_uptime_seconds: Math.floor(os.uptime()),
      cpu_count: cpus.length,
      cpu_model: cpus[0]?.model || '',
      cpu_load_1m: round(load[0], 2),
      cpu_load_5m: round(load[1], 2),
      cpu_load_15m: round(load[2], 2),
      cpu_process_user_seconds: toSeconds(cpu.user),
      cpu_process_system_seconds: toSeconds(cpu.system),
      memory_total_mb: toMb(totalMem),
      memory_free_mb: toMb(freeMem),
      memory_used_percent: round(((totalMem - freeMem) / totalMem) * 100, 1),
      process_rss_mb: toMb(mem.rss),
      process_heap_used_mb: toMb(mem.heapUsed),
      process_heap_total_mb: toMb(mem.heapTotal),
    },
    users,
    license,
  }
}
