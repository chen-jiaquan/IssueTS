// 只读元数据（见 docs/API契约.md 第 6 节）：主题/字段/统计维度/功能与字段说明
import { Router } from 'express'
import { asyncHandler } from '../middleware/error.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { attachScope, isSystemAdminRole } from '../middleware/scope.js'
import { hasPerm, systemAdminOnly } from '../middleware/rbac.js'
import { validate } from '../middleware/validate.js'
import { pool } from '../db/pool.js'
import { ok, fail, ERR } from '../utils/resp.js'
import { STAT_DIMS } from '../constants/statDims.js'
import { ISSUE_COLS, ISSUE_FORM_FIELDS } from '../constants/issueFields.js'
import {
  issueExportLimitRules, idleTimeoutRules, excelImportSettingsRules, defaultUserPasswordRules,
  defaultPasswordQueryRules, todoDueDaysRules, todoStatusesRules,
  codeRulesRules, codeRuleFieldsRules,
} from '../schemas/config.js'
import {
  getIssueExportLimit, setIssueExportLimit, getDefaultUserPasswordMeta, setDefaultUserPassword,
  getTodoDueDays, setTodoDueDays, getTodoStatuses, setTodoStatuses,
  getPlanExportLimit, setPlanExportLimit, getReportExportLimit, setReportExportLimit,
  getExcelImportSettings, setExcelImportSettings,
  getCodeRuleConfigs, listCodeRuleFields, setCodeRules,
} from '../services/settings.js'
// 自动下线配置经 sessions 层读写，写入时同时清空内存缓存。
import { getIdleTimeoutMinutes, setIdleTimeoutMinutes } from '../services/sessions.js'

const router = Router()
router.use(authRequired)

const THEME_OPTIONS = [
  { key: 'ocean', label: '深空蓝', dark: true },
  { key: 'paper', label: '云白', dark: false },
  { key: 'warm', label: '暖砂', dark: false },
]

// COLS / FIELDS 统一来自 constants/issueFields.js，避免与校验/日志/导出各维护一份
const COLS = ISSUE_COLS
const FIELDS = ISSUE_FORM_FIELDS

router.get('/', asyncHandler(async (_req, res) => ok(res, { themes: THEME_OPTIONS.map((t) => t.key) })))
router.get('/theme-options', asyncHandler(async (_req, res) => ok(res, THEME_OPTIONS)))
router.get('/stat-dims', asyncHandler(async (_req, res) => ok(res, STAT_DIMS)))

// 系统设置：问题导出上限，0=不限制（按二级菜单权限）
const SETTINGS_PERMS = ['SECURITY_TAB_SETTINGS']
router.get('/settings/issue-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getIssueExportLimit(req.query.project, req.scope, req))))
router.put('/settings/issue-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  issueExportLimitRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setIssueExportLimit(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// 系统设置：无操作自动下线时间（按所选项目解析）
router.get('/settings/idle-timeout', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res,
    await getIdleTimeoutMinutes(req.query.project, req.scope, req))))
router.put('/settings/idle-timeout', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  idleTimeoutRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setIdleTimeoutMinutes(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// 系统设置：项目计划导出上限，0=不限制
router.get('/settings/plan-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getPlanExportLimit(req.query.project, req.scope, req))))
router.put('/settings/plan-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  issueExportLimitRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setPlanExportLimit(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// 系统设置：报表导出上限，0=不限制
router.get('/settings/report-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getReportExportLimit(req.query.project, req.scope, req))))
router.put('/settings/report-export-limit', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  issueExportLimitRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setReportExportLimit(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// 系统设置：所有模块 Excel 导入文件大小与请求超时（全局统一）
// Excel 导入上限是所有导入用户都要读取的运行时参数，读取仅需登录；写入仍限定系统管理员。
router.get('/settings/excel-import', asyncHandler(async (_req, res) => ok(res, await getExcelImportSettings())))
router.put('/settings/excel-import', loadProfile, systemAdminOnly,
  excelImportSettingsRules, validate,
  asyncHandler(async (req, res) => ok(res, await setExcelImportSettings(req.body, { req }))))

// 系统设置：人员下推用户时的初始密码（系统设置 + 用户管理权限可配置/查看）
router.get('/settings/default-user-password', loadProfile, attachScope,
  hasPerm(SETTINGS_PERMS), hasPerm('USER_MANAGE'),
  defaultPasswordQueryRules, validate,
  asyncHandler(async (req, res) => {
    const { value, configured } = await getDefaultUserPasswordMeta(req.query.project, req.scope, req)
    const revealed = req.query.reveal === '1'
    // 明文回显仅限系统管理员角色，并记录审计日志；其他角色仍可读取长度用于展示。
    if (revealed && !isSystemAdminRole(req.profile?.role_code, req.profile?.role)) {
      return fail(res, 403, ERR.FORBIDDEN, '仅系统管理员可查看初始口令明文')
    }
    if (revealed) console.info(`[audit] 用户 ${req.profile?.username} 查看了人员下推初始口令`)
    ok(res, {
      configured,
      length: value ? String(value).length : 0,
      ...(revealed ? { value } : {}),
    })
  }))
router.put('/settings/default-user-password', loadProfile, attachScope,
  hasPerm(SETTINGS_PERMS), hasPerm('USER_MANAGE'),
  defaultUserPasswordRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setDefaultUserPassword(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// 系统设置：项目/人员/问题跟踪编码规则
router.get('/settings/code-rule-fields', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  codeRuleFieldsRules, validate,
  asyncHandler(async (req, res) => ok(res, await listCodeRuleFields(req.query.type))))
router.get('/settings/code-rules', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getCodeRuleConfigs(req.query.project, req.scope, req))))
router.put('/settings/code-rules', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  codeRulesRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setCodeRules(req.body, { projects: req.body.projects, req }))))

// 系统设置：待办清单生成规则（完成时间窗口 + 状态白名单）
router.get('/settings/todo-due-days', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getTodoDueDays(req.query.project, req.scope, req))))
router.put('/settings/todo-due-days', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  todoDueDaysRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setTodoDueDays(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))
router.get('/settings/todo-statuses', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  asyncHandler(async (req, res) => ok(res, await getTodoStatuses(req.query.project, req.scope, req))))
router.put('/settings/todo-statuses', loadProfile, attachScope, hasPerm(SETTINGS_PERMS),
  todoStatusesRules, validate,
  asyncHandler(async (req, res) => ok(res,
    await setTodoStatuses(req.body.value, { projects: req.body.projects, id: req.body.id, req }))))

// COLS/FIELDS/字典/人员（前端渲染表单与表头的数据源，一次拉全）
// scope=1：首页等场景只返回当前用户可见项目及对应人员
router.get('/fields', loadProfile, attachScope, asyncHandler(async (req, res) => {
  const scoped = req.query.scope === '1'
  const scope = scoped ? req.scope : null
  // scope=null 不过滤；scope=[] 不可见任何项目专属数据（通用项仍可见）；数组=按项目过滤
  const arrCond = (col, idx = 1) => scope === null ? '' : (scope.length ? `AND ${col} = ANY($${idx}::text[])` : 'AND FALSE')
  const overlapCond = (col, idx = 1) => scope === null ? ''
    : (scope.length
      ? `AND (cardinality(${col})=0 OR ${col} && $${idx}::text[] OR ${col} @> ARRAY['ALL']::text[])`
      : `AND cardinality(${col})=0`)
  const sp = scope && scope.length ? [scope] : []
  const dict = await pool.query(
    `SELECT dict_key, value, label, color, note, product_code, project_code FROM dict_items
     WHERE enabled = true ${scope === null ? '' : (scope.length ? "AND (project_code='' OR project_code = ANY($1::text[]))" : "AND project_code=''")}
     ORDER BY dict_key, sort, id`, sp)
  const personnel = await pool.query(
    `SELECT p.code, p.name, p.role, r.name AS role_name, p."group", p.color, p.projects
     FROM personnel p LEFT JOIN roles r ON r.code = p.role
     WHERE p.enabled = true
       ${scope === null ? '' : (scope.length ? "AND (p.projects ? 'ALL' OR p.projects ?| $1::text[])" : 'AND FALSE')}
     ORDER BY p.code`, sp)
  const projects = await pool.query(
    `SELECT code, name, color FROM projects WHERE enabled = true ${arrCond('code')}
     ORDER BY code`, sp)
  const products = await pool.query(
    `SELECT code, note, color, projects FROM products WHERE enabled = true ${overlapCond('projects')}
     ORDER BY code`, sp)
  const customFields = await pool.query(
    `SELECT key, label, type, module, projects FROM custom_fields WHERE enabled = true ${overlapCond('projects')}
     ORDER BY key`, sp)
  const noticeTypes = await pool.query(
    `SELECT id, name, projects FROM notice_types WHERE enabled = true ${overlapCond('projects')}
     ORDER BY id`, sp)
  const todoPrios = await pool.query(
    `SELECT code, label, projects FROM todo_prios WHERE enabled = true ${overlapCond('projects')}
     ORDER BY code`, sp)
  const grouped = {}
  for (const r of dict.rows) (grouped[r.dict_key] ??= []).push(r)
  ok(res, {
    cols: COLS, fields: FIELDS, customFields: customFields.rows,
    dicts: grouped, personnel: personnel.rows, projects: projects.rows,
    products: products.rows, noticeTypes: noticeTypes.rows, todoPrios: todoPrios.rows,
  })
}))

// 功能与字段说明（只读聚合，随配置自动更新的对照清单）
router.get('/feature-doc', loadProfile, asyncHandler(async (_req, res) => {
  const counts = await pool.query(`
    SELECT (SELECT count(*) FROM projects) AS projects,
           (SELECT count(*) FROM products) AS products,
           (SELECT count(*) FROM personnel) AS personnel,
           (SELECT count(*) FROM dict_items) AS dict_items,
           (SELECT count(*) FROM custom_fields) AS custom_fields,
           (SELECT count(*) FROM required_fields) AS required_fields,
           (SELECT count(*) FROM permissions) AS permissions`)
  ok(res, {
    menus: [
      { key: 'home', label: '首页', perm: 'DASH_VIEW' },
      { key: 'issues', label: '问题跟踪', perm: 'ISSUE_VIEW' },
      { key: 'stats', label: '统计报表', perm: 'ISSUE_VIEW' },
      { key: 'archives', label: '基础档案设置', perm: 'ARCHIVE_TAB_PROJECTS' },
      { key: 'security', label: '用户与权限', perm: 'SECURITY_TAB_USERS' },
    ],
    permsModule: `见 permissions 表（${counts.rows[0].permissions} 项权限位）`,
    counts: counts.rows[0],
  })
}))

export default router
