import crypto from 'node:crypto'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import {
  CODE_RULE_FIELD_OPTIONS, CODE_RULE_FIELD_TOKENS, CODE_RULE_FIELD_TOKENS_BY_TYPE,
  CODE_RULE_GLOBAL_LOCKED_TOKENS, DEFAULT_CODE_RULE_CONFIGS, DEFAULT_CODE_RULES,
  codeRuleConfigToPattern, codeRulePatternToConfig,
} from '../constants/codeRules.js'
import { parseProjectFilter } from '../utils/projectFilter.js'

// 系统设置：兼容历史 app_meta 全局值；新增项目维度设置存 system_settings。
// 读取优先级：匹配项目 > ALL > 全局(空数组) > app_meta > 默认值。
export const ISSUE_EXPORT_LIMIT_KEY = 'issue_export_limit'
export const DEFAULT_ISSUE_EXPORT_LIMIT = 0 // 0=不限制
export const PLAN_EXPORT_LIMIT_KEY = 'plan_export_limit'
export const DEFAULT_PLAN_EXPORT_LIMIT = 0 // 0=不限制
export const REPORT_EXPORT_LIMIT_KEY = 'report_export_limit'
export const DEFAULT_REPORT_EXPORT_LIMIT = 0 // 0=不限制
export const EXCEL_IMPORT_MAX_MB_KEY = 'excel_import_max_mb'
export const DEFAULT_EXCEL_IMPORT_MAX_MB = 20 // 所有模块 Excel 导入文件大小上限（MB）
export const EXCEL_IMPORT_TIMEOUT_SECONDS_KEY = 'excel_import_timeout_seconds'
export const DEFAULT_EXCEL_IMPORT_TIMEOUT_SECONDS = 15 // 所有模块 Excel 导入请求超时（秒）
export const DEFAULT_USER_PASSWORD_KEY = 'default_user_password'
// 人员下推用户的初始口令：未显式配置时使用进程启动时随机生成的值，避免使用公开固定口令。
export const DEFAULT_USER_PASSWORD = `Iss@${crypto.randomBytes(9).toString('base64url')}`
export const TODO_DUE_DAYS_KEY = 'todo_due_days'
export const DEFAULT_TODO_DUE_DAYS = 7 // 待办完成时间窗口：不晚于今天 + N 天（含逾期）
export const TODO_STATUSES_KEY = 'todo_statuses'
export const DEFAULT_TODO_STATUSES = ['未开始', '进行中', '暂停'] // 进入待办清单的状态白名单
export const PROJECT_REGISTRATION_TEXT_KEY = 'project_registration_text'
export const DEFAULT_PROJECT_REGISTRATION_TEXT = '提交后项目档案将标记为“申请中”，管理员审核通过后生效'
export const USER_REGISTRATION_TEXT_KEY = 'user_registration_text'
export const DEFAULT_USER_REGISTRATION_TEXT = '名称、岗位、所属公司、手机、邮箱、所属项目必填；人员编码由系统自动生成，提交后进入人员档案待审核，通过后生成用户账号'
export const IDLE_TIMEOUT_KEY = 'session_idle_timeout_minutes'
export const DEFAULT_IDLE_MINUTES = 30 // 无操作自动下线默认时间（分钟）

// 编码规则：结构化配置（前缀 + 字段 + 流水号位数），内部仍转换为规则串供生成器使用。
export { DEFAULT_CODE_RULES, DEFAULT_CODE_RULE_CONFIGS }

export const CODE_RULE_KEYS = {
  project: 'code_rule_project',
  personnel: 'code_rule_personnel',
  issue: 'code_rule_issue',
}

const SETTING_COLS = 'id, setting_key AS key, projects, value'
const normalizeCodes = (v) => [...parseProjectFilter(v)].sort()
const normalizeProjects = (v) => normalizeCodes(v)
const isAdminActor = (req) => isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)

function assertProjectAccess(scope, codes) {
  if (scope === null || scope === undefined || !codes.length) return
  for (const code of codes) {
    if (code === 'ALL' || !scope.includes(code)) {
      throw new HttpError(403, ERR.SCOPE, `无权访问项目：${code}`)
    }
  }
}

function assertSettingProjectsEditable(req, projects) {
  // 内部服务调用不传 req，保持历史行为；带 req 的接口按角色判断。
  if (!req || isAdminActor(req)) return
  if (!projects.length || projects.includes('ALL')) {
    throw new HttpError(403, ERR.SCOPE, '非管理员只能维护具体项目的系统设置')
  }
  const scope = req?.scope
  const bad = scope && Array.isArray(scope) ? projects.find((p) => !scope.includes(p)) : null
  if (bad) throw new HttpError(403, ERR.SCOPE, `无权维护项目：${bad}`)
}

function visibleSettingRows(rows, scope, canReadGlobal) {
  // 全局配置（projects 为空）运行时始终参与解析；仅非管理员的展示请求隐藏全局行。
  const candidates = canReadGlobal ? rows : rows.filter((r) => (r.projects || []).length)
  if (scope === null || scope === undefined) return candidates
  if (!scope.length) return canReadGlobal ? candidates : []
  return candidates.filter((r) => {
    const own = r.projects || []
    return !own.length || own.includes('ALL') || own.some((p) => scope.includes(p))
  })
}

async function validateProjects(projects) {
  const codes = projects.filter((p) => p !== 'ALL')
  if (!codes.length) return projects
  const { rows } = await pool.query("SELECT code FROM projects WHERE status = '已生效' AND code = ANY($1)", [codes])
  if (rows.length !== codes.length) {
    throw new HttpError(400, ERR.VALIDATION, '所属项目编码不存在', [{ field: 'projects' }])
  }
  return projects
}

async function rowsOf(key) {
  const { rows } = await pool.query(
    `SELECT ${SETTING_COLS} FROM system_settings
     WHERE setting_key=$1 OR setting_key LIKE $2 ORDER BY id`, [key, `${key}:%`])
  return rows
}

function pickRow(rows, codes, scope, canReadGlobal) {
  const candidates = visibleSettingRows(rows, scope, canReadGlobal)
  if (codes.length) {
    const exact = candidates.find((r) => (r.projects || []).some((p) => codes.includes(p)))
    if (exact) return exact
  }
  const all = candidates.find((r) => (r.projects || []).includes('ALL'))
  if (all) return all
  return candidates.find((r) => !(r.projects || []).length)
}

async function appMetaValue(key) {
  const { rows } = await pool.query('SELECT value FROM app_meta WHERE key=$1', [key])
  return rows[0]?.value
}

async function resolveValue(key, projects, fallback, parse, scope, req) {
  const codes = normalizeCodes(projects)
  assertProjectAccess(scope, codes)
  // 内部服务调用不传 req，保持历史行为；带 req 的接口按角色判断是否能读全局配置。
  const canReadGlobal = !req || isAdminActor(req)
  const row = pickRow(await rowsOf(key), codes, scope, canReadGlobal)
  const raw = row?.value ?? (canReadGlobal ? await appMetaValue(key) : undefined)
  return parse(raw, fallback)
}

function parseLimit(raw) {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_ISSUE_EXPORT_LIMIT
}

function parseExcelImportMaxMb(raw) {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 && value <= 200
    ? value : DEFAULT_EXCEL_IMPORT_MAX_MB
}

function parseExcelImportTimeoutSeconds(raw) {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 && value <= 600
    ? value : DEFAULT_EXCEL_IMPORT_TIMEOUT_SECONDS
}

function parsePassword(raw) {
  return typeof raw === 'string' && raw.length >= 6 ? raw : DEFAULT_USER_PASSWORD
}

function parseTodoDays(raw) {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 && value <= 365 ? value : DEFAULT_TODO_DUE_DAYS
}

function parseTodoStatuses(raw) {
  try {
    const value = JSON.parse(raw)
    if (Array.isArray(value) && value.length && value.every((v) => typeof v === 'string' && v.trim())) {
      return [...new Set(value.map((v) => v.trim()))]
    }
  } catch { /* 回退默认值 */ }
  return [...DEFAULT_TODO_STATUSES]
}

function parseText(raw, fallback) {
  return typeof raw === 'string' && raw.trim() ? raw : fallback
}

export const listCodeRuleFields = (type) => CODE_RULE_FIELD_OPTIONS[type] || []

// 结构化规则校验：开头字母 + 当前单据可选字段 + 流水号位数。
export function assertCodeRuleConfig(raw, label = '编码规则', type = null) {
  const config = typeof raw === 'string' ? codeRulePatternToConfig(raw) : raw
  if (!config) throw new HttpError(400, ERR.VALIDATION, `${label}格式非法`, [{ field: label }])
  const prefix = String(config.prefix || '').trim().toUpperCase()
  if (!/^[A-Z]{1,8}$/.test(prefix)) {
    throw new HttpError(400, ERR.VALIDATION, `${label}的开头字母须为 1~8 位字母`, [{ field: label }])
  }
  const fields = Array.isArray(config.fields) ? [...new Set(config.fields)] : []
  if (!fields.length || fields.length > 5) {
    throw new HttpError(400, ERR.VALIDATION, `${label}请选择 1~5 个字段`, [{ field: label }])
  }
  const allowed = CODE_RULE_FIELD_TOKENS_BY_TYPE[type] || CODE_RULE_FIELD_TOKENS
  if (fields.some((f) => !allowed.includes(f))) {
    throw new HttpError(400, ERR.VALIDATION, `${label}含当前单据不可选字段`, [{ field: label }])
  }
  const seqLength = Number(config.seqLength)
  if (!Number.isInteger(seqLength) || seqLength < 1 || seqLength > 10) {
    throw new HttpError(400, ERR.VALIDATION, `${label}的流水号位数须为 1~10`, [{ field: label }])
  }
  return { prefix, fields, seqLength }
}

// 兼容历史字符串规则；新配置以 JSON 存储，读取时统一转成生成器可用的规则串。
function parseCodeRule(raw, fallback, type) {
  try {
    if (raw && typeof raw === 'object') return codeRuleConfigToPattern(assertCodeRuleConfig(raw, '编码规则', type))
    if (typeof raw === 'string' && raw.trim().startsWith('{')) {
      return codeRuleConfigToPattern(assertCodeRuleConfig(JSON.parse(raw), '编码规则', type))
    }
    return codeRuleConfigToPattern(assertCodeRuleConfig(raw, '编码规则', type))
  } catch { return fallback }
}

export async function getCodeRule(type, projects = [], scope = null, req = null, fallback = DEFAULT_CODE_RULES[type]) {
  const key = CODE_RULE_KEYS[type]
  if (!key) throw new HttpError(400, ERR.VALIDATION, `未知编码类型：${type}`)
  return resolveValue(key, projects, fallback, (raw) => parseCodeRule(raw, fallback, type), scope, req)
}

export async function getCodeRuleConfig(type, projects = [], scope = null, req = null) {
  const fallback = DEFAULT_CODE_RULES[type]
  const pattern = await getCodeRule(type, projects, scope, req, fallback)
  return codeRulePatternToConfig(pattern) || DEFAULT_CODE_RULE_CONFIGS[type]
}

export async function getCodeRuleConfigs(projects = [], scope = null, req = null) {
  const [project, personnel, issue] = await Promise.all([
    getCodeRuleConfig('project', projects, scope, req),
    getCodeRuleConfig('personnel', projects, scope, req),
    getCodeRuleConfig('issue', projects, scope, req),
  ])
  return { project, personnel, issue }
}

export async function setCodeRules(payload = {}, { projects, req } = {}) {
  const labels = { project: '项目编码规则', personnel: '人员编码规则', issue: '问题跟踪编码规则' }
  const targetProjects = normalizeProjects(projects)
  const entries = Object.entries(CODE_RULE_KEYS).map(([type, key]) => {
    const config = assertCodeRuleConfig(payload[type], labels[type], type)
    if (!targetProjects.length) {
      const locked = CODE_RULE_GLOBAL_LOCKED_TOKENS[type] || []
      const missing = locked.filter((token) => !config.fields.includes(token))
      if (missing.length) {
        throw new HttpError(400, ERR.VALIDATION,
          `${labels[type]}全局默认必须包含项目字段，不能移除`, [{ field: labels[type] }])
      }
      config.fields = [...config.fields, ...locked.filter((token) => !config.fields.includes(token))]
    }
    return [key, JSON.stringify(config)]
  })
  await Promise.all(entries.map(([key, value]) => upsertSetting(req, key, value, targetProjects, null)))
  return getCodeRuleConfigs(targetProjects, null, req)
}

export async function getRegistrationTexts() {
  const [project_registration, user_registration] = await Promise.all([
    resolveValue(PROJECT_REGISTRATION_TEXT_KEY, [], DEFAULT_PROJECT_REGISTRATION_TEXT, parseText, null, null),
    resolveValue(USER_REGISTRATION_TEXT_KEY, [], DEFAULT_USER_REGISTRATION_TEXT, parseText, null, null),
  ])
  return { project_registration, user_registration }
}

export async function setRegistrationTexts(payload = {}, req) {
  await Promise.all([
    upsertSetting(req, PROJECT_REGISTRATION_TEXT_KEY, payload.project_registration ?? '', [], null),
    upsertSetting(req, USER_REGISTRATION_TEXT_KEY, payload.user_registration ?? '', [], null),
  ])
  return getRegistrationTexts()
}

const parseIdleMinutes = (raw, fallback = DEFAULT_IDLE_MINUTES) => {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 && value <= 10080 ? value : fallback
}

// 自动下线时间按所选项目解析：具体项目 > ALL > 全局 > 默认值。
export async function getIdleTimeoutMinutes(projects = [], scope = null, req = null) {
  return resolveValue(IDLE_TIMEOUT_KEY, projects, DEFAULT_IDLE_MINUTES, parseIdleMinutes, scope, req)
}

export async function setIdleTimeoutMinutes(value, { projects, id, req } = {}) {
  const minutes = Number(value)
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
    throw new HttpError(400, ERR.VALIDATION, '自动下线时间须为 1~10080 分钟', [{ field: 'minutes' }])
  }
  await upsertSetting(req, IDLE_TIMEOUT_KEY, String(minutes), projects, id)
  return minutes
}

export async function getIssueExportLimit(projects, scope, req) {
  return resolveValue(ISSUE_EXPORT_LIMIT_KEY, projects, DEFAULT_ISSUE_EXPORT_LIMIT, parseLimit, scope, req)
}

export async function getPlanExportLimit(projects, scope, req) {
  return resolveValue(PLAN_EXPORT_LIMIT_KEY, projects, DEFAULT_PLAN_EXPORT_LIMIT, parseLimit, scope, req)
}

export async function getReportExportLimit(projects, scope, req) {
  return resolveValue(REPORT_EXPORT_LIMIT_KEY, projects, DEFAULT_REPORT_EXPORT_LIMIT, parseLimit, scope, req)
}

// Excel 导入配置对所有模块、所有项目统一生效，不提供项目维度覆盖。
export async function getExcelImportSettings() {
  const [max_mb, timeout_seconds] = await Promise.all([
    resolveValue(EXCEL_IMPORT_MAX_MB_KEY, [], DEFAULT_EXCEL_IMPORT_MAX_MB,
      parseExcelImportMaxMb, null, null),
    resolveValue(EXCEL_IMPORT_TIMEOUT_SECONDS_KEY, [], DEFAULT_EXCEL_IMPORT_TIMEOUT_SECONDS,
      parseExcelImportTimeoutSeconds, null, null),
  ])
  return { max_mb, timeout_seconds }
}

export async function setExcelImportSettings({ max_mb, timeout_seconds } = {}, { req } = {}) {
  await Promise.all([
    upsertSetting(req, EXCEL_IMPORT_MAX_MB_KEY, max_mb, [], null),
    upsertSetting(req, EXCEL_IMPORT_TIMEOUT_SECONDS_KEY, timeout_seconds, [], null),
  ])
  return getExcelImportSettings()
}

export async function getDefaultUserPassword(projects, scope, req) {
  return resolveValue(DEFAULT_USER_PASSWORD_KEY, projects, DEFAULT_USER_PASSWORD, parsePassword, scope, req)
}

// 设置页展示用：value 仍按既有优先级解析，configured 只看是否真的存在配置行（不把回落默认值当成已配置）。
export async function getDefaultUserPasswordMeta(projects, scope, req) {
  const codes = normalizeCodes(projects)
  assertProjectAccess(scope, codes)
  const canReadGlobal = !req || isAdminActor(req)
  const row = pickRow(await rowsOf(DEFAULT_USER_PASSWORD_KEY), codes, scope, canReadGlobal)
  const raw = row?.value ?? (canReadGlobal ? await appMetaValue(DEFAULT_USER_PASSWORD_KEY) : undefined)
  return { value: parsePassword(raw, DEFAULT_USER_PASSWORD), configured: !!row }
}

export async function getTodoDueDays(projects, scope, req) {
  return resolveValue(TODO_DUE_DAYS_KEY, projects, DEFAULT_TODO_DUE_DAYS, parseTodoDays, scope, req)
}

export async function getTodoStatuses(projects, scope, req) {
  return resolveValue(TODO_STATUSES_KEY, projects, DEFAULT_TODO_STATUSES, parseTodoStatuses, scope, req)
}

// 聚合待办跨越多个项目：一次解析出各项目的规则（具体项目 > ALL > 全局 > 默认值）。
export async function getTodoRulesMap(codes = []) {
  const [dayRows, statusRows] = await Promise.all([rowsOf(TODO_DUE_DAYS_KEY), rowsOf(TODO_STATUSES_KEY)])
  const resolve = (rows, code, parse, fallback) => parse(pickRow(rows, code ? [code] : [], null, true)?.value, fallback)
  const days = { '*': resolve(dayRows, '', parseTodoDays, DEFAULT_TODO_DUE_DAYS) }
  const statuses = { '*': resolve(statusRows, '', parseTodoStatuses, DEFAULT_TODO_STATUSES) }
  for (const code of [...new Set(codes.filter(Boolean))]) {
    days[code] = resolve(dayRows, code, parseTodoDays, days['*'])
    statuses[code] = resolve(statusRows, code, parseTodoStatuses, statuses['*'])
  }
  return { days, statuses }
}

export const listSettingItems = async () =>
  (await pool.query(`SELECT ${SETTING_COLS} FROM system_settings ORDER BY setting_key, id`)).rows

async function upsertSetting(req, key, value, projects, id) {
  const normalized = await validateProjects(normalizeProjects(projects))
  assertSettingProjectsEditable(req, normalized)
  const text = String(value)
  if (id) {
    const { rows: found } = await pool.query(
      `SELECT ${SETTING_COLS} FROM system_settings WHERE id=$1`, [id])
    const existing = found[0]
    if (!existing) throw new HttpError(404, ERR.NOT_FOUND, '系统设置不存在')
    if (existing.key !== key && !existing.key.startsWith(`${key}:`)) {
      throw new HttpError(409, ERR.CONFLICT, '设置项类型不匹配', [{ field: 'id' }])
    }
    assertSettingProjectsEditable(req, normalizeProjects(existing.projects))
    const { rows } = await pool.query(
      `UPDATE system_settings SET value=$2, projects=$3::text[], updated_at=now()
       WHERE id=$1 RETURNING ${SETTING_COLS}`,
      [id, text, normalized])
    return rows[0]
  }
  const rows = await rowsOf(key)
  const same = rows.find((r) => [...(r.projects || [])].sort().join('|') === normalized.join('|'))
  if (same) {
    const { rows: updated } = await pool.query(
      `UPDATE system_settings SET value=$2, updated_at=now() WHERE id=$1 RETURNING ${SETTING_COLS}`,
      [same.id, text])
    return updated[0]
  }
  const settingKey = normalized.length ? `${key}:${crypto.randomUUID()}` : `${key}:default`
  const { rows: inserted } = await pool.query(
    `INSERT INTO system_settings(setting_key, projects, value) VALUES ($1,$2::text[],$3)
     RETURNING ${SETTING_COLS}`,
    [settingKey, normalized, text])
  return inserted[0]
}

export const setIssueExportLimit = (value, { projects, id, req } = {}) =>
  upsertSetting(req, ISSUE_EXPORT_LIMIT_KEY, value, projects, id)

export const setPlanExportLimit = (value, { projects, id, req } = {}) =>
  upsertSetting(req, PLAN_EXPORT_LIMIT_KEY, value, projects, id)

export const setReportExportLimit = (value, { projects, id, req } = {}) =>
  upsertSetting(req, REPORT_EXPORT_LIMIT_KEY, value, projects, id)

export const setDefaultUserPassword = (value, { projects, id, req } = {}) =>
  upsertSetting(req, DEFAULT_USER_PASSWORD_KEY, value, projects, id)

export const setTodoDueDays = (value, { projects, id, req } = {}) =>
  upsertSetting(req, TODO_DUE_DAYS_KEY, value, projects, id)

export const setTodoStatuses = (value, { projects, id, req } = {}) =>
  upsertSetting(req, TODO_STATUSES_KEY, JSON.stringify(value), projects, id)
