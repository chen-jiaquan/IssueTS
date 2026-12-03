// JWT 中间件：双令牌签发（Access 15m / Refresh 7d）、校验、当前档案加载
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { config } from '../config/index.js'
import { fail, ERR } from '../utils/resp.js'
import { pool } from '../db/pool.js'
import { findUserById, profileOf } from '../services/auth.js'
import { getIdleTimeoutMinutes, getSessionLoginProject } from '../services/sessions.js'

const SIGN_OPTIONS = {
  algorithm: 'HS256', issuer: config.jwt.issuer, audience: config.jwt.audience,
}
const VERIFY_OPTIONS = {
  algorithms: ['HS256'], issuer: config.jwt.issuer, audience: config.jwt.audience,
}

export function signAccess(payload, jti = crypto.randomUUID()) {
  return jwt.sign({ ...payload, typ: 'access' }, config.jwt.secret,
    { ...SIGN_OPTIONS, expiresIn: config.jwt.accessTtl, jwtid: jti })
}

export function signRefresh(payload, jti = crypto.randomUUID()) {
  return jwt.sign({ ...payload, typ: 'refresh' }, config.jwt.secret,
    { ...SIGN_OPTIONS, expiresIn: config.jwt.refreshTtl, jwtid: jti })
}

// 验签固定 HS256 + iss/aud，防止算法混淆；expectedTyp 用于区分 access / refresh。
export function verifyToken(token, expectedTyp) {
  const payload = jwt.verify(token, config.jwt.secret, VERIFY_OPTIONS)
  if (expectedTyp && payload.typ !== expectedTyp) throw new Error('bad token type')
  return payload
}

// 校验 Access Token，注入 req.auth = { uid, username, sid, jti }。
// access token 必须携带有效 sid，并同步校验在线会话与空闲超时，被踢下线后立即失效。
export async function authRequired(req, res, next) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return fail(res, 401, ERR.UNAUTHORIZED, '未登录')
  try {
    const payload = verifyToken(token, 'access')
    const sid = Number(payload.sid)
    if (!Number.isInteger(sid) || sid <= 0) {
      return fail(res, 401, ERR.UNAUTHORIZED, '令牌缺少会话标识')
    }
    const loginProject = await getSessionLoginProject(sid)
    const idleMinutes = await getIdleTimeoutMinutes(loginProject ? [loginProject] : [])
    const idle = await pool.query(
      `UPDATE user_sessions SET ended_at=now(), end_reason='idle'
       WHERE id=$1 AND access_jti=$2 AND ended_at IS NULL AND expires_at > now()
         AND last_seen_at < now() - make_interval(mins => $3::int)
       RETURNING id`, [sid, payload.jti, idleMinutes],
    )
    if (idle.rowCount) return fail(res, 401, ERR.UNAUTHORIZED, '长时间未操作，已自动下线')
    const { rowCount } = await pool.query(
      `UPDATE user_sessions SET last_seen_at=now()
       WHERE id=$1 AND access_jti=$2 AND ended_at IS NULL AND expires_at > now()`,
      [sid, payload.jti],
    )
    if (!rowCount) return fail(res, 401, ERR.UNAUTHORIZED, '登录已失效，请重新登录')
    req.auth = { uid: Number(payload.sub), username: payload.username, sid, jti: payload.jti }
    next()
  } catch {
    return fail(res, 401, ERR.UNAUTHORIZED, '登录已过期，请重新登录')
  }
}

// 首次登录强制改密期间，只允许访问改密、维持登录态与只读元数据接口。
const PASSWORD_SETUP_PATHS = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout'])
const canBypassPasswordSetup = (req) => {
  const url = String(req.originalUrl || '').split('?')[0]
  return PASSWORD_SETUP_PATHS.has(url)
    || (req.method === 'GET' && url.startsWith('/api/config'))
}

// 加载当前用户档案（角色/权限位/可见项目），供 rbac/scope 使用
// 每请求查库保证停用/改权即时生效；高频接口可后续接 Redis 缓存
export async function loadProfile(req, res, next) {
  try {
    const user = await findUserById(req.auth.uid)
    if (!user) return fail(res, 401, ERR.UNAUTHORIZED, '账号不存在')
    if (user.status !== '启用') return fail(res, 403, ERR.FORBIDDEN, '账号已停用')
    req.profile = await profileOf(user, await getSessionLoginProject(req.auth?.sid))
    if (req.profile.must_change_password && !canBypassPasswordSetup(req)) {
      return fail(res, 403, ERR.FORBIDDEN, '首次登录必须先修改初始密码', [{ field: 'must_change_password' }])
    }
    next()
  } catch (err) {
    next(err)
  }
}
