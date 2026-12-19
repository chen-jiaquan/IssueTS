// 权威常量：与 server/src/constants/issueFields.js、statDims.js 及 web/mobile-demo 对齐。
// 禁止前端自造字段/枚举；变更须以服务端为准并同步更新。

export const PRIORITY_CODES = ['C', 'H', 'M', 'L'] as const
export const STATUS_CODES = ['未开始', '进行中', '已解决', '暂停', '关闭'] as const

/** 问题可写字段白名单（含人员编码字段），来源：server/src/constants/issueFields.js */
export const ISSUE_WRITABLE_FIELDS = [
  'project', 'stage', 'type', 'module', 'desc', 'priority', 'impact',
  'reporter', 'reported_at', 'owner', 'plan_start', 'plan_end',
  'developer', 'solution', 'track', 'pending_test', 'status',
  'resolved_at', 'customer_test', 'customer_test_done', 'image_url', 'meeting_board', 'custom_fields',
  'reporter_code', 'owner_code', 'developer_code',
] as const

/** 统计维度/时间字段/粒度，来源：server/src/constants/statDims.js */
export const STAT_DIMS = [
  { key: 'owner', label: '负责人' },
  { key: 'project', label: '项目' },
  { key: 'status', label: '状态' },
  { key: 'module', label: '模块' },
  { key: 'priority', label: '优先级' },
  { key: 'type', label: '类型' },
] as const
export const STAT_TIME_FIELDS = [
  { key: 'planEnd', label: '预计完成' },
  { key: 'resolvedAt', label: '实际完成' },
  { key: 'reportedAt', label: '提出日期' },
] as const
export const STAT_GRANULARITIES = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
] as const
