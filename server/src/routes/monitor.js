import { Router } from 'express'
import { query } from 'express-validator'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { attachScope, isSystemAdminRole } from '../middleware/scope.js'
import { hasPerm, systemAdminOnly } from '../middleware/rbac.js'
import { ok, fail, ERR } from '../utils/resp.js'
import { getMonitorStatus, getUserMonitorStatus } from '../services/monitor.js'
import { kickSession } from '../services/sessions.js'
import { getPortConfig, updatePortConfig } from '../services/envConfig.js'

const router = Router()
router.use(authRequired, loadProfile, attachScope)

const canViewMonitor = hasPerm(['SECURITY_TAB_USER_MONITOR', 'SECURITY_TAB_SYSTEM_MONITOR'])
const canUserMonitor = hasPerm('SECURITY_TAB_USER_MONITOR')
const canSystemMonitor = hasPerm('SECURITY_TAB_SYSTEM_MONITOR')
const isSystemAdmin = (req) => isSystemAdminRole(req.profile?.role_code, req.profile?.role)
const monitorStatusRules = [
  query('project').optional({ nullable: true }).isString().isLength({ max: 2000 }).withMessage('项目筛选值非法'),
  query('company').optional({ nullable: true }).isString().isLength({ max: 2000 }).withMessage('公司筛选值非法'),
]

// 非管理员只有用户监控权限时，只返回用户侧数据，不暴露数据库/服务器状态。
router.get('/status', canViewMonitor, monitorStatusRules, validate,
  asyncHandler(async (req, res) => {
    const canSeeSystem = isSystemAdmin(req)
      && (req.profile?.perms || []).includes('SECURITY_TAB_SYSTEM_MONITOR')
    const status = canSeeSystem
      ? await getMonitorStatus(req.scope, req.query.project, req.query.company)
      : await getUserMonitorStatus(req.scope, req.query.project, req.query.company)
    ok(res, status)
  }))

// 端口配置可改写 .env，收敛为仅系统管理员；自动下线配置统一在 /api/config/settings/idle-timeout 维护。
router.get('/ports', systemAdminOnly, canSystemMonitor,
  asyncHandler(async (_req, res) => ok(res, await getPortConfig())))
router.put('/ports', systemAdminOnly, canSystemMonitor,
  asyncHandler(async (req, res) => ok(res, await updatePortConfig(req.body))))

// 用户监控允许按权限位授权给非管理员；非管理员只能下线自己项目范围内可见的会话。
router.post('/sessions/:id/kick', canUserMonitor, asyncHandler(async (req, res) => {
  if (!isSystemAdmin(req)) {
    const { users } = await getUserMonitorStatus(req.scope)
    const visible = users.online.sessions.some((s) => String(s.id) === String(req.params.id))
    if (!visible) return fail(res, 403, ERR.FORBIDDEN, '无权下线该项目的在线会话')
  }
  const kicked = await kickSession(req.params.id)
  if (!kicked) return fail(res, 404, ERR.NOT_FOUND, '在线会话不存在或已结束')
  ok(res, { id: Number(req.params.id) }, '已强制下线')
}))

export default router
