// 项目计划：编写 / Excel 导入 / 父子级汇总
import { Router } from 'express'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { hasPerm, denyReadonlyFields } from '../middleware/rbac.js'
import { attachScope } from '../middleware/scope.js'
import { ok } from '../utils/resp.js'
import { uploadSingle, readHeaders } from '../services/excel.js'
import {
  planBody, planIdParam, batchPlanBody,
  columnSettingsQuery, columnSettingsBody,
  versionProjectQuery, versionCompareQuery, versionChangeBody, versionIdParam, versionDeleteQuery,
} from '../schemas/projectPlans.js'
import * as P from '../services/projectPlans.js'
import * as V from '../services/projectPlanVersions.js'
import * as C from '../services/workCalendar.js'
import * as CS from '../services/planColumnSettings.js'

const router = Router()
router.use(authRequired, loadProfile, attachScope)

router.get('/', hasPerm('PLAN_VIEW'),
  asyncHandler(async (req, res) => {
    const project = typeof req.query.project === 'string' ? req.query.project : null
    ok(res, await P.listPlans(req.scope, project))
  }))

router.get('/columns', hasPerm('PLAN_VIEW'), columnSettingsQuery, validate,
  asyncHandler(async (req, res) => ok(res, await CS.getColumnSettings(req.profile.id, req.query.project))))

router.put('/columns', hasPerm('PLAN_COLUMN_SETTING'), columnSettingsBody, validate,
  asyncHandler(async (req, res) => ok(res,
    await CS.saveColumnSettings(req.profile.id, req.body.project, req.body.visible_keys))))

// 版本：首次访问自动建立基线；变更版本会复制所选快照为当前可编辑草稿，保存草稿后生成正式版本。
router.get('/versions', hasPerm('PLAN_VIEW'), versionProjectQuery, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.listPlanVersions(req.query.project, req.scope, req.profile))))

router.get('/versions/compare', hasPerm('PLAN_VIEW'), versionCompareQuery, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.comparePlanVersions(req.query.project, req.query.ids, req.scope, req.profile))))

router.post('/versions/change', hasPerm('PLAN_VERSION_CHANGE'), versionChangeBody, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.changePlanVersion(req.body.project, req.body.version_id, req.profile, req.scope))))

router.delete('/versions', hasPerm('PLAN_VERSION_DELETE'), versionDeleteQuery, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.deletePlanVersions(req.query.project, req.query.ids, req.scope))))

router.post('/versions/:id/save', hasPerm('PLAN_SAVE'), versionIdParam, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.savePlanVersion(Number(req.params.id), req.scope, req.profile))))

router.post('/versions/:id/refresh', hasPerm('PLAN_SAVE'), versionIdParam, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.refreshPlanVersion(Number(req.params.id), req.scope, req.profile))))

router.post('/versions/:id/cancel', hasPerm('PLAN_VERSION_CHANGE'), versionIdParam, validate,
  asyncHandler(async (req, res) => ok(res,
    await V.cancelPlanVersion(Number(req.params.id), req.profile, req.scope))))

// 导入：先读表头供前端字段对照，再按 mapping 导入（失败行生成清单文件）
router.get('/import/fields', hasPerm('PLAN_IMPORT'),
  asyncHandler(async (_req, res) => ok(res, P.planImportFields())))
router.post('/import/headers', hasPerm('PLAN_IMPORT'), uploadSingle,
  asyncHandler(async (req, res) => {
    if (!req.file) throw new Error('请选择 Excel 文件')
    ok(res, { headers: await readHeaders(req.file.buffer) })
  }))
router.post('/import', hasPerm('PLAN_IMPORT'), uploadSingle,
  asyncHandler(async (req, res) => {
    if (!req.file) throw new Error('请选择 Excel 文件')
    let mapping = req.body?.mapping
    if (typeof mapping === 'string') {
      try { mapping = JSON.parse(mapping) } catch { mapping = null }
    }
    try {
      const result = await P.importPlans(req.file.buffer, req.profile, req.scope, mapping)
      console.log(`[plan-import] ${req.profile.username} 成功=${result.imported} 失败=${result.failed} 清单=${result.failUrl || '-'}`)
      ok(res, result)
    } catch (e) {
      console.error(`[plan-import] ${req.profile.username} 失败: ${e.message}`, e.stack)
      throw e
    }
  }))

// 导出：按当前项目筛选 + 数据范围导出全部计划（不分页）
router.get('/export', hasPerm('PLAN_EXPORT'),
  asyncHandler(async (req, res) => {
    const project = typeof req.query.project === 'string' && req.query.project ? req.query.project : null
    const buf = await P.exportPlans(req.scope, project, req)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="project-plans-${Date.now()}.xlsx"`)
    res.send(buf)
  }))

router.get('/calendars', hasPerm('PLAN_VIEW'),
  asyncHandler(async (req, res) => ok(res, await C.listCalendars(req.scope))))

router.post('/batch', hasPerm('PLAN_BATCH_EDIT'), denyReadonlyFields('plan'), batchPlanBody, validate,
  asyncHandler(async (req, res) => ok(res, await P.batchSavePlans(req.body.rows, req.profile, req.scope))))

router.post('/', hasPerm('PLAN_CREATE'), denyReadonlyFields('plan'), planBody, validate,
  asyncHandler(async (req, res) => ok(res, await P.createPlan(req.body, req.profile, req.scope))))

router.get('/:id/logs', hasPerm('PLAN_VIEW'), planIdParam, validate,
  asyncHandler(async (req, res) => ok(res, await P.logsOfPlan(req.params.id, req.scope))))

router.put('/:id', hasPerm('PLAN_SAVE'), denyReadonlyFields('plan'), planIdParam, planBody, validate,
  asyncHandler(async (req, res) => ok(res, await P.updatePlan(req.params.id, req.body, req.scope, req.profile))))

router.delete('/:id', hasPerm('PLAN_DELETE_SELECTED'), planIdParam, validate,
  asyncHandler(async (req, res) => ok(res, await P.deletePlan(req.params.id, req.scope))))

export default router
