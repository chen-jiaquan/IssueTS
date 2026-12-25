// 统计/首页校验
import { query, body, param } from 'express-validator'
import { PIVOT_DIMS } from '../constants/statDims.js'

export const pivotRules = [
  query('dim').optional().isIn(PIVOT_DIMS).withMessage('维度非法'),
  query('personField').optional().isIn(['owner', 'developer', 'reporter']),
  query('timeField').optional().isIn(['planEnd', 'resolvedAt', 'reportedAt']),
  query('granularity').optional().isIn(['day', 'week', 'month']),
  query('project').optional().isString(),
  query('stage').optional().isString(),
  query('status').optional().isString(),
  query('dateFrom').optional({ checkFalsy: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('开始日期格式非法'),
  query('dateTo').optional({ checkFalsy: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('结束日期格式非法'),
  query('rowFilter').optional().isString(),
  query('pageSize').optional().isInt({ min: 1, max: 200 }).toInt(),
]

export const loadMatrixRules = [
  query('from').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('开始日期格式非法'),
  query('to').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('结束日期格式非法'),
  query('granularity').optional().isIn(['day', 'week', 'month', 'quarter']).withMessage('显示粒度非法'),
  query('dimension').optional().isIn(['owner', 'owner_assistant']).withMessage('统计维度非法'),
  query('project').optional().isString(),
]

export const exportPivotBody = [
  body('filters').optional().isObject().withMessage('filters 非法'),
  body('charts').optional().isArray({ max: 5 }).withMessage('charts 非法'),
  body('charts.*').optional().isString().isLength({ max: 2 * 1024 * 1024 }).withMessage('图表数据非法'),
]

// 首页统计过滤：仅项目
export const homeFilterRules = [
  query('project').optional().isString(),
]

export const noticeBody = [
  body('title').isString().trim().notEmpty().withMessage('标题必填'),
  body('projects').optional().isArray(),
  body('projects.*').isString().trim().notEmpty(),
  body('type').optional({ nullable: true }).isString().trim().notEmpty(),
  body('content').optional({ nullable: true }).isString(),
  body('date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  body('pinned').optional().isBoolean().toBoolean(),
  body('recipients').optional().isArray(),
  body('recipients.*').optional().isString().trim().notEmpty(),
  body('recipient_codes').optional().isArray().withMessage('recipient_codes 须为数组'),
  body('recipient_codes.*').optional().isString().trim().isLength({ max: 32 }),
  body('recipientCodes').optional().isArray(),
  body('recipientCodes.*').optional().isString().trim().isLength({ max: 32 }),
  body('groups').optional().isArray(),
  body('groups.*').optional().isString().trim().notEmpty(),
]

export const todoBody = [
  body('text').isString().trim().notEmpty().withMessage('待办内容必填'),
  body('projects').optional().isArray(),
  body('projects.*').optional().isString().trim().notEmpty(),
  body('owner').optional({ nullable: true }).isString(),
  body('owner_code').optional({ nullable: true }).isString().trim().isLength({ max: 32 }).withMessage('负责人编码最多 32 字符'),
  body('start_date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  body('due').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  body('prio').optional().isIn(['C', 'H', 'M', 'L']),
  body('type').optional().isIn(['问题', '计划', '手工']),
  body('done').optional().isBoolean().toBoolean(),
  body('meeting_board').optional().isBoolean().toBoolean(),
]

export const todoListQuery = [
  query('meeting_board').optional().isIn(['true', 'false', '1', '0']),
]

export const TODO_TYPES = ['问题', '计划', '手工']

export const aggregateTodoQuery = [
  query('owner').optional().isString().trim().notEmpty(),
  query('owner_code').optional().isString().trim().isLength({ max: 32 }),
  // 待办类型支持多选：逗号分隔或重复 query 参数（type=问题,计划 / type=问题&type=计划）。
  query('type').optional().custom((value) => {
    const raw = Array.isArray(value) ? value : String(value ?? '').split(',')
    const list = raw.map((item) => String(item ?? '').trim()).filter(Boolean)
    if (!list.length) return true
    return list.every((item) => TODO_TYPES.includes(item))
  }).withMessage('待办类型非法'),
  query('project').optional().isString().trim().notEmpty(),
  query('code').optional().isString().trim().isLength({ max: 64 }),
]

export const idParam = param('id').isString().trim().notEmpty()
