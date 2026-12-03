import { body, query } from 'express-validator'
import { CODE_RULE_FIELD_OPTIONS, CODE_RULE_FIELD_TOKENS_BY_TYPE } from '../constants/codeRules.js'

const settingProjectsRules = [
  body('projects').optional().isArray().withMessage('所属项目须为数组'),
  body('projects.*').optional().isString().trim().notEmpty().withMessage('所属项目编码非法'),
  body('id').optional().isInt({ min: 1 }),
]

// 系统设置：问题导出上限。0=不限制，正整数=最多导出行数。
export const issueExportLimitRules = [
  body('value')
    .isInt({ min: 0, max: 100000 })
    .withMessage('导出上限须为 0~100000 的整数（0=不限制）')
    .toInt(),
  ...settingProjectsRules,
]

// 系统设置：无操作自动下线时间（分钟）
export const idleTimeoutRules = [
  body('value')
    .isInt({ min: 1, max: 10080 })
    .withMessage('自动下线时间须为 1~10080 分钟')
    .toInt(),
  ...settingProjectsRules,
]

// 系统设置：所有模块 Excel 导入文件大小（MB）与请求超时（秒）
export const excelImportSettingsRules = [
  body('max_mb').isInt({ min: 1, max: 200 })
    .withMessage('导入文件大小上限须为 1~200 MB').toInt(),
  body('timeout_seconds').isInt({ min: 1, max: 600 })
    .withMessage('导入超时须为 1~600 秒').toInt(),
]

// 系统设置：人员下推用户的初始密码
export const defaultUserPasswordRules = [
  body('value')
    .isString().trim().isLength({ min: 6, max: 64 })
    .withMessage('默认密码须为 6~64 位字符串'),
  ...settingProjectsRules,
]
export const defaultPasswordQueryRules = [
  query('reveal').optional().isIn(['1']).withMessage('reveal 参数非法'),
]

// 系统设置：项目/人员/问题跟踪编码规则（开头字母 + 当前单据必填字段 + 流水号位数）
const codeRuleObject = (field, label) => [
  body(field).isObject().withMessage(`${label}须为对象`),
  body(`${field}.prefix`).isString().trim().matches(/^[A-Za-z]{1,8}$/)
    .withMessage(`${label}的开头字母须为 1~8 位字母`),
  body(`${field}.fields`).isArray({ min: 1, max: 5 }).withMessage(`${label}请选择 1~5 个字段`),
  body(`${field}.fields.*`).isString().isIn(CODE_RULE_FIELD_TOKENS_BY_TYPE[field])
    .withMessage(`${label}含当前单据不可选字段`),
  body(`${field}.seqLength`).isInt({ min: 1, max: 10 }).withMessage(`${label}的流水号位数须为 1~10`).toInt(),
]
export const codeRulesRules = [
  ...codeRuleObject('project', '项目编码规则'),
  ...codeRuleObject('personnel', '人员编码规则'),
  ...codeRuleObject('issue', '问题跟踪编码规则'),
  ...settingProjectsRules,
]
export const codeRuleFieldsRules = [
  query('type').optional().isIn(Object.keys(CODE_RULE_FIELD_OPTIONS))
    .withMessage('编码类型非法'),
]

// 系统设置：待办完成时间窗口（不晚于今天 + N 天，N=0 表示仅今天及逾期）
export const todoDueDaysRules = [
  body('value')
    .isInt({ min: 0, max: 365 })
    .withMessage('完成时间窗口须为 0~365 的整数')
    .toInt(),
  ...settingProjectsRules,
]

// 系统设置：进入待办清单的状态白名单
export const todoStatusesRules = [
  body('value').isArray({ min: 1, max: 32 }).withMessage('状态须为非空数组'),
  body('value.*').isString().trim().notEmpty().isLength({ max: 32 }).withMessage('状态值非法'),
  ...settingProjectsRules,
]
