// 预警规则常规选项：前端下拉追加与后端键校验共用同一份定义。
// 通过 key 前缀区分单据类型，避免为 alert_rules 增加迁移字段。
const ISSUE_RULE_OPTIONS = [
  { key: 'overdue', label: '计划完成时间已过期', field: 'plan_end', days: false, defaultDays: null,
    desc: '预计完成日期已过且问题未关闭' },
  { key: 'highPause', label: '高优先级长期未推进', field: 'priority/status', days: false, defaultDays: null,
    desc: 'C/H 优先级且状态为未开始或暂停' },
  { key: 'custTest', label: '客户测试超时', field: 'customer_test', days: true, defaultDays: 7,
    desc: '已解决但客户测试超过容忍天数未完成' },
  { key: 'unresolvedHigh', label: '高优先级未解决', field: 'reported_at', days: true, defaultDays: 14,
    desc: 'C/H 优先级超过阈值天数仍未解决' },
  { key: 'noOwner', label: '无负责人问题', field: 'owner', days: true, defaultDays: 7,
    desc: '超过阈值天数仍未指定负责人' },
].map((o) => ({ ...o, module: 'issue' }))

const PLAN_RULE_OPTIONS = [
  { key: 'planOverdue', label: '计划完成时间已过期', field: 'end_date', days: false, defaultDays: null,
    desc: '计划完成日期已过且实际完成为空' },
  { key: 'planNoOwner', label: '无负责人计划', field: 'owner', days: true, defaultDays: 7,
    desc: '计划开始日期已过且超过阈值天数仍未指定负责人' },
  { key: 'planNotStarted', label: '已到开始时间未开始', field: 'start_date/actual_start_date', days: false, defaultDays: null,
    desc: '计划开始日期已过但仍未填写实际开始时间' },
  { key: 'planStalled', label: '计划长期未推进', field: 'actual_start_date/completion_rate', days: true, defaultDays: 7,
    desc: '实际开始后超过阈值天数完成率仍低于 50%' },
].map((o) => ({ ...o, module: 'plan' }))

export const ALERT_RULE_MODULES = { issue: '问题跟踪', plan: '项目计划' }
export const ALERT_RULE_OPTIONS = [...ISSUE_RULE_OPTIONS, ...PLAN_RULE_OPTIONS]
export const ALERT_RULE_OPTIONS_BY_MODULE = { issue: ISSUE_RULE_OPTIONS, plan: PLAN_RULE_OPTIONS }
export const ALERT_RULE_MODULE_BY_KEY = Object.fromEntries(
  ALERT_RULE_OPTIONS.map((o) => [o.key, o.module]))
export const ALERT_RULE_KEYS = ALERT_RULE_OPTIONS.map((o) => o.key)
export const ALERT_RULE_PRESET_KEYS = ['overdue', 'highPause', 'custTest']
