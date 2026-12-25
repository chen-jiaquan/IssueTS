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
  has_children?: boolean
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

export interface TrackRecord {
  date?: string
  text?: string
  by?: string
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
  track: TrackRecord[]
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
  from?: string
  to?: string
  granularity?: string
  dimension?: string
  persons: string[]
  personCodes?: Record<string, string | null>
  cols: string[]
  matrix: Record<string, Record<string, LoadMatrixCell>>
  rowTotals?: Record<string, number>
  colTotals?: Record<string, number>
  grandTotal?: number
  colCapacity?: Record<string, number>
  colCapacityDays?: Record<string, number>
}

export interface HomeSummary {
  issueTotal: number
  projectCount?: number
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

// ---- 全量迁移：待办 / 通知 / 档案 / 系统管理 ----
// 通用记录类型：后端字段为权威，前端不裁剪、不自造；具体表单按页签选取字段。
export type DictRecord = Record<string, unknown> & { id?: string | number; code?: string; key?: string; name?: string }

export interface AggregatedTodo {
  id?: string | number
  type: '问题' | '计划' | '手工'
  ref?: string
  ref_no?: string
  ref_code?: string
  title?: string
  text?: string
  desc?: string
  project?: string
  owner?: string
  owner_code?: string
  start_date?: string
  due?: string
  prio?: 'C' | 'H' | 'M' | 'L'
  done?: boolean
  completed_at?: string
  meeting_board?: boolean
  seq?: number
  plan_id?: string
  [key: string]: unknown
}
export interface Notice {
  id?: string | number
  title?: string
  content?: string
  type?: string
  date?: string | null
  pinned?: boolean
  projects?: string[]
  recipients?: string[]
  recipient_codes?: string[]
  groups?: string[]
  created_by?: string
  issue_seq?: number
  plan_id?: string
  created_at?: string
  [key: string]: unknown
}
export interface ArchiveEntry {
  code: string
  [key: string]: unknown
}
export interface ReviewableApplication {
  code: string
  status?: string
  [key: string]: unknown
}
