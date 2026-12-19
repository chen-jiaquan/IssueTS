// DTO 与后端权威契约一致（docs/API契约.md、docs/数据模型.md）。
// 字段命名沿用后端 snake_case，前端不自造字段。

export interface CurrentUser {
  id: string
  username: string
  person: string
  personnel_code: string
  role: string
  role_code: string
  perms: string[]
  button_permissions: Record<string, boolean>
  field_permissions: Record<string, unknown>
  projects: string[]
  must_change_password: boolean
}

export interface Project {
  code: string
  name: string
  company_name: string
  edition_code: string
  status: string
  enabled: boolean
}

export interface Plan {
  id: string
  project: string
  parent_id: string | null
  seq_no: string
  title: string
  owner: string
  owner_code: string
  start_date: string
  end_date: string
  hours: number
  man_days: number
  completion_rate: number
  status: string
  note: string
  sort: number
  meeting_board: boolean
  custom_fields: Record<string, unknown>
}

export interface Issue {
  seq: number
  code: string
  project: string
  stage: string
  type: string
  module: string
  desc: string
  priority: string
  impact: string
  status: string
  reporter: string
  reporter_code: string
  reported_at: string
  owner: string
  owner_code: string
  plan_start: string
  plan_end: string
  developer: string
  developer_code: string
  solution: string
  track: string
  pending_test: string
  resolved_at: string
  customer_test: string
  customer_test_done: string
  image_url: string
  meeting_board: boolean
  custom_fields: Record<string, unknown>
  version: number
}

export interface LoadMatrixCell {
  hours: number
  capacity: number
  rate: number
}
export interface LoadMatrix {
  project: string | null
  persons: string[]
  cols: string[]
  matrix: Record<string, Record<string, LoadMatrixCell>>
}

export interface HomeSummary {
  issueTotal: number
  byStatus: Record<string, number>
  byPriority: Record<string, number>
  overdueCount: number
}

// M2：问题列表分页对象（GET /api/issues 返回 {list,total,page,pageSize}）。
export interface IssueList {
  list: Issue[]
  total: number
  page: number
  pageSize: number
}
export interface IssueFilterOptions {
  [key: string]: string[]
}
export interface IssueLog {
  id?: number
  issue_seq?: number
  field_label?: string
  before_value?: unknown
  after_value?: unknown
  changed_by?: string
  changed_at?: string
}
// GET /api/issues/:seq 返回 serializeIssue(issue)，logs 为内嵌聚合字段（非 {issue,logs} 包装）。
export interface IssueDetail extends Issue {
  logs: IssueLog[]
}

// M3：计划版本与日历。
export interface PlanVersion {
  id: string
  project: string
  name?: string
  created_at?: string
  [key: string]: unknown
}
export interface PlanCalendar {
  project: string
  dates?: string[]
  hours_per_day?: number
  [key: string]: unknown
}

// M4：透视聚合与预警。
export interface PivotResult {
  rows: string[]
  cols: string[]
  matrix: Record<string, Record<string, number>>
  rowTotals: Record<string, number>
  colTotals: Record<string, number>
  grandTotal: number
}
export interface HomeAlert {
  type: string
  module: 'issue' | 'plan'
  project: string
  level: 'high' | 'mid' | 'low'
  text: string
  issueSeq?: number
  planId?: string
}
