// 登录/刷新/登出/当前用户（见 docs/API契约.md 第 1 节）
import { Router } from 'express'
import { pool } from '../db/pool.js'
import { ok, fail, ERR } from '../utils/resp.js'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { loginRules, refreshRules } from '../schemas/auth.js'
import { authRequired, loadProfile, signAccess, signRefresh, verifyToken } from '../middleware/auth.js'
import {
  verifyLogin, findUserById, profileOf, assertLoginProject, assertLoginCompany, listLoginProjects,
} from '../services/auth.js'
import {
  createTokenIds, createSession, refreshSession, endSession, endSessionByRefreshJti,
  getSessionLoginProject, getIdleTimeoutMinutes, expireIdleSessions, listActiveSessions, endAllUserSessions,
} from '../services/sessions.js'
import { getProjectCompanyName, assertOnlineUserLimit } from '../services/license.js'

const router = Router()

// 轻量登录限流：按 IP + 账号统计失败次数，连续失败后锁定一段时间。
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX_FAILURES = 10
const loginAttempts = new Map()
const attemptKey = (req) => `${req.ip || req.socket?.remoteAddress || '?'}:${String(req.body?.username || '').trim().toLowerCase()}`

function loginLimiter(req, res, next) {
  const key = attemptKey(req)
  const now = Date.now()
  const rec = loginAttempts.get(key)
  if (rec && rec.blockedUntil > now) {
    return fail(res, 429, ERR.UNAUTHORIZED, '登录失败次数过多，请稍后再试')
  }
  if (rec && now - rec.first > LOGIN_WINDOW_MS) loginAttempts.delete(key)
  // 定期清理过期记录，避免内存无限增长。
  if (loginAttempts.size > 5000) {
    for (const [k, v] of loginAttempts) if (now - v.first > LOGIN_WINDOW_MS * 2) loginAttempts.delete(k)
  }
  next()
}

function noteLoginFailure(req) {
  const key = attemptKey(req)
  const now = Date.now()
  const rec = loginAttempts.get(key) || { count: 0, first: now, blockedUntil: 0 }
  if (now - rec.first > LOGIN_WINDOW_MS) { rec.count = 0; rec.first = now }
  rec.count += 1
  if (rec.count >= LOGIN_MAX_FAILURES) rec.blockedUntil = now + LOGIN_WINDOW_MS
  loginAttempts.set(key, rec)
}

function clearLoginFailures(req) {
  loginAttempts.delete(attemptKey(req))
}

async function authenticatedUser(req) {
  try {
    const user = await verifyLogin(req.body.username, req.body.password)
    clearLoginFailures(req)
    return user
  } catch (err) {
    noteLoginFailure(req)
    throw err
  }
}

// POST /api/auth/login-projects —— 校验账号密码后，只返回该账号可见的已生效项目
router.post('/login-projects', loginRules, validate, loginLimiter, asyncHandler(async (req, res) => {
  const user = await authenticatedUser(req)
  ok(res, await listLoginProjects(user))
}))

// POST /api/auth/login —— 无鉴权
router.post('/login', loginRules, validate, loginLimiter, asyncHandler(async (req, res) => {
  const { username, password, project, company, forceLogout } = req.body
  const user = await authenticatedUser(req)
  await assertLoginCompany(user, company, project)
  await assertLoginProject(user, project)
  const idleMinutes = await getIdleTimeoutMinutes()
  await expireIdleSessions(user.id, idleMinutes)
  const activeSessions = await listActiveSessions(user.id)
  if (activeSessions.length && !forceLogout) {
    return fail(res, 409, ERR.CONFLICT, '该账号已在其他位置登录', {
      code: 'SESSION_CONFLICT',
      sessions: activeSessions.map((s) => ({
        id: s.id,
        project: s.login_project || 'ALL',
        login_at: s.login_at,
        last_seen_at: s.last_seen_at,
      })),
    })
  }
  if (activeSessions.length) await endAllUserSessions(user.id, 'kicked')
  await assertOnlineUserLimit(String(company || '').trim() || await getProjectCompanyName(project))
  const profile = await profileOf(user, project || null)
  const { accessJti, refreshJti } = createTokenIds()
  const session = await createSession({
    userId: user.id,
    username: user.username,
    loginProject: project || null,
    accessJti,
    refreshJti,
  })
  ok(res, {
    accessToken: signAccess({ sub: String(user.id), username: user.username, sid: String(session.id) }, accessJti),
    refreshToken: signRefresh({ sub: String(user.id), username: user.username, sid: String(session.id) }, refreshJti),
    loginProject: project || null,
    user: profile,
    idleTimeoutMinutes: await getIdleTimeoutMinutes(),
  })
}))

// POST /api/auth/refresh —— 用 Refresh Token 换新 Access Token
router.post('/refresh', refreshRules, validate, asyncHandler(async (req, res) => {
  const { refreshToken } = req.body
  let payload
  try {
    payload = verifyToken(refreshToken, 'refresh')
  } catch {
    return fail(res, 401, ERR.UNAUTHORIZED, 'Refresh Token 无效或已过期')
  }
  // 已登出撤销？
  const { rows } = await pool.query('SELECT 1 FROM refresh_revocations WHERE jti = $1', [payload.jti])
  if (rows.length) return fail(res, 401, ERR.UNAUTHORIZED, 'Refresh Token 已失效，请重新登录')
  const user = await findUserById(Number(payload.sub))
  if (!user || user.status !== '启用') return fail(res, 401, ERR.UNAUTHORIZED, '账号不可用')
  const { accessJti } = createTokenIds()
  const session = await refreshSession(payload.jti, accessJti)
  if (!session) return fail(res, 401, ERR.UNAUTHORIZED, '会话已失效，请重新登录')
  // refresh token 必须与其签发的会话一致，防止跨会话重放。
  if (!payload.sid || String(payload.sid) !== String(session.id)) {
    return fail(res, 401, ERR.UNAUTHORIZED, 'Refresh Token 与会话不匹配')
  }
  ok(res, {
    accessToken: signAccess({ sub: String(user.id), username: user.username, sid: String(session.id) }, accessJti),
    loginProject: session.login_project || null,
    user: await profileOf(user, session.login_project || null),
    idleTimeoutMinutes: await getIdleTimeoutMinutes(),
  })
}))

// POST /api/auth/logout —— 登录态；撤销传入的 Refresh Token（可选）
router.post('/logout', authRequired, asyncHandler(async (req, res) => {
  const refreshToken = req.body?.refreshToken
  if (refreshToken) {
    try {
      const payload = verifyToken(refreshToken, 'refresh')
      await pool.query(
        `INSERT INTO refresh_revocations(jti, expires_at) VALUES ($1,$2) ON CONFLICT (jti) DO NOTHING`,
        [payload.jti, new Date(payload.exp * 1000)],
      )
    } catch {
      // 无效 refreshToken 忽略（已过期即自然失效）
    }
  }
  await endSession(req.auth?.sid, 'logout')
  ok(res, null, '已登出')
}))

// GET /api/auth/me —— 当前用户/角色/权限位/可见项目
router.get('/me', authRequired, loadProfile, asyncHandler(async (req, res) => {
  ok(res, {
    ...req.profile,
    loginProject: await getSessionLoginProject(req.auth?.sid),
    idleTimeoutMinutes: await getIdleTimeoutMinutes(),
  })
}))

export default router
