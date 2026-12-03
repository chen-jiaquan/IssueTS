// 按钮权限页中可配置的字段清单；与 web/src/views/SecurityView.vue 的 FIELD_PERM_DEFS 保持一致。
export const PLAN_FIELD_KEYS = [
  'title', 'project', 'owner', 'assistant1', 'assistant2',
  'start_date', 'end_date', 'actual_start_date', 'actual_end_date',
  'day_rate', 'adjusted_hours', 'meeting_board', 'note',
]

export const ISSUE_FIELD_KEYS = [
  'stage', 'type', 'module', 'desc', 'priority', 'impact',
  'reporter', 'reported_at', 'owner', 'plan_start', 'plan_end',
  'developer', 'solution', 'pending_test', 'resolved_at',
  'customer_test', 'customer_test_done', 'meeting_board',
]

export const ACTION_FIELD_DEFS = [
  ...PLAN_FIELD_KEYS.map((field_key) => ({ module: 'plan', field_key })),
  ...ISSUE_FIELD_KEYS.map((field_key) => ({ module: 'issue', field_key })),
]
