// 问题字段单一元数据源：字段中文名、可写字段、列表列与表单字段由这里统一维护。
export const ISSUE_FIELD_LABELS = Object.freeze({
  code: '编码', project: '项目', stage: '阶段', type: '类型', module: '模块', desc: '需求描述',
  priority: '优先级', impact: '影响程度', reporter: '提出人', reported_at: '提出日期',
  owner: '负责人', plan_start: '预计开始', plan_end: '预计完成',
  developer: '开发人员', solution: '开发方案', track: '跟踪记录',
  pending_test: '待测试', status: '状态', resolved_at: '实际完成',
  customer_test: '客户测试', customer_test_done: '客户测试完成',
  image_url: '图片', meeting_board: '会议看板', custom_fields: '自定义字段',
})

// 可写字段白名单（FIELDS ∪ custom_fields/track/image_url）
export const ISSUE_FIELDS = Object.freeze([
  'project', 'stage', 'type', 'module', 'desc', 'priority', 'impact',
  'reporter', 'reported_at', 'owner', 'plan_start', 'plan_end',
  'developer', 'solution', 'track', 'pending_test', 'status',
  'resolved_at', 'customer_test', 'customer_test_done', 'image_url', 'meeting_board', 'custom_fields',
])

// 人员关联字段：姓名列仅展示，编码列为实际关联键。
export const ISSUE_PERSON_CODE_FIELDS = Object.freeze(['reporter_code', 'owner_code', 'developer_code'])
export const ISSUE_PERSON_FIELD_MAP = Object.freeze({
  reporter: 'reporter_code', owner: 'owner_code', developer: 'developer_code',
})
export const ISSUE_WRITABLE_FIELDS = Object.freeze([...ISSUE_FIELDS, ...ISSUE_PERSON_CODE_FIELDS])

export const ISSUE_COLS = Object.freeze([
  { key: 'seq', label: '序号', noFilter: true, virtual: true },
  { key: 'code', label: '编码' },
  { key: 'ops', label: '操作', noFilter: true, virtual: true },
  { key: 'logs', label: '修改日志', noFilter: true, virtual: true },
  { key: 'project', label: '项目' }, { key: 'stage', label: '阶段' }, { key: 'type', label: '类型' },
  { key: 'module', label: '模块' }, { key: 'desc', label: '需求描述' }, { key: 'priority', label: '优先级' },
  { key: 'impact', label: '影响程度' }, { key: 'reporter', label: '提出人' }, { key: 'reported_at', label: '提出日期', type: 'date' },
  { key: 'owner', label: '负责人' }, { key: 'plan_start', label: '预计开始', type: 'date' }, { key: 'plan_end', label: '预计完成', type: 'date' },
  { key: 'developer', label: '开发人员' }, { key: 'solution', label: '开发方案' }, { key: 'pending_test', label: '待测试' },
  { key: 'status', label: '状态' }, { key: 'resolved_at', label: '实际完成', type: 'date' },
  { key: 'customer_test', label: '客户测试' }, { key: 'customer_test_done', label: '客户测试完成', type: 'date' },
  { key: 'image_url', label: '图片' }, { key: 'meeting_board', label: '会议看板', type: 'boolean' },
])

export const ISSUE_FORM_FIELDS = Object.freeze([
  { key: 'project', label: '项目', required: true }, { key: 'stage', label: '阶段' }, { key: 'type', label: '类型' },
  { key: 'module', label: '模块' }, { key: 'desc', label: '需求描述' }, { key: 'priority', label: '优先级', required: true },
  { key: 'impact', label: '影响程度' }, { key: 'reporter', label: '提出人' }, { key: 'reported_at', label: '提出日期', type: 'date' },
  { key: 'owner', label: '负责人' }, { key: 'plan_start', label: '预计开始', type: 'date' }, { key: 'plan_end', label: '预计完成', type: 'date' },
  { key: 'developer', label: '开发人员' }, { key: 'solution', label: '开发方案' }, { key: 'track', label: '跟踪记录' },
  { key: 'pending_test', label: '待测试' }, { key: 'status', label: '状态', required: true },
  { key: 'resolved_at', label: '实际完成', type: 'date' }, { key: 'customer_test', label: '客户测试' },
  { key: 'customer_test_done', label: '客户测试完成', type: 'date' },
  { key: 'meeting_board', label: '会议看板', type: 'boolean' },
])
