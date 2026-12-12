// 档案模块校验规则（与 docs/API契约.md 第 8 节对齐）
import { body, param, query } from 'express-validator'
import { ALERT_RULE_KEYS } from '../constants/alertRules.js'

// 字典 key 白名单（数据模型 dict_items）
export const DICT_KEYS = ['stage', 'type', 'module', 'priority', 'impact', 'status', 'pending_test', 'customer_test']

const presetRule = body('preset').optional().isBoolean().withMessage('系统预置必须为布尔')
const noAssignRule = body('no_assign').optional().isBoolean().withMessage('禁止分配必须为布尔')
const menuRule = body('is_menu').optional().isBoolean().withMessage('菜单权限标识必须为布尔')

const usernameRules = (optional) => {
  const r = body('username').isString().trim().notEmpty().withMessage('用户名必填').isLength({ max: 64 })
  return optional ? r.optional() : r
}
const projectsRule = () => body('projects').isArray().withMessage('projects 必须为数组')
  .custom((v) => v.length === 0 || v.includes('ALL') || v.every((x) => typeof x === 'string'))
  .withMessage('projects 格式非法')

export const userRules = (partial = false) => [
  usernameRules(partial),
  body('password').if((v, { req }) => !partial || v !== undefined).isString().isLength({ min: 6 }).withMessage('密码至少 6 位'),
  body('company_name').optional({ nullable: true }).isString().trim().isLength({ max: 128 }).withMessage('所属公司最多 128 字符'),
  body('person').optional({ nullable: true }).isString(),
  body('personnel_code').optional({ nullable: true }).isString().trim().isLength({ max: 32 }).withMessage('人员编码最多 32 字符'),
  body('role_code').isString().notEmpty().withMessage('角色必填'),
  body('status').optional().isIn(['启用', '停用']),
  // 系统管理员角色允许不填；其余角色由 service 按目标角色强制必填。
  projectsRule().optional(),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
  presetRule,
]

export const roleRules = (partial = false) => [
  body('code').if(() => !partial).isString().trim().isLength({ max: 16 }).withMessage('角色编码必填'),
  body('name').if(() => !partial).isString().trim().notEmpty().withMessage('角色名必填'),
  body('name').optional().isString(),
  body('desc').optional({ nullable: true }).isString(),
  body('external').optional().isBoolean(),
  body('color').optional({ nullable: true }).isString(),
  projectsRule().optional(),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
  presetRule,
]

export const permRules = (partial = false) => [
  body('code').if(() => !partial).isString().trim().isLength({ max: 32 }).withMessage('权限编码必填'),
  body('name').if(() => !partial).isString().trim().notEmpty().withMessage('权限名必填'),
  body('module').optional({ nullable: true }).isString(),
  body('name').optional().isString(),
  body('desc').optional({ nullable: true }).isString(),
  body('allow').optional({ nullable: true }).isArray(),
  noAssignRule, menuRule,
]

const enabledRule = body('enabled').optional().isBoolean().withMessage('enabled 必须为布尔')

const codeName = (codeMax = 32) => [
  body('code').isString().trim().isLength({ max: codeMax }).withMessage('编码必填'),
  body('name').optional({ nullable: true }).isString(),
  body('note').optional({ nullable: true }).isString(),
  body('color').optional({ nullable: true }).isString(),
  enabledRule, presetRule,
]

export const projectRules = [
  body('code').optional({ nullable: true }).isString().trim().isLength({ max: 32 }).withMessage('项目编码最多 32 字符'),
  body('name').optional({ nullable: true }).isString().isLength({ max: 128 }).withMessage('项目名称最多 128 字符'),
  body('note').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('备注最多 255 字符'),
  body('color').optional({ nullable: true }).isString(),
  enabledRule, presetRule,
  body('company_name').optional({ nullable: true }).isString().isLength({ max: 128 }).withMessage('公司名称最多 128 字符'),
  body('manager_code').optional({ nullable: true }).isString().trim().isLength({ max: 16 }).withMessage('人员编码最多 16 位'),
  body('manager_name').optional({ nullable: true }).isString().bail().isLength({ max: 64 }).withMessage('项目经理最多 64 位'),
  body('manager_phone').optional({ nullable: true }).isString().bail().isLength({ max: 32 }).withMessage('手机号最多 32 字符'),
  body('manager_email').optional({ nullable: true }).isString().bail()
    .if((v) => String(v ?? '').trim() !== '').isEmail().withMessage('邮箱格式非法').bail()
    .isLength({ max: 128 }).withMessage('邮箱最多 128 字符'),
  body('contract_man_days').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('合同人天须为非负数字').bail()
    .custom((value) => /^\d+(?:\.\d{1,2})?$/.test(String(value)))
    .withMessage('合同人天最多保留 2 位小数').bail()
    .custom((value) => Number(value) <= 9999999999.99)
    .withMessage('合同人天超出范围'),
]
export const productRules = [...codeName(32), projectsRule().optional()]

// 登录页项目申请（公开提交）与管理员审核
export const projectApplicationRules = [
  body('name').isString().trim().notEmpty().isLength({ max: 128 }).withMessage('项目名称必填'),
  body('company_name').isString().withMessage('公司名称必填').bail().trim()
    .notEmpty().withMessage('公司名称必填').bail()
    .isLength({ max: 128 }).withMessage('公司名称最多 128 字符'),
  body('applicant').optional({ nullable: true }).isString().isLength({ max: 64 }).withMessage('申请人最多 64 字符'),
  body('applied_at').optional({ nullable: true }).isISO8601().withMessage('申请时间格式非法'),
  body('update_existing').optional().isBoolean().withMessage('更新既有人员标识必须为布尔'),
  body('manager_name').isString().withMessage('项目经理必填').bail().trim()
    .notEmpty().withMessage('项目经理必填').bail()
    .isLength({ max: 64 }).withMessage('项目经理最多 64 位'),
  body('manager_phone').isString().withMessage('手机号必填').bail().trim()
    .notEmpty().withMessage('手机号必填').bail()
    .isLength({ max: 32 }).withMessage('手机号最多 32 字符'),
  body('manager_email').isString().withMessage('邮箱必填').bail().trim()
    .notEmpty().withMessage('邮箱必填').bail()
    .isEmail().withMessage('邮箱格式非法').bail()
    .isLength({ max: 128 }).withMessage('邮箱最多 128 字符'),
  body('password').isString().withMessage('登录密码必填').bail()
    .isLength({ min: 6, max: 64 }).withMessage('登录密码须为 6-64 位'),
]
export const projectApplicationReviewRules = [
  body('approve').isBoolean().withMessage('审核结果必须为布尔'),
  body('note').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('审核意见最多 255 字符'),
]

export const personnelRules = (partial = false) => [
  body('code').optional({ nullable: true }).isString().trim().isLength({ max: 16 }).withMessage('人员编码最多 16 位'),
  body('name').if(() => !partial).isString().trim().notEmpty().withMessage('姓名必填'),
  body('name').optional().isString(),
  body('role').optional({ nullable: true }).isString(),
  body('group').optional({ nullable: true }).isString(),
  body('company_name').if(() => !partial).isString().trim().notEmpty().withMessage('所属公司必填'),
  body('company_name').optional({ nullable: true }).isString().trim().isLength({ max: 128 }).withMessage('所属公司最多 128 字符'),
  body('color').optional({ nullable: true }).isString(),
  body('phone').if(() => !partial).isString().trim().notEmpty().withMessage('手机必填'),
  body('phone').optional({ nullable: true }).isString().trim().notEmpty().isLength({ max: 32 }).withMessage('手机最多 32 字符'),
  body('email').if(() => !partial).isString().trim().notEmpty().isEmail().withMessage('邮箱必填且格式非法'),
  body('email').optional({ nullable: true }).isString().trim().notEmpty().isEmail().isLength({ max: 128 }).withMessage('邮箱格式非法或最多 128 字符'),
  body('day_rate').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('个人天单价须为非负金额'),
  body('projects').optional().isArray().withMessage('所属项目须为数组'),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
  enabledRule, presetRule,
]

export const batchPersonnelProjectsRules = [
  body('codes').isArray({ min: 1 }).withMessage('请至少选择一名人员'),
  body('codes.*').isString().trim().notEmpty().withMessage('人员编码非法'),
  body('projects').isArray({ min: 1 }).withMessage('请至少选择一个项目'),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
]

export const dictItemRules = (partial = false) => [
  body('dict_key').if(() => !partial).isIn(DICT_KEYS).withMessage('dict_key 非法'),
  body('dict_key').optional().isIn(DICT_KEYS).withMessage('dict_key 非法'),
  body('value').if(() => !partial).isString().trim().notEmpty().withMessage('value 必填'),
  body('value').optional().isString().notEmpty().withMessage('value 必填'),
  body('label').optional({ nullable: true }).isString(),
  body('color').optional({ nullable: true }).isString(),
  body('note').optional({ nullable: true }).isString(),
  body('product_code').optional({ nullable: true }).isString(),
  body('project_code').optional({ nullable: true }).isString(),
  body('sort').optional().isInt(),
  enabledRule, presetRule,
]

export const customFieldRules = (partial = false) => [
  body('label').if(() => !partial).isString().trim().notEmpty().withMessage('列名必填'),
  body('label').optional().isString().notEmpty(),
  body('type').if(() => !partial).isIn(['text', 'textarea', 'number', 'date']).withMessage('类型非法'),
  body('type').optional().isIn(['text', 'textarea', 'number', 'date']),
  body('module').if(() => !partial).isIn(['issue', 'plan']).withMessage('所属类型非法'),
  body('module').optional().isIn(['issue', 'plan']).withMessage('所属类型非法'),
  projectsRule().optional(), enabledRule, presetRule,
]

export const noticeTypeRules = (partial = false) => [
  body('name').if(() => !partial).isString().trim().notEmpty().withMessage('类型名必填'),
  body('name').optional().isString().notEmpty(),
  projectsRule().optional(), enabledRule, presetRule,
]

export const todoPrioRules = (partial = false) => [
  body('code').if(() => !partial).isString().trim().isIn(['C', 'H', 'M', 'L']).withMessage('优先级编码非法'),
  body('label').optional({ nullable: true }).isString(),
  projectsRule().optional(), enabledRule, presetRule,
]

const alertKeyRule = (partial = false) => {
  const rule = body('key').isString().trim().isIn(ALERT_RULE_KEYS).withMessage('预警规则类型非法')
  return partial ? rule.optional() : rule
}

export const alertRuleCreateRules = [
  alertKeyRule(),
  body('label').optional({ nullable: true }).isString().isLength({ max: 128 }).withMessage('说明最多 128 字符'),
  body('enabled').isBoolean().withMessage('enabled 必须为布尔'),
  body('days').optional({ nullable: true }).isInt({ min: 1, max: 365 }).withMessage('阈值须为 1~365 天'),
  projectsRule(),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
]

export const alertRulePutRules = [
  body('id').isInt({ min: 1 }).withMessage('规则 id 必填').toInt(),
  alertKeyRule(true),
  body('label').optional({ nullable: true }).isString().isLength({ max: 128 }).withMessage('说明最多 128 字符'),
  body('enabled').isBoolean().withMessage('enabled 必须为布尔'),
  body('days').optional({ nullable: true }).isInt({ min: 1, max: 365 }).withMessage('阈值须为 1~365 天'),
  projectsRule().optional(),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
]

export const rolePermPutRules = [
  body('role_code').isString().notEmpty(),
  body('perm_codes').isArray().withMessage('perm_codes 必须为数组'),
  body('project').optional().isString().notEmpty().withMessage('项目作用域非法'),
]
export const roleCodeQuery = [
  query('role_code').isString().notEmpty().withMessage('role_code 必填'),
  query('project').optional().isString().notEmpty().withMessage('项目作用域非法'),
]
export const roleButtonPermsPutRules = [
  body('role_code').isString().notEmpty().withMessage('role_code 必填'),
  body('perm_codes').isArray().withMessage('perm_codes 必须为数组'),
  body('perm_codes.*').isString().notEmpty().withMessage('权限编码非法'),
  body('project').optional().isString().notEmpty().withMessage('项目作用域非法'),
]
export const requiredFieldsPutRules = [
  body('fields').isArray().withMessage('fields 必须为数组'),
  body('fields.*.field_key').isString().notEmpty().withMessage('field_key 必填'),
  body('fields.*.projects').optional().isArray().withMessage('projects 必须为数组'),
  body('fields.*.projects.*').optional().isString(),
]

export const roleActionQueryRules = [
  query('role_codes').optional().isString().withMessage('角色过滤格式非法'),
  query('project_codes').optional().isString().withMessage('项目过滤格式非法'),
]

export const roleActionPutRules = [
  body('role_codes').isArray({ min: 1 }).withMessage('请至少选择一个角色'),
  body('role_codes.*').isString().trim().notEmpty(),
  body('project_codes').isArray({ min: 1 }).withMessage('请至少选择一个项目'),
  body('project_codes.*').isString().trim().notEmpty(),
  body('button_codes').optional().isArray().withMessage('按钮权限必须为数组'),
  body('button_codes.*').isString().trim().notEmpty(),
  body('field_rules').optional().isArray().withMessage('字段权限必须为数组'),
  body('field_rules.*.module').isString().trim().notEmpty().withMessage('字段模块必填'),
  body('field_rules.*.field_key').isString().trim().notEmpty().withMessage('字段编码必填'),
  body('field_rules.*.mode').isIn(['edit', 'readonly']).withMessage('字段权限模式非法'),
]

export const idParam = (name = 'id') => param(name).isString().trim().notEmpty()
