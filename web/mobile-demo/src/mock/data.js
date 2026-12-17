// Demo 字段口径对齐后端权威源，供评审直接核对：
// - 用户：server/src/services/auth.js profileOf
// - 项目：server/src/services/archives.js PROJECT_COLS
// - 计划：server/src/schemas/projectPlans.js + docs/数据模型.md project_plans
// - 问题：server/src/constants/issueFields.js + server/src/schemas/issues.js
// - 统计：server/src/constants/statDims.js + server/src/services/stats.js
// - 负载矩阵：server/src/services/stats.js loadMatrix

// 与 server/src/db/seed.js、web/src/constants/issueMeta.js 保持一致
export const PRIORITY_CODES = Object.freeze(['C', 'H', 'M', 'L'])
export const PRIORITY_LABELS = Object.freeze({ C: '关键', H: '高', M: '中', L: '低' })
// 与 seed.js dict_items.status / PLAN_STATUS_ORDER 保持一致
export const STATUS_CODES = Object.freeze(['未开始', '进行中', '已解决', '暂停', '关闭'])

// 与 server/src/constants/statDims.js、schemas/stats.js 保持一致
export const STAT_DIMS = Object.freeze([
  { key: 'owner', label: '负责人' },
  { key: 'project', label: '项目' },
  { key: 'status', label: '状态' },
  { key: 'module', label: '模块' },
  { key: 'priority', label: '优先级' },
  { key: 'type', label: '类型' },
])
export const STAT_TIME_FIELDS = Object.freeze([
  { key: 'planEnd', label: '预计完成' },
  { key: 'resolvedAt', label: '实际完成' },
  { key: 'reportedAt', label: '提出日期' },
])
export const STAT_GRANULARITIES = Object.freeze([
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
])

export const currentUser = {
  id: 'U-DEMO',
  username: 'demo',
  person: '演示用户',
  personnel_code: 'P0001',
  role: '管理员',
  role_code: 'ADMIN',
  perms: ['PLAN_VIEW', 'PLAN_SAVE', 'ISSUE_VIEW', 'ISSUE_CREATE', 'ISSUE_EDIT', 'LOAD_MATRIX_VIEW', 'DASH_VIEW'],
  button_permissions: {},
  field_permissions: {},
  projects: ['ISSUE-DEMO', 'ERP-DEMO'],
  must_change_password: false,
}

export const projects = [
  {
    code: 'ISSUE-DEMO', name: '问题跟踪演示', company_name: '个人版',
    edition_code: 'PERSONAL', status: '已生效', enabled: true,
  },
  {
    code: 'ERP-DEMO', name: 'ERP 升级项目', company_name: '个人版',
    edition_code: 'PERSONAL', status: '已生效', enabled: true,
  },
]

export const plans = [
  {
    id: 'P0001', project: 'ISSUE-DEMO', parent_id: null, seq_no: '1',
    title: '需求梳理与范围确认', owner: '演示用户', owner_code: 'P0001',
    start_date: '2026-12-15', end_date: '2026-12-19',
    hours: 24, man_days: 3, completion_rate: 80, status: '进行中',
    note: '', sort: 1, meeting_board: false, custom_fields: {},
  },
  {
    id: 'P0002', project: 'ISSUE-DEMO', parent_id: 'P0001', seq_no: '1.1',
    title: '移动端页面原型评审', owner: '演示用户', owner_code: 'P0001',
    start_date: '2026-12-15', end_date: '2026-12-16',
    hours: 8, man_days: 1, completion_rate: 100, status: '已解决',
    note: '', sort: 1, meeting_board: false, custom_fields: {},
  },
  {
    id: 'P0003', project: 'ISSUE-DEMO', parent_id: 'P0001', seq_no: '1.2',
    title: '接口字段确认', owner: '李工', owner_code: 'P0002',
    start_date: '2026-12-17', end_date: '2026-12-19',
    hours: 16, man_days: 2, completion_rate: 50, status: '进行中',
    note: '', sort: 2, meeting_board: false, custom_fields: {},
  },
  {
    id: 'P0004', project: 'ISSUE-DEMO', parent_id: null, seq_no: '2',
    title: '安卓端开发与联调', owner: '王工', owner_code: 'P0003',
    start_date: '2026-12-22', end_date: '2027-01-09',
    hours: 80, man_days: 10, completion_rate: 20, status: '未开始',
    note: '', sort: 2, meeting_board: false, custom_fields: {},
  },
  {
    id: 'P0005', project: 'ISSUE-DEMO', parent_id: null, seq_no: '3',
    title: '微信小程序适配', owner: '演示用户', owner_code: 'P0001',
    start_date: '2026-12-25', end_date: '2027-01-06',
    hours: 48, man_days: 6, completion_rate: 10, status: '未开始',
    note: '', sort: 3, meeting_board: false, custom_fields: {},
  },
  {
    id: 'P0006', project: 'ERP-DEMO', parent_id: null, seq_no: '1',
    title: '蓝图设计', owner: '赵工', owner_code: 'P0004',
    start_date: '2026-12-16', end_date: '2026-12-30',
    hours: 60, man_days: 7.5, completion_rate: 35, status: '进行中',
    note: '', sort: 1, meeting_board: false, custom_fields: {},
  },
]

export const issues = [
  {
    seq: 1, code: 'ISS-issue-0001', project: 'ISSUE-DEMO',
    stage: '开发', type: '缺陷', module: '登录', desc: '登录后项目下拉未显示已生效项目',
    priority: 'H', impact: '高', status: '进行中',
    reporter: '演示用户', reporter_code: 'P0001', reported_at: '2026-12-12',
    owner: '李工', owner_code: 'P0002',
    plan_start: '2026-12-13', plan_end: '2026-12-16',
    developer: '李工', developer_code: 'P0002',
    solution: '', track: [], pending_test: '否',
    customer_test: '否', customer_test_done: null, resolved_at: null,
    image_url: 'mock://issue-0001-1.png,mock://issue-0001-2.png',
    meeting_board: false, custom_fields: {}, version: 1,
  },
  {
    seq: 2, code: 'ISS-issue-0002', project: 'ISSUE-DEMO',
    stage: '开发', type: '缺陷', module: '问题管理', desc: '问题详情页图片在小屏下被截断',
    priority: 'M', impact: '中', status: '未开始',
    reporter: '演示用户', reporter_code: 'P0001', reported_at: '2026-12-12',
    owner: '', owner_code: '',
    plan_start: '', plan_end: '2026-12-18',
    developer: '', developer_code: '',
    solution: '', track: [], pending_test: '否',
    customer_test: '否', customer_test_done: null, resolved_at: null,
    image_url: '', meeting_board: false, custom_fields: {}, version: 1,
  },
  {
    seq: 3, code: 'ISS-issue-0003', project: 'ISSUE-DEMO',
    stage: '测试', type: '需求', module: '负载矩阵', desc: '负载矩阵点击单元格需要下钻计划',
    priority: 'C', impact: '高', status: '已解决',
    reporter: '李工', reporter_code: 'P0002', reported_at: '2026-12-10',
    owner: '王工', owner_code: 'P0003',
    plan_start: '2026-12-10', plan_end: '2026-12-14',
    developer: '王工', developer_code: 'P0003',
    solution: '新增人员 + 周期计划查询条件', track: [], pending_test: '是',
    customer_test: '是', customer_test_done: '2026-12-14', resolved_at: '2026-12-14',
    image_url: 'mock://issue-0003-1.png',
    meeting_board: true, custom_fields: {}, version: 2,
  },
  {
    seq: 4, code: 'ISS-issue-0004', project: 'ERP-DEMO',
    stage: '开发', type: '缺陷', module: '报表', desc: '报表导出在小程序端打开失败',
    priority: 'L', impact: '低', status: '未开始',
    reporter: '赵工', reporter_code: 'P0004', reported_at: '2026-12-11',
    owner: '', owner_code: '',
    plan_start: '', plan_end: '2026-12-22',
    developer: '', developer_code: '',
    solution: '', track: [], pending_test: '否',
    customer_test: '否', customer_test_done: null, resolved_at: null,
    image_url: '', meeting_board: false, custom_fields: {}, version: 1,
  },
]

// 形状对齐 GET /api/stats/load-matrix 响应：
// { from, to, granularity, dimension, persons, personCodes, cols, matrix, rowTotals, colTotals, grandTotal, colCapacity, colCapacityDays }
const loadWeekCols = ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']
const loadSeed = [
  { person: '演示用户', code: 'P0001', rates: [80, 100, 60, 30] },
  { person: '李工', code: 'P0002', rates: [120, 80, 40, 0] },
  { person: '王工', code: 'P0003', rates: [60, 150, 110, 70] },
  { person: '赵工', code: 'P0004', rates: [40, 60, 80, 20] },
]
const WEEK_CAPACITY = 40
const buildLoadMatrix = () => {
  const matrix = {}
  const rowTotals = {}
  const colTotals = Object.fromEntries(loadWeekCols.map((c) => [c, 0]))
  for (const row of loadSeed) {
    matrix[row.person] = {}
    let sum = 0
    row.rates.forEach((rate, index) => {
      const col = loadWeekCols[index]
      const hours = Math.round((rate * WEEK_CAPACITY) / 100)
      matrix[row.person][col] = { hours, capacity: WEEK_CAPACITY, rate }
      sum += hours
      colTotals[col] += hours
    })
    rowTotals[row.person] = sum
  }
  return {
    from: '2026-12-14', to: '2027-01-10', granularity: 'week', dimension: 'owner',
    persons: loadSeed.map((r) => r.person),
    personCodes: Object.fromEntries(loadSeed.map((r) => [r.person, r.code])),
    cols: loadWeekCols,
    matrix,
    rowTotals,
    colTotals,
    grandTotal: Object.values(colTotals).reduce((a, b) => a + b, 0),
    colCapacity: Object.fromEntries(loadWeekCols.map((c) => [c, WEEK_CAPACITY])),
    colCapacityDays: Object.fromEntries(loadWeekCols.map((c) => [c, 5])),
  }
}
export const loadMatrix = buildLoadMatrix()

// 形状对齐 /api/home/summary 与 /api/stats/pivot
export const stats = {
  summary: {
    projectCount: 2,
    issueTotal: 128,
    byStatus: { '未开始': 30, '进行中': 36, '已解决': 45, '暂停': 9, '关闭': 8 },
    byPriority: { C: 12, H: 30, M: 56, L: 30 },
    overdueCount: 7,
  },
  pivot: {
    dim: 'owner', field: 'owner', code_field: 'owner_code', personField: 'owner',
    timeField: 'planEnd', granularity: 'week',
    rows: ['演示用户', '李工', '王工', '赵工'],
    rowCodes: { 演示用户: 'P0001', 李工: 'P0002', 王工: 'P0003', 赵工: 'P0004' },
    cols: loadWeekCols,
    matrix: {
      演示用户: { '2026-12-14': 3, '2026-12-21': 5, '2026-12-28': 2, '2027-01-04': 1 },
      李工: { '2026-12-14': 2, '2026-12-21': 3, '2026-12-28': 4, '2027-01-04': 5 },
      王工: { '2026-12-14': 1, '2026-12-21': 2, '2026-12-28': 1, '2027-01-04': 3 },
      赵工: { '2026-12-14': 2, '2026-12-21': 2, '2026-12-28': 2, '2027-01-04': 3 },
    },
    rowTotals: { 演示用户: 11, 李工: 14, 王工: 7, 赵工: 9 },
    colTotals: { '2026-12-14': 8, '2026-12-21': 12, '2026-12-28': 9, '2027-01-04': 12 },
    grandTotal: 41,
  },
}

// 平台能力占位，无后端契约；id 对应小程序订阅模板 ID
export const subscribeTemplates = {
  issueProgress: {
    id: 'TEMPLATE_ISSUE_PROGRESS',
    label: '问题进展通知',
  },
}
