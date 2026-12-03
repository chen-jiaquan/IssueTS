import crypto from 'node:crypto'
import { pool } from '../db/pool.js'
import { config } from '../config/index.js'
import {
  DEFAULT_IDLE_MINUTES,
  getIdleTimeoutMinutes as resolveIdleTimeoutMinutes,
  setIdleTimeoutMinutes as saveIdleTimeoutMinutes,
} from './settings.js'

const idleCache = new Map()
const idleKey = (projects) => {
  const list = Array.isArray(projects) ? projects : projects ? [projects] : []
  return [...new Set(list.map((p) => String(p).trim()).filter(Boolean))].sort().join('|')
}

export async function getIdleTimeoutMinutes(projects = [], scope = null, req = null) {
  const cacheable = !req && (scope === null || scope === undefined)
  const key = idleKey(projects)
  const now = Date.now()
  if (cacheable) {
    const hit = idleCache.get(key)
    if (hit && now - hit.at < 30000) return hit.value
  }
  let minutes = DEFAULT_IDLE_MINUTES
  try {
    minutes = await resolveIdleTimeoutMinutes(projects, scope, req)
  } catch { /* 表未就绪时使用默认值 */ }
  if (cacheable) idleCache.set(key, { value: minutes, at: now })
  return minutes
}

export async function setIdleTimeoutMinutes(value, options = {}) {
  const minutes = await saveIdleTimeoutMinutes(value, options)
  idleCache.clear()
  return minutes
}

const ttlSeconds = (ttl) => {
  const match = /^(\d+)([smhd])$/.exec(String(ttl || '7d'))
  if (!match) return 7 * 86400
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]] || 86400
  return Number(match[1]) * unit
}

export function createTokenIds() {
  return { accessJti: crypto.randomUUID(), refreshJti: crypto.randomUUID() }
}

export async function createSession({ userId, username, loginProject, accessJti, refreshJti }) {
  const expiresAt = new Date(Date.now() + ttlSeconds(config.jwt.refreshTtl) * 1000)
  const { rows } = await pool.query(
    `INSERT INTO user_sessions(user_id, username, access_jti, refresh_jti, login_project, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, login_at`,
    [userId, username, accessJti, refreshJti, loginProject || null, expiresAt],
  )
  return { id: rows[0].id, expiresAt }
}

export async function activateSession(id, accessJti) {
  await pool.query(
    'UPDATE user_sessions SET access_jti=$2, last_seen_at=now() WHERE id=$1',
    [id, accessJti],
  )
}

export async function endSession(sid, reason = 'logout') {
  if (!sid) return
  await pool.query(
    `UPDATE user_sessions SET ended_at=now(), end_reason=$2
     WHERE id=$1 AND ended_at IS NULL`,
    [sid, reason],
  )
}

export async function endSessionByRefreshJti(refreshJti, reason = 'kicked') {
  if (!refreshJti) return null
  const { rows } = await pool.query(
    `UPDATE user_sessions SET ended_at=now(), end_reason=$2
     WHERE refresh_jti=$1 AND ended_at IS NULL RETURNING id, access_jti, refresh_jti`,
    [refreshJti, reason],
  )
  return rows[0] || null
}

export async function refreshSession(refreshJti, accessJti) {
  const { rows } = await pool.query(
    `UPDATE user_sessions SET access_jti=$2, last_seen_at=now()
     WHERE refresh_jti=$1 AND ended_at IS NULL AND expires_at > now()
     RETURNING id, login_project`,
    [refreshJti, accessJti],
  )
  return rows[0] || null
}
export async function getSessionLoginProject(sid) {
  if (!sid) return null
  const { rows } = await pool.query('SELECT login_project FROM user_sessions WHERE id=$1', [sid])
  return rows[0]?.login_project || null
}

export async function listActiveSessions(userId) {
  const { rows } = await pool.query(
    `SELECT id, username, login_project, login_at, last_seen_at
     FROM user_sessions
     WHERE user_id=$1 AND ended_at IS NULL AND expires_at > now()
     ORDER BY login_at DESC`, [userId],
  )
  return rows
}

export async function expireIdleSessions(userId, minutes, loginProject) {
  const params = [minutes]
  let extraClause = ''
  if (userId) {
    extraClause += ' AND user_id=$2'
    params.push(userId)
  }
  if (loginProject !== undefined) {
    extraClause += ` AND login_project IS NOT DISTINCT FROM $${params.length + 1}`
    params.push(loginProject || null)
  }
  const { rowCount } = await pool.query(
    `UPDATE user_sessions SET ended_at=now(), end_reason='idle'
     WHERE ended_at IS NULL AND expires_at > now()
       AND last_seen_at < now() - make_interval(mins => $1::int)${extraClause}`, params,
  )
  return rowCount
}

export async function endAllUserSessions(userId, reason = 'kicked') {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE user_sessions SET ended_at=now(), end_reason=$2
       WHERE user_id=$1 AND ended_at IS NULL
       RETURNING refresh_jti, expires_at`, [userId, reason],
    )
    for (const session of rows) {
      if (session.refresh_jti) {
        await client.query(
          `INSERT INTO refresh_revocations(jti, expires_at) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [session.refresh_jti, session.expires_at],
        )
      }
    }
    await client.query('COMMIT')
    return rows.length
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function kickSession(id) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE user_sessions SET ended_at=now(), end_reason='kicked'
       WHERE id=$1 AND ended_at IS NULL
       RETURNING refresh_jti, expires_at`, [id],
    )
    const session = rows[0]
    if (!session) {
      await client.query('ROLLBACK')
      return false
    }
    if (session.refresh_jti) {
      await client.query(
        `INSERT INTO refresh_revocations(jti, expires_at) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [session.refresh_jti, session.expires_at],
      )
    }
    await client.query('COMMIT')
    return true
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

let idleCleanupTimer = null

export async function sweepIdleSessions() {
  const { rows } = await pool.query(
    `SELECT DISTINCT login_project FROM user_sessions
     WHERE ended_at IS NULL AND expires_at > now()`)
  let ended = 0
  for (const row of rows) {
    const loginProject = row.login_project || null
    const minutes = await getIdleTimeoutMinutes(loginProject ? [loginProject] : [])
    ended += await expireIdleSessions(null, minutes, loginProject)
  }
  return ended
}

export function startIdleSessionCleanup() {
  if (idleCleanupTimer) return
  const run = () => sweepIdleSessions().catch((err) => {
    console.error('[sessions] 空闲会话清理失败:', err?.message || err)
  })
  run()
  idleCleanupTimer = setInterval(run, 30_000)
  idleCleanupTimer.unref?.()
}

export function stopIdleSessionCleanup() {
  if (!idleCleanupTimer) return
  clearInterval(idleCleanupTimer)
  idleCleanupTimer = null
}

export async function getOnlineSessions(projects, companies) {
  const targets = projects?.length ? projects : null
  const idleMinutes = await getIdleTimeoutMinutes(targets || [])
  const companyNames = companies?.length ? companies : null
  const [sessions, byProject] = await Promise.all([
    pool.query(
      `SELECT s.id, s.user_id, s.username, u.person, r.name AS role,
              COALESCE(s.login_project, 'ALL') AS project_code,
              COALESCE(p.name, '全部项目') AS project_name,
              s.login_at, s.last_seen_at,
              EXTRACT(EPOCH FROM (now() - s.login_at))::int AS online_seconds
       FROM user_sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN roles r ON r.code = u.role_code
       LEFT JOIN projects p ON p.code = s.login_project
       WHERE s.ended_at IS NULL AND s.expires_at > now()
         AND s.last_seen_at >= now() - make_interval(mins => $3::int)
         AND ($1::text[] IS NULL OR COALESCE(s.login_project, 'ALL') = ANY($1::text[]))
         AND ($2::text[] IS NULL OR btrim(u.company_name) = ANY($2::text[]))
       ORDER BY s.login_at DESC`,
      [targets, companyNames, idleMinutes],
    ),
    pool.query(
      `SELECT COALESCE(s.login_project, 'ALL') AS project_code,
              COALESCE(p.name, '全部项目') AS project_name,
              COALESCE(NULLIF(btrim(p.company_name), ''), NULLIF(btrim(u.company_name), ''), '') AS company_name,
              count(*)::int AS count
       FROM user_sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN projects p ON p.code = s.login_project
       WHERE s.ended_at IS NULL AND s.expires_at > now()
         AND s.last_seen_at >= now() - make_interval(mins => $3::int)
         AND ($1::text[] IS NULL OR COALESCE(s.login_project, 'ALL') = ANY($1::text[]))
         AND ($2::text[] IS NULL OR btrim(u.company_name) = ANY($2::text[]))
       GROUP BY COALESCE(s.login_project, 'ALL'), COALESCE(p.name, '全部项目'),
                COALESCE(NULLIF(btrim(p.company_name), ''), NULLIF(btrim(u.company_name), ''), '')
       ORDER BY count DESC, project_code, company_name`,
      [targets, companyNames, idleMinutes],
    ),
  ])
  return { total: sessions.rows.length, by_project: byProject.rows, sessions: sessions.rows }
}
