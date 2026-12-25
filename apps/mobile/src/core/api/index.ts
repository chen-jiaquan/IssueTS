// M1 API 客户端：登录/注册/项目申请 + 后续 M2~M4 方法签名。
// USE_MOCK=true 时走无后端演示分支；false 时使用真实 HTTP 客户端（字段/响应形状不变）。
import { request, uploadImage as httpUploadImage, tokens, logout, configureApi, configureDevApiBase, getBaseURL, onAuthEvent, ApiError } from './http'
import { platform } from '../../platform'
import { extendedApi, setExtendedMock } from './extended'
export { extendedApi } from './extended'
export type { ExtendedApi } from './extended'
import type {
  CurrentUser, Project, Plan, Issue, IssueList, IssueFilterOptions, IssueLog, IssueDetail,
  LoadMatrix, HomeSummary, PlanVersion, PlanCalendar, PivotResult, HomeAlert,
} from '../dto'

// USE_MOCK 默认 true；VS Code 调试任务通过 VITE_MOBILE_USE_MOCK=false 切换到真实后端。
export const USE_MOCK = import.meta.env.VITE_MOBILE_USE_MOCK !== 'false'
setExtendedMock(USE_MOCK)
export { configureApi, configureDevApiBase, getBaseURL, tokens, logout, onAuthEvent, ApiError }

export interface PersonnelRecord {
  code: string
  name: string
  company_name?: string
  projects?: string[]
  enabled?: boolean
}

export interface IssueFieldConfig {
  fields: Array<{ key: string; label: string; type?: string; required?: boolean; custom?: boolean }>
  dicts: Record<string, Array<{ value: string; label: string; project_code?: string }>>
  personnel: PersonnelRecord[]
  projects: Project[]
  customFields: Array<{ key: string; label: string; type?: string; module?: string }>
}

export type {
  CurrentUser, Project, Plan, Issue, IssueList, IssueFilterOptions, IssueLog, IssueDetail,
  LoadMatrix, HomeSummary, PlanVersion, PlanCalendar, PivotResult, HomeAlert,
}

export interface LoginInput {
  username: string
  password: string
  project?: string | null
  company?: string | null
  forceLogout?: boolean
}

export interface LoginResult {
  accessToken: string
  loginProject: string | null
  user: CurrentUser
  mustChangePassword: boolean
  idleTimeoutMinutes?: number
}

// POST /api/auth/login-projects：新后端返回 { is_admin, projects }，兼容旧后端项目数组。
export interface LoginProjectsPayload {
  is_admin?: boolean
  projects?: Project[]
}
export type LoginProjectsResult = LoginProjectsPayload | Project[]

export interface RegistrationInput {
  name: string
  password: string
  role: string
  company_name: string
  phone: string
  email: string
  group?: string | null
  projects: string[]
}

export interface ProjectApplicationInput {
  name: string
  company_name: string
  applicant?: string | null
  applied_at?: string | null
  update_existing?: boolean
  manager_name: string
  manager_phone: string
  manager_email: string
  password: string
}

// 数据范围透传：登录项目/公司随请求下发，服务端据此裁决，前端不自造范围。
function scopeQuery(): { project?: string | null; company?: string | null } {
  return { project: tokens.loginProject, company: tokens.loginCompany }
}

const mock = {
  async login(input: LoginInput): Promise<LoginResult> {
    return {
      accessToken: 'mock-access-token',
      loginProject: input.project || null,
      user: {} as CurrentUser,
      mustChangePassword: false,
    }
  },
  async loginProjects(_input: { username: string; password: string }): Promise<LoginProjectsResult> {
    return { is_admin: false, projects: [] }
  },
  async me(): Promise<CurrentUser> { return {} as CurrentUser },
  async changePassword(_input: { old_password: string; new_password: string }): Promise<{ mustChangePassword: boolean }> {
    return { mustChangePassword: false }
  },
  async registrationOptions(): Promise<unknown> { return { roles: [], projects: [] } },
  async registrationDuplicate(_company: string, _name: string): Promise<{ exists: boolean }> { return { exists: false } },
  async register(_input: RegistrationInput): Promise<unknown> { return { code: null } },
  async submitProjectApplication(_input: ProjectApplicationInput): Promise<unknown> { return { code: null } },
  async listProjects(): Promise<Project[]> { return [] },
  async listPersonnel(): Promise<PersonnelRecord[]> { return [] },

  // ---- M2 问题跟踪 ----
  async listIssues(_query?: Record<string, unknown>): Promise<IssueList> { return { list: [], total: 0, page: 1, pageSize: 50 } },
  async getIssue(_seq: number): Promise<IssueDetail> { return { ...({} as Issue), logs: [] } },
  async createIssue(issue: Partial<Issue>): Promise<Issue> { return issue as Issue },
  async updateIssue(seq: number, issue: Partial<Issue>): Promise<{ issue: Issue; changed: string[] }> {
    return { issue: { ...issue, seq } as Issue, changed: [] }
  },
  async deleteIssue(_seq: number): Promise<void> { return },
  async batchUpdateIssues(_seqs: number[], _patch: Partial<Issue>): Promise<unknown> { return {} },
  async assignIssue(_seq: number, _field: string, _value: string): Promise<unknown> { return {} },
  async batchDeleteIssues(_seqs: number[]): Promise<unknown> { return {} },
  async issueFilterOptions(): Promise<IssueFilterOptions> { return {} },
  async issueFieldConfig(): Promise<IssueFieldConfig> {
    return { fields: [], dicts: {}, personnel: [], projects: [], customFields: [] }
  },
  async issueLogs(_seq: number): Promise<IssueLog[]> { return [] },
  async uploadImage(_file: Blob, _name?: string): Promise<{ url: string; size: number }> { return { url: '', size: 0 } },
  async exportIssues(_query?: Record<string, unknown>): Promise<unknown> { return {} },
  async subscribe(_templateId?: string): Promise<{ ok: boolean; mode?: string; reason?: string }> { return { ok: false, reason: 'NO_TEMPLATE' } },

  // ---- M3 项目计划 + 负载矩阵 ----
  async listPlans(_project?: string): Promise<Plan[]> { return [] },
  async updatePlan(_id: string | number, plan: Plan): Promise<Plan> { return plan },
  async savePlan(plan: Plan): Promise<Plan> { return plan },
  async batchSavePlans(plans: Plan[]): Promise<unknown> { return { saved: plans.length } },
  async deletePlan(_id: string): Promise<void> { return },
  async planVersions(_project: string): Promise<PlanVersion[]> { return [] },
  async planCalendars(_project?: string): Promise<PlanCalendar[]> { return [] },
  async loadMatrix(_params: Record<string, unknown>): Promise<LoadMatrix> {
    return { project: null, persons: [], cols: [], matrix: {} }
  },

  // ---- M4 报表统计 ----
  async summary(): Promise<HomeSummary> { return { issueTotal: 0, byStatus: {}, byPriority: {}, overdueCount: 0 } },
  async homeAlerts(): Promise<HomeAlert[]> { return [] },
  async pivot(_params?: Record<string, unknown>): Promise<PivotResult> {
    return { rows: [], cols: [], matrix: {}, rowTotals: {}, colTotals: {}, grandTotal: 0 }
  },
  async exportStats(_filters: Record<string, unknown>, _charts?: unknown[]): Promise<unknown> { return {} },
}

export const api = {
  // POST /api/auth/login（含 forceLogout）；409 会话冲突由 ApiError.isSessionConflict 判定。
  login: (input: LoginInput): Promise<LoginResult> => USE_MOCK
    ? mock.login(input)
    : request<LoginResult>('/auth/login', { method: 'POST', body: input, auth: false }),

  // POST /api/auth/login-projects —— 校验账号密码后返回可见项目及是否管理员。
  loginProjects: (input: { username: string; password: string }): Promise<LoginProjectsResult> => USE_MOCK
    ? mock.loginProjects(input)
    : request<LoginProjectsResult>('/auth/login-projects', { method: 'POST', body: input, auth: false }),

  // GET /api/auth/me
  me: (): Promise<CurrentUser> => USE_MOCK
    ? mock.me()
    : request<CurrentUser>('/auth/me', { query: scopeQuery() }),

  // POST /api/auth/change-password —— 首次登录强制改密。
  changePassword: (input: { old_password: string; new_password: string }): Promise<{ mustChangePassword: boolean }> => USE_MOCK
    ? mock.changePassword(input)
    : request<{ mustChangePassword: boolean }>('/auth/change-password', { method: 'POST', body: input }),

  // GET /api/registration/options
  registrationOptions: (): Promise<unknown> => USE_MOCK
    ? mock.registrationOptions()
    : request('/registration/options'),

  // GET /api/registration/duplicate?company_name=&name=
  registrationDuplicate: (companyName: string, name: string): Promise<{ exists: boolean }> => USE_MOCK
    ? mock.registrationDuplicate(companyName, name)
    : request('/registration/duplicate', { query: { company_name: companyName, name }, auth: false }),

  // POST /api/registration
  register: (input: RegistrationInput): Promise<unknown> => USE_MOCK
    ? mock.register(input)
    : request('/registration', { method: 'POST', body: input, auth: false }),

  // POST /api/project-applications
  submitProjectApplication: (input: ProjectApplicationInput): Promise<unknown> => USE_MOCK
    ? mock.submitProjectApplication(input)
    : request('/project-applications', { method: 'POST', body: input, auth: false }),

  listProjects: (): Promise<Project[]> => USE_MOCK
    ? mock.listProjects()
    : request<Project[]>('/archives/projects', { query: scopeQuery() }),

  listPersonnel: (): Promise<PersonnelRecord[]> => USE_MOCK
    ? mock.listPersonnel()
    : request<PersonnelRecord[]>('/archives/personnel', { query: scopeQuery() }),

  // ---------- M2 问题跟踪 ----------
  // GET /api/issues —— 响应为分页对象 {list,total,page,pageSize}。
  listIssues: (query: Record<string, unknown> = {}): Promise<IssueList> => USE_MOCK
    ? mock.listIssues(query)
    : request<IssueList>('/issues', { query: { project: tokens.loginProject, ...query } as Record<string, string | number | boolean | null | undefined> }),

  getIssue: (seq: number): Promise<IssueDetail> => USE_MOCK
    ? mock.getIssue(seq)
    : request<IssueDetail>(`/issues/${seq}`, { query: scopeQuery() }),

  createIssue: (issue: Partial<Issue>): Promise<Issue> => USE_MOCK
    ? mock.createIssue(issue)
    : request<Issue>('/issues', { method: 'POST', body: issue }),

  updateIssue: (seq: number, issue: Partial<Issue>): Promise<{ issue: Issue; changed: string[] }> => USE_MOCK
    ? mock.updateIssue(seq, issue)
    : request<{ issue: Issue; changed: string[] }>(`/issues/${seq}`, { method: 'PUT', body: issue }),

  deleteIssue: (seq: number): Promise<void> => USE_MOCK
    ? mock.deleteIssue(seq)
    : request<void>(`/issues/${seq}`, { method: 'DELETE' }),

  batchUpdateIssues: (seqs: number[], patch: Partial<Issue>): Promise<unknown> => USE_MOCK
    ? mock.batchUpdateIssues(seqs, patch)
    : request('/issues/batch', { method: 'POST', body: { seqs, patch } }),

  assignIssue: (seq: number, field: string, value: string): Promise<unknown> => USE_MOCK
    ? mock.assignIssue(seq, field, value)
    : request(`/issues/${seq}/assign`, { method: 'POST', body: { field, value } }),

  batchDeleteIssues: (seqs: number[]): Promise<unknown> => USE_MOCK
    ? mock.batchDeleteIssues(seqs)
    : request('/issues/batch-delete', { method: 'POST', body: { seqs } }),

  issueFilterOptions: (): Promise<IssueFilterOptions> => USE_MOCK
    ? mock.issueFilterOptions()
    : request<IssueFilterOptions>('/issues/filter-options', { query: scopeQuery() }),

  issueFieldConfig: (): Promise<IssueFieldConfig> => USE_MOCK
    ? mock.issueFieldConfig()
    : request<IssueFieldConfig>('/config/fields', { query: { scope: 1 } }),

  issueLogs: (seq: number): Promise<IssueLog[]> => USE_MOCK
    ? mock.issueLogs(seq)
    : request<IssueLog[]>(`/issues/${seq}/logs`, { query: scopeQuery() }),

  uploadImage: (file: Blob, name?: string): Promise<{ url: string; size: number }> => USE_MOCK
    ? mock.uploadImage(file, name)
    : httpUploadImage(file, name),

  exportIssues: (query: Record<string, unknown> = {}): Promise<unknown> => USE_MOCK
    ? mock.exportIssues(query)
    : request('/issues/export', { query: { project: tokens.loginProject, ...query } as Record<string, string | number | boolean | null | undefined> }),

  subscribe: (templateId?: string): Promise<{ ok: boolean; mode?: string; reason?: string }> => USE_MOCK
    ? mock.subscribe(templateId)
    : platform.requestSubscribe(templateId),

  // ---------- M3 项目计划 + 负载矩阵 ----------
  listPlans: (project?: string | null): Promise<Plan[]> => USE_MOCK
    ? mock.listPlans(project || undefined)
    : request<Plan[]>('/project-plans', { query: project ? { project } : {} }),

  updatePlan: (id: string | number, plan: Plan): Promise<Plan> => USE_MOCK
    ? mock.updatePlan(id, plan)
    : request<Plan>(`/project-plans/${encodeURIComponent(String(id))}`, { method: 'PUT', body: plan }),

  savePlan: (plan: Plan): Promise<Plan> => USE_MOCK
    ? mock.savePlan(plan)
    : request<Plan>('/project-plans', { method: 'POST', body: plan }),

  batchSavePlans: (plans: Plan[]): Promise<unknown> => USE_MOCK
    ? mock.batchSavePlans(plans)
    : request('/project-plans/batch', { method: 'POST', body: { plans } }),

  deletePlan: (id: string): Promise<void> => USE_MOCK
    ? mock.deletePlan(id)
    : request<void>(`/project-plans/${id}`, { method: 'DELETE' }),

  planVersions: async (project: string): Promise<PlanVersion[]> => {
    if (USE_MOCK) return mock.planVersions(project)
    const data = await request<PlanVersion[] | { versions?: PlanVersion[] }>('/project-plans/versions', { query: { project } })
    return Array.isArray(data) ? data : (data?.versions ?? [])
  },

  planCalendars: (project?: string): Promise<PlanCalendar[]> => USE_MOCK
    ? mock.planCalendars(project)
    : request<PlanCalendar[]>('/project-plans/calendars', { query: { project: project || tokens.loginProject } }),

  loadMatrix: (params: Record<string, unknown>): Promise<LoadMatrix> => USE_MOCK
    ? mock.loadMatrix(params)
    : request<LoadMatrix>('/stats/load-matrix', { query: params as Record<string, string | number | boolean | null | undefined> }),

  // ---------- M4 报表统计 ----------
  summary: (filters: Record<string, unknown> = {}): Promise<HomeSummary> => USE_MOCK
    ? mock.summary()
    : request<HomeSummary>('/home/summary', { query: { ...scopeQuery(), ...filters } as Record<string, string | number | boolean | null | undefined> }),

  homeAlerts: (filters: Record<string, unknown> = {}): Promise<HomeAlert[]> => USE_MOCK
    ? mock.homeAlerts()
    : request<HomeAlert[]>('/home/alerts', { query: { ...scopeQuery(), ...filters } as Record<string, string | number | boolean | null | undefined> }),

  pivot: (params: Record<string, unknown> = {}): Promise<PivotResult> => USE_MOCK
    ? mock.pivot(params)
    : request<PivotResult>('/stats/pivot', { query: { dim: 'owner', timeField: 'planEnd', granularity: 'month', ...params } as Record<string, string | number | boolean | null | undefined> }),

  exportStats: (filters: Record<string, unknown>, charts: unknown[] = []): Promise<unknown> => USE_MOCK
    ? mock.exportStats(filters, charts)
    : request('/stats/export', { method: 'POST', body: { filters, charts } }),
}
