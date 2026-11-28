import { Router } from 'express'
import { asyncHandler } from '../middleware/error.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { attachScope } from '../middleware/scope.js'
import { hasPerm } from '../middleware/rbac.js'
import { ok, fail, ERR } from '../utils/resp.js'
import { getMonitorStatus } from '../services/monitor.js'
import {
  kickSession, getIdleTimeoutMinutes, setIdleTimeoutMinutes,
} from '../services/sessions.js'
import { getPortConfig, updatePortConfig } from '../services/envConfig.js'

const router = Router()
router.use(authRequired, loadProfile, attachScope)

const canViewMonitor = hasPerm(['SECURITY_TAB_USER_MONITOR', 'SECURITY_TAB_SYSTEM_MONITOR'])
const canUserMonitor = hasPerm('SECURITY_TAB_USER_MONITOR')
const canSystemMonitor = hasPerm('SECURITY_TAB_SYSTEM_MONITOR')

router.get('/status', canViewMonitor,
  asyncHandler(async (req, res) => ok(res, await getMonitorStatus(req.scope, req.query.project))))
router.get('/ports', canSystemMonitor,
  asyncHandler(async (_req, res) => ok(res, await getPortConfig())))
router.put('/ports', canSystemMonitor,
  asyncHandler(async (req, res) => ok(res, await updatePortConfig(req.body))))
router.get('/idle-timeout', canSystemMonitor,
  asyncHandler(async (_req, res) => ok(res, { minutes: await getIdleTimeoutMinutes() })))
router.put('/idle-timeout', canSystemMonitor, asyncHandler(async (req, res) =>
  ok(res, { minutes: await setIdleTimeoutMinutes(req.body.minutes) })))
router.post('/sessions/:id/kick', canUserMonitor, asyncHandler(async (req, res) => {
  const kicked = await kickSession(req.params.id)
  if (!kicked) return fail(res, 404, ERR.NOT_FOUND, '在线会话不存在或已结束')
  ok(res, { id: Number(req.params.id) }, '已强制下线')
}))

export default router
