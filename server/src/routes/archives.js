// 基础档案 / 用户与权限（见 docs/API契约.md 第 5 节）
// 档案数据为受限引用数据（字典/人员等供下拉全量使用），GET 不分页；
// 问题列表/日志等大数据集接口强制分页。
import { Router } from 'express'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import {
  hasPerm, systemAdminOnly, canWritePermissionData, canWriteUsers, canWriteRoles,
} from '../middleware/rbac.js'
import { attachScope, assertProjectsEditable, isSystemAdminRole } from '../middleware/scope.js'
import * as S from '../services/archives.js'
import * as X from '../services/excel.js'
import {
  userRules, roleRules, permRules, projectRules, productRules, personnelRules, batchPersonnelProjectsRules,
  dictItemRules, customFieldRules, noticeTypeRules, todoPrioRules,
  alertRuleCreateRules, alertRulePutRules, rolePermPutRules, requiredFieldsPutRules,
  roleCodeQuery, roleButtonPermsPutRules, roleActionQueryRules, roleActionPutRules,
} from '../schemas/archives.js'
import { calendarYearParam, calendarBody } from '../schemas/projectPlans.js'
import { parseProjectFilter } from '../utils/projectFilter.js'
import * as C from '../services/workCalendar.js'
import { ok, fail, HttpError, ERR } from '../utils/resp.js'

const router = Router()
router.use(authRequired, loadProfile, attachScope)

// 系统预置字段仅系统管理员可写入；非管理员提交时忽略该字段，由各服务 COALESCE 保留原值/默认值。
router.use((req, _res, next) => {
  if (['POST', 'PUT'].includes(req.method)
    && !isSystemAdminRole(req.profile?.role_code, req.profile?.role)
    && req.body && Object.prototype.hasOwnProperty.call(req.body, 'preset')) {
    delete req.body.preset
  }
  next()
})

const guard = (perm) => [hasPerm(perm)]
// 二级菜单权限（一级总权限已移除，统一按页签级权限位鉴权）。
const P = {
  ARCHIVE_PROJECTS: ['ARCHIVE_TAB_PROJECTS'],
  ARCHIVE_PRODUCTS: ['ARCHIVE_TAB_PRODUCTS'],
  ARCHIVE_PERSONNEL: ['ARCHIVE_TAB_PERSONNEL'],
  ARCHIVE_DICT: ['ARCHIVE_TAB_DICT'],
  ARCHIVE_CUSTOM: ['ARCHIVE_TAB_CUSTOM_FIELDS'],
  ARCHIVE_REQUIRED: ['ARCHIVE_TAB_REQUIRED_FIELDS'],
  ARCHIVE_NOTICE_TYPES: ['ARCHIVE_TAB_NOTICE_TYPES'],
  ARCHIVE_TODO_PRIOS: ['ARCHIVE_TAB_TODO_PRIOS'],
  ARCHIVE_CALENDAR: ['ARCHIVE_TAB_PLAN_CALENDAR'],
  SECURITY_USERS: ['SECURITY_TAB_USERS'],
  SECURITY_ROLES: ['SECURITY_TAB_ROLES'],
  SECURITY_ROLES_WRITE: ['SECURITY_TAB_ROLES'],
  // 权限字典为只读公共数据：权限位/角色/角色权限页签均需加载；写操作仍限权限位页签。
  SECURITY_PERMISSIONS: ['SECURITY_TAB_PERMISSIONS', 'SECURITY_TAB_ROLES', 'SECURITY_TAB_MATRIX'],
  SECURITY_PERMISSIONS_WRITE: ['SECURITY_TAB_PERMISSIONS'],
  SECURITY_MATRIX: ['SECURITY_TAB_MATRIX'],
  SECURITY_BUTTON_DATA: ['SECURITY_TAB_BUTTON_DATA'],
  SECURITY_ALERTS_READ: ['SECURITY_TAB_ALERTS'],
  SECURITY_ALERTS_WRITE: ['DASH_ALERT'],
}
const idOf = (req) => req.params.id
const fieldModuleOf = (req) => {
  const m = req.query.module ?? 'issue'
  if (m !== 'issue' && m !== 'plan') {
    throw new HttpError(400, ERR.VALIDATION, '所属类型须为 issue 或 plan')
  }
  return m
}
const checkBodyProjects = (req, _res, next) => {
  try { assertProjectsEditable(req, req.body?.projects); next() } catch (e) { next(e) }
}

// ---------- 用户 ----------
router.get('/users', guard(P.SECURITY_USERS), asyncHandler(async (req, res) => ok(res, await S.listUsers(req.scope, req.query.project, req))))
router.post('/users', guard(P.SECURITY_USERS), canWriteUsers, userRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createUser(req.body, req))))
router.put('/users/:id', guard(P.SECURITY_USERS), canWriteUsers, userRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateUser(idOf(req), req.body, req))))
router.delete('/users/:id', guard(P.SECURITY_USERS), canWriteUsers, asyncHandler(async (req, res) => { await S.removeUser(idOf(req), req); ok(res) }))

// ---------- 角色 / 权限 ----------
// 角色列表同时供人员档案的岗位下拉使用：具备人员页签或角色页签任一权限即可读取。
router.get('/roles', guard([...P.SECURITY_ROLES, ...P.ARCHIVE_PERSONNEL]), asyncHandler(async (req, res) => ok(res, await S.listRoles(req.scope, req.query.project))))
router.post('/roles', guard(P.SECURITY_ROLES_WRITE), canWriteRoles, roleRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createRole(req.body, req))))
router.put('/roles/:code', guard(P.SECURITY_ROLES_WRITE), canWriteRoles, roleRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateRole(req.params.code, req.body, req))))
router.delete('/roles/:code', guard(P.SECURITY_ROLES_WRITE), canWriteRoles, asyncHandler(async (req, res) => { await S.removeRole(req.params.code); ok(res) }))

// 权限位列表供角色/矩阵页签加载下拉与展示，保持可读；写操作收敛为仅系统管理员角色。
router.get('/permissions', guard(P.SECURITY_PERMISSIONS), asyncHandler(async (req, res) => ok(res, await S.listPermissions())))
router.post('/permissions', systemAdminOnly, guard(P.SECURITY_PERMISSIONS_WRITE), hasPerm('PERMISSION_MANAGE'), permRules(false), validate, asyncHandler(async (req, res) => ok(res, await S.createPermission(req.body))))
router.put('/permissions/:code', systemAdminOnly, guard(P.SECURITY_PERMISSIONS_WRITE), hasPerm('PERMISSION_MANAGE'), permRules(true), validate, asyncHandler(async (req, res) => ok(res, await S.updatePermission(req.params.code, req.body))))
router.delete('/permissions/:code', systemAdminOnly, guard(P.SECURITY_PERMISSIONS_WRITE), hasPerm('PERMISSION_MANAGE'), asyncHandler(async (req, res) => { await S.removePermission(req.params.code); ok(res) }))

// ---------- 权限分配矩阵 ----------
router.get('/role-permissions', guard(P.SECURITY_MATRIX), asyncHandler(async (req, res) => ok(res, await S.getRolePerms(req.scope, req.query.project))))
router.put('/role-permissions', guard(P.SECURITY_MATRIX), canWritePermissionData, rolePermPutRules, validate, asyncHandler(async (req, res) =>
  ok(res, await S.putRolePerms(req.body.role_code, req.body.perm_codes, req.profile, req.scope, req.body.project))))

// ---------- 按钮权限 ----------
router.get('/role-button-permissions', guard(P.SECURITY_BUTTON_DATA), roleCodeQuery, validate,
  asyncHandler(async (req, res) => ok(res, await S.getRoleButtonPerms(req.query.role_code, req.query.project))))
router.put('/role-button-permissions', guard(P.SECURITY_BUTTON_DATA), canWritePermissionData,
  roleButtonPermsPutRules, validate, asyncHandler(async (req, res) =>
    ok(res, await S.putRoleButtonPerms(req.body.role_code, req.body.perm_codes, req.profile, req.scope, req.body.project))))
router.get('/role-action-permissions', guard(P.SECURITY_BUTTON_DATA), roleActionQueryRules, validate,
  asyncHandler(async (req, res) => ok(res, await S.getRoleActionPerms(
    req.scope, parseProjectFilter(req.query.role_codes), parseProjectFilter(req.query.project_codes), req.profile))))
router.put('/role-action-permissions', guard(P.SECURITY_BUTTON_DATA), canWritePermissionData,
  roleActionPutRules, validate, asyncHandler(async (req, res) =>
    ok(res, await S.putRoleActionPerms(req.body, req.profile, req.scope))))

// ---------- 项目 / 产品 / 人员 ----------
// 默认只返回已生效项目；includePending=1 供档案页展示申请中/已拒绝记录
router.get('/projects', asyncHandler(async (req, res) => ok(res, await S.listProjects(req.scope,
  req.query.includePending === '1')))) // 按可见项目过滤
router.post('/projects', guard(P.ARCHIVE_PROJECTS), hasPerm('ARCHIVE_CREATE'), projectRules, validate, asyncHandler(async (req, res) => ok(res, await S.createProject(req.body, req))))
router.put('/projects/:id', guard(P.ARCHIVE_PROJECTS), hasPerm('ARCHIVE_EDIT'), projectRules, validate, asyncHandler(async (req, res) => ok(res, await S.updateProject(req.params.id, req.body, req))))
router.delete('/projects/:id', guard(P.ARCHIVE_PROJECTS), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeProject(req.params.id, req); ok(res) }))

// 项目档案 Excel 导入/导出（按项目可见范围过滤）
router.get('/projects/import/fields', guard(P.ARCHIVE_PROJECTS),
  asyncHandler(async (_req, res) => ok(res, X.projectImportFields())))
router.post('/projects/import/headers', guard(P.ARCHIVE_PROJECTS), X.uploadSingle,
  asyncHandler(async (req, res) => ok(res, { headers: await X.readHeaders(req.file.buffer) })))
router.post('/projects/import', guard(P.ARCHIVE_PROJECTS), hasPerm(['ARCHIVE_CREATE', 'ARCHIVE_EDIT']), X.uploadSingle,
  asyncHandler(async (req, res) => {
    let mapping = req.body?.mapping
    if (typeof mapping === 'string') {
      try { mapping = JSON.parse(mapping) } catch { mapping = null }
    }
    const result = await X.importProjectExcel(req.file.buffer, req, mapping)
    console.log(`[project-import] ${req.profile.username} 成功=${result.imported} 失败=${result.failed} 清单=${result.failUrl || '-'}`)
    ok(res, result)
  }))
router.get('/projects/export', guard(P.ARCHIVE_PROJECTS),
  asyncHandler(async (req, res) => {
    const buf = await X.exportProjectExcel(req.scope)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="projects-${Date.now()}.xlsx"`)
    res.send(buf)
  }))

// ---------- 项目计划日历：全局仅管理员维护；项目日历允许该项目可见用户维护 ----------
const calendarRead = guard(P.ARCHIVE_CALENDAR)
const calendarWrite = [...guard(P.ARCHIVE_CALENDAR), systemAdminOnly]
const calendarProjectWrite = (req, res, next) => {
  const target = String(req.body?.project ?? req.params.project ?? '').trim()
  if (!target || target === C.GLOBAL_CALENDAR_PROJECT) return systemAdminOnly(req, res, next)
  if (req.scope && !req.scope.includes(target)) {
    return fail(res, 403, ERR.SCOPE, '无权限维护该项目的日历')
  }
  next()
}
router.get('/project-plan-calendars', calendarRead,
  asyncHandler(async (req, res) => ok(res, await C.listCalendars(req.scope))))
router.get('/project-plan-calendars/gov/:year', calendarRead, calendarYearParam, validate,
  asyncHandler(async (req, res) => ok(res, await C.fetchGovCalendar(req.params.year))))
router.put('/project-plan-calendars/:year', calendarRead, calendarProjectWrite, calendarYearParam, calendarBody, validate,
  asyncHandler(async (req, res) => ok(res, await C.saveCalendar(req.params.year, req.body))))
router.delete('/project-plan-calendars/:year', calendarWrite, calendarYearParam, validate,
  asyncHandler(async (req, res) => ok(res, await C.deleteGlobalCalendar(req.params.year))))
router.delete('/project-plan-calendars/:project/:year', calendarRead, calendarProjectWrite, calendarYearParam, validate,
  asyncHandler(async (req, res) => ok(res, await C.deleteCalendar(req.params.project, req.params.year))))

router.get('/products', attachScope, asyncHandler(async (req, res) => ok(res, await S.listProducts(req.scope))))
router.post('/products', guard(P.ARCHIVE_PRODUCTS), hasPerm('ARCHIVE_CREATE'), productRules, validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createProduct(req.body))))
router.put('/products/:id', guard(P.ARCHIVE_PRODUCTS), hasPerm('ARCHIVE_EDIT'), productRules, validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateProduct(req.params.id, req.body))))
router.delete('/products/:id', guard(P.ARCHIVE_PRODUCTS), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeProduct(req.params.id); ok(res) }))

router.get('/personnel', asyncHandler(async (req, res) => ok(res, await S.listPersonnel(req.scope))))

// 人员档案 Excel 导入/导出
router.get('/personnel/import/fields', guard(P.ARCHIVE_PERSONNEL),
  asyncHandler(async (_req, res) => ok(res, X.personnelImportFields())))
router.post('/personnel/import/headers', guard(P.ARCHIVE_PERSONNEL), X.uploadSingle,
  asyncHandler(async (req, res) => ok(res, { headers: await X.readHeaders(req.file.buffer) })))
router.post('/personnel/import', guard(P.ARCHIVE_PERSONNEL), hasPerm(['ARCHIVE_CREATE', 'ARCHIVE_EDIT']), X.uploadSingle,
  asyncHandler(async (req, res) => {
    let mapping = req.body?.mapping
    if (typeof mapping === 'string') {
      try { mapping = JSON.parse(mapping) } catch { mapping = null }
    }
    const result = await X.importPersonnelExcel(req.file.buffer, req, mapping)
    console.log(`[personnel-import] ${req.profile.username} 成功=${result.imported} 失败=${result.failed} 清单=${result.failUrl || '-'}`)
    ok(res, result)
  }))
router.get('/personnel/export', guard(P.ARCHIVE_PERSONNEL),
  asyncHandler(async (_req, res) => {
    const buf = await X.exportPersonnelExcel()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="personnel-${Date.now()}.xlsx"`)
    res.send(buf)
  }))

router.put('/personnel/batch-projects', guard(P.ARCHIVE_PERSONNEL), hasPerm('ARCHIVE_EDIT'),
  batchPersonnelProjectsRules, validate, checkBodyProjects,
  asyncHandler(async (req, res) => ok(res, await S.batchAssignPersonnelProjects(req.body, req))))
router.post('/personnel', guard(P.ARCHIVE_PERSONNEL), hasPerm('ARCHIVE_CREATE'), personnelRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createPersonnel(req.body, req))))
router.put('/personnel/:id', guard(P.ARCHIVE_PERSONNEL), hasPerm('ARCHIVE_EDIT'), personnelRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updatePersonnel(req.params.id, req.body, req))))
router.delete('/personnel/:id', guard(P.ARCHIVE_PERSONNEL), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removePersonnel(req.params.id, req); ok(res) }))

// ---------- 字典项 ----------
router.get('/dict-items', asyncHandler(async (req, res) => ok(res, await S.listDictItems(req.query.dict_key, req.scope))))
router.post('/dict-items', guard(P.ARCHIVE_DICT), hasPerm('ARCHIVE_CREATE'), dictItemRules(false), validate, asyncHandler(async (req, res) => ok(res, await S.createDictItem(req.body, req))))
router.put('/dict-items/:id', guard(P.ARCHIVE_DICT), hasPerm('ARCHIVE_EDIT'), dictItemRules(true), validate, asyncHandler(async (req, res) => ok(res, await S.updateDictItem(idOf(req), req.body, req))))
router.delete('/dict-items/:id', guard(P.ARCHIVE_DICT), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeDictItem(idOf(req), req); ok(res) }))

// ---------- 自定义字段 / 必填字段 ----------
router.get('/custom-fields', attachScope, asyncHandler(async (req, res) => ok(res, await S.listCustomFields(req.scope))))
router.post('/custom-fields', guard(P.ARCHIVE_CUSTOM), hasPerm('ARCHIVE_CREATE'), customFieldRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createCustomField(req.body))))
router.put('/custom-fields/:id', guard(P.ARCHIVE_CUSTOM), hasPerm('ARCHIVE_EDIT'), customFieldRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateCustomField(req.params.id, req.body))))
router.delete('/custom-fields/:id', guard(P.ARCHIVE_CUSTOM), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeCustomField(req.params.id); ok(res) }))

router.get('/required-fields', asyncHandler(async (req, res) => ok(res, await S.getRequiredFields(req.query.project, fieldModuleOf(req)))))
router.get('/required-fields/rules', guard(P.ARCHIVE_REQUIRED), asyncHandler(async (req, res) => ok(res, await S.getRequiredFieldRules(req.scope, fieldModuleOf(req)))))
router.put('/required-fields', guard(P.ARCHIVE_REQUIRED), hasPerm('ARCHIVE_EDIT'), requiredFieldsPutRules, validate, asyncHandler(async (req, res) =>
  ok(res, await S.putRequiredFields(req.body.fields, req, req.query.project, fieldModuleOf(req)))))

// ---------- 通知类型 / 待办优先级 ----------
router.get('/notice-types', attachScope, asyncHandler(async (req, res) => ok(res, await S.listNoticeTypes(req.scope))))
router.post('/notice-types', guard(P.ARCHIVE_NOTICE_TYPES), hasPerm('ARCHIVE_CREATE'), noticeTypeRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createNoticeType(req.body))))
router.put('/notice-types/:id', guard(P.ARCHIVE_NOTICE_TYPES), hasPerm('ARCHIVE_EDIT'), noticeTypeRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateNoticeType(idOf(req), req.body))))
router.delete('/notice-types/:id', guard(P.ARCHIVE_NOTICE_TYPES), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeNoticeType(idOf(req)); ok(res) }))

router.get('/todo-prios', attachScope, asyncHandler(async (req, res) => ok(res, await S.listTodoPrios(req.scope))))
router.post('/todo-prios', guard(P.ARCHIVE_TODO_PRIOS), hasPerm('ARCHIVE_CREATE'), todoPrioRules(false), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.createTodoPrio(req.body))))
router.put('/todo-prios/:id', guard(P.ARCHIVE_TODO_PRIOS), hasPerm('ARCHIVE_EDIT'), todoPrioRules(true), validate, checkBodyProjects, asyncHandler(async (req, res) => ok(res, await S.updateTodoPrio(req.params.id, req.body))))
router.delete('/todo-prios/:id', guard(P.ARCHIVE_TODO_PRIOS), hasPerm('ARCHIVE_DELETE'), asyncHandler(async (req, res) => { await S.removeTodoPrio(req.params.id); ok(res) }))

// ---------- 预警规则 ----------
router.get('/alert-rule-options', guard(P.SECURITY_ALERTS_READ),
  asyncHandler(async (req, res) => ok(res, await S.listAlertRuleOptions(req.query.module))))
router.get('/alert-rules', guard(P.SECURITY_ALERTS_READ),
  asyncHandler(async (req, res) => ok(res, await S.listAlertRules(req.scope, req.query.project, req.query.module))))
router.post('/alert-rules', guard(P.SECURITY_ALERTS_WRITE), alertRuleCreateRules, validate, checkBodyProjects,
  asyncHandler(async (req, res) => ok(res, await S.createAlertRule(req.body, req))))
router.put('/alert-rules', guard(P.SECURITY_ALERTS_WRITE), alertRulePutRules, validate, checkBodyProjects,
  asyncHandler(async (req, res) => ok(res, await S.putAlertRule(req.body, req))))
router.delete('/alert-rules/:id', guard(P.SECURITY_ALERTS_WRITE),
  asyncHandler(async (req, res) => { await S.removeAlertRule(idOf(req), req); ok(res) }))

export default router
