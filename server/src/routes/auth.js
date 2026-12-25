// 登录/刷新/登出/当前用户（见 docs/API契约.md 第 1 节）
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { config } from '../config/index.js'
import { pool } from '../db/pool.js'
import { ok, fail, ERR } from '../utils/resp.js'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import { loginRules, refreshRules, changePasswordRules } from '../schemas/auth.js'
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

// Refresh Token 放入 HttpOnly Cookie：JS 无法读取，降低 XSS 窃取长期凭证的风险。
const REFRESH_COOKIE = 'issuests_refresh'
const readRefreshCookie = (req) => {
  for (const part of String(req.headers?.cookie || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    if (part.slice(0, idx).trim() === REFRESH_COOKIE) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()) } catch { return part.slice(idx + 1).trim() }
    }
  }
  return null
}
const parseTtlMs = (ttl) => {
  const m = /^(\d+)([smhd])$/.exec(String(ttl || ''))
  if (!m) return 7 * 24 * 60 * 60 * 1000
  return Number(m[1]) * { s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2]]
}
// COOKIE_SECURE 优先；未显式设置时跟随 TLS_ENABLED，两者都没配才回退到“生产环境默认开启”。
const cookieSecureRaw = process.env.COOKIE_SECURE
const cookieSecureSet = cookieSecureRaw !== undefined && String(cookieSecureRaw).trim() !== ''
const tlsEnabledRaw = process.env.TLS_ENABLED
const tlsEnabled = tlsEnabledRaw === undefined || String(tlsEnabledRaw).trim() === ''
  ? undefined
  : ['1', 'true', 'yes'].includes(String(tlsEnabledRaw).trim().toLowerCase())
const cookieSecure = cookieSecureSet
  ? ['1', 'true', 'yes'].includes(String(cookieSecureRaw).trim().toLowerCase())
  : (tlsEnabled !== undefined ? tlsEnabled : config.env === 'production')
const refreshCookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: cookieSecure,
  path: '/api/auth',
  maxAge: parseTtlMs(config.jwt.refreshTtl),
}

// 轻量登录限流：按 IP + 账号统计失败次数，连续失败后锁定一段时间。
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX_FAILURES = 10
const loginAttempts = new Map()
// 优先取 nginx 写入的 X-Real-IP（由代理覆盖，客户端无法伪造），否则用 Express 解析后的 req.ip。
const clientIp = (req) => String(req.get('x-real-ip') || req.ip || req.socket?.remoteAddress || '?').trim()
const attemptKey = (req) => `${clientIp(req)}:${String(req.body?.username || '').trim().toLowerCase()}`

function loginLimiter(req, res, next) {
  const key = attemptKey(req)
  const now = Date.now()
  const rec = loginAttempts.get(key)
  if (rec && rec.blockedUntil > now) {
    return fail(res, 429, ERR.RATE_LIMIT, '登录失败次数过多，请稍后再试')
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

// POST /api/auth/login-projects —— 校验账号密码后，返回该账号可见的已生效项目及是否系统管理员
// is_admin 供登录页决定是否自动带出公司和项目：管理员保持为空，由用户按需选择。
router.post('/login-projects', loginRules, validate, loginLimiter, asyncHandler(async (req, res) => {
  const user = await authenticatedUser(req)
  ok(res, {
    is_admin: isSystemAdminRole(user.role_code, user.role_name),
    projects: await listLoginProjects(user),
  })
}))

// POST /api/auth/login —— 无鉴权
router.post('/login', loginRules, validate, loginLimiter, asyncHandler(async (req, res) => {
  const { username, password, project, company, forceLogout } = req.body
  const user = await authenticatedUser(req)
  await assertLoginCompany(user, company, project)
  await assertLoginProject(user, project)
  const loginProjectCode = String(project || '').trim()
  const idleMinutes = await getIdleTimeoutMinutes(loginProjectCode ? [loginProjectCode] : [])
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
  res.cookie(REFRESH_COOKIE, signRefresh({ sub: String(user.id), username: user.username, sid: String(session.id) }, refreshJti), refreshCookieOptions)
  ok(res, {
    accessToken: signAccess({ sub: String(user.id), username: user.username, sid: String(session.id) }, accessJti),
    loginProject: project || null,
    user: profile,
    mustChangePassword: !!profile.must_change_password,
    idleTimeoutMinutes: idleMinutes,
  })
}))

// POST /api/auth/refresh —— 用 Refresh Token 换新 Access Token
router.post('/refresh', refreshRules, validate, asyncHandler(async (req, res) => {
  // 优先使用 HttpOnly Cookie；body 传参仅用于兼容旧客户端。
  const refreshToken = readRefreshCookie(req) || req.body?.refreshToken
  if (!refreshToken) return fail(res, 401, ERR.UNAUTHORIZED, '缺少 Refresh Token')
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
    idleTimeoutMinutes: await getIdleTimeoutMinutes(session.login_project ? [session.login_project] : []),
  })
}))

// POST /api/auth/change-password —— 首次登录强制改密（也可由用户主动调用）
router.post('/change-password', authRequired, loadProfile, changePasswordRules, validate,
  asyncHandler(async (req, res) => {
    const { old_password: oldPassword, new_password: newPassword } = req.body
    if (oldPassword === newPassword) {
      return fail(res, 400, ERR.VALIDATION, '新密码不得与原密码相同', [{ field: 'new_password' }])
    }
    const user = await findUserById(req.auth.uid)
    if (!user || typeof user.password_hash !== 'string') {
      return fail(res, 401, ERR.UNAUTHORIZED, '账号不存在')
    }
    if (!(await bcrypt.compare(oldPassword, user.password_hash))) {
      return fail(res, 400, ERR.VALIDATION, '原密码不正确', [{ field: 'old_password' }])
    }
    await pool.query('UPDATE users SET password_hash=$1, must_change_password=$2::boolean WHERE id=$3',
      [bcrypt.hashSync(newPassword, 10), false, req.auth.uid])
    console.info(`[audit] 用户 ${user.username} 修改了登录密码`)
    ok(res, { mustChangePassword: false }, '密码已修改')
  }))

// POST /api/auth/logout —— 登录态；撤销传入的 Refresh Token（可选）
router.post('/logout', authRequired, asyncHandler(async (req, res) => {
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth', sameSite: 'strict', secure: cookieSecure })
  const refreshToken = readRefreshCookie(req) || req.body?.refreshToken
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
  const loginProject = await getSessionLoginProject(req.auth?.sid)
  ok(res, {
    ...req.profile,
    loginProject,
    idleTimeoutMinutes: await getIdleTimeoutMinutes(loginProject ? [loginProject] : []),
  })
}))

export default router
