// 全量迁移扩展 API：待办/通知、档案、系统管理、申请审核、问题/计划增强。
// 与 core/api/index.ts 共享 request / USE_MOCK / scopeQuery；字段沿用后端权威口径。
import { request } from './http'
import type { AggregatedTodo, Notice, DictRecord, ReviewableApplication, ArchiveEntry } from '../dto'

const MOCK = true

// ---- 待办 / 通知（首页工作台 + 待办聚合）----
export interface ExtendedApi {
  // 通知公告
  listNotices(query?: Record<string, unknown>): Promise<Notice[]>
  createNotice(body: Partial<Notice>): Promise<Notice>
  updateNotice(id: string | number, body: Partial<Notice>): Promise<Notice>
  deleteNotice(id: string | number): Promise<void>
  // 待办
  listTodos(query?: Record<string, unknown>): Promise<AggregatedTodo[]>
  listAggregatedTodos(query?: Record<string, unknown>): Promise<AggregatedTodo[]>
  createTodo(body: Partial<AggregatedTodo>): Promise<AggregatedTodo>
  updateTodo(id: string | number, body: Partial<AggregatedTodo>): Promise<AggregatedTodo>
  deleteTodo(id: string | number): Promise<void>
  // 会议看板开关（问题/计划/手工待办复用 update 接口）
  toggleMeetingFlag(kind: 'issue' | 'plan' | 'todo', id: string | number, value: boolean): Promise<unknown>
  // 问题增强
  importIssuesHeaders(file: Blob): Promise<{ headers: string[] }>
  importIssues(file: Blob, mapping: Record<string, string>): Promise<unknown>
  importIssueFields(): Promise<DictRecord[]>
  issueTrack(seq: number): Promise<DictRecord[]>
  copyIssue(seq: number): Promise<unknown>
  // 计划增强
  planLogs(id: string): Promise<DictRecord[]>
  comparePlanVersions(query: Record<string, unknown>): Promise<unknown>
  changePlanVersion(body: Record<string, unknown>): Promise<unknown>
  savePlanVersion(id: string): Promise<unknown>
  refreshPlanVersion(id: string): Promise<unknown>
  cancelPlanVersion(id: string): Promise<unknown>
  deletePlanVersions(query: Record<string, unknown>): Promise<void>
  planColumnSettings(project?: string): Promise<DictRecord>
  savePlanColumnSettings(body: DictRecord): Promise<DictRecord>
  planImportFields(): Promise<DictRecord[]>
  importPlanHeaders(file: Blob): Promise<{ headers: string[] }>
  importPlans(file: Blob, mapping: Record<string, string>): Promise<unknown>
  exportPlans(query?: Record<string, unknown>): Promise<unknown>
  exportIssues(query?: Record<string, unknown>): Promise<unknown>
  exportStats(filters?: Record<string, unknown>, charts?: unknown[]): Promise<unknown>
  // 申请审核
  reviewProjectApplication(code: string, body: Record<string, unknown>): Promise<unknown>
  reviewRegistration(code: string, body: Record<string, unknown>): Promise<unknown>
  listProjectApplications(query?: Record<string, unknown>): Promise<ReviewableApplication[]>
  listRegistrations(query?: Record<string, unknown>): Promise<ReviewableApplication[]>
  // 档案：项目/产品/人员
  listArchive(kind: 'projects' | 'products' | 'personnel', query?: Record<string, unknown>): Promise<ArchiveEntry[]>
  createArchive(kind: 'projects' | 'products' | 'personnel', body: DictRecord): Promise<ArchiveEntry>
  updateArchive(kind: 'projects' | 'products' | 'personnel', code: string, body: DictRecord): Promise<ArchiveEntry>
  deleteArchive(kind: 'projects' | 'products' | 'personnel', code: string): Promise<void>
  batchAssignPersonnelProjects(body: DictRecord): Promise<unknown>
  // 档案：字典/自定义字段/通知类型/待办优先级/角色
  listDict(kind: 'dict-items' | 'custom-fields' | 'notice-types' | 'todo-prios' | 'roles', query?: Record<string, unknown>): Promise<DictRecord[]>
  createDict(kind: string, body: DictRecord): Promise<DictRecord>
  updateDict(kind: string, key: string | number, body: DictRecord): Promise<DictRecord>
  deleteDict(kind: string, key: string | number): Promise<void>
  // 档案：必填字段 / 项目计划日历
  requiredFieldsRules(): Promise<DictRecord>
  requiredFields(query?: Record<string, unknown>): Promise<DictRecord>
  saveRequiredFields(body: DictRecord): Promise<DictRecord>
  planCalendarsArchive(query?: Record<string, unknown>): Promise<DictRecord[]>
  savePlanCalendar(year: string | number, body: DictRecord): Promise<DictRecord>
  deletePlanCalendar(project: string, year: string | number): Promise<void>
  deletePlanCalendarYear(year: string | number): Promise<void>
  fetchGovCalendar(year: string | number): Promise<unknown>
  // 系统管理：用户 / 权限 / 预警规则 / 设置
  listUsers(query?: Record<string, unknown>): Promise<DictRecord[]>
  createUser(body: DictRecord): Promise<DictRecord>
  updateUser(id: string | number, body: DictRecord): Promise<DictRecord>
  deleteUser(id: string | number): Promise<void>
  resetUserPassword(id: string | number, body?: DictRecord): Promise<unknown>
  listPermissions(): Promise<DictRecord[]>
  updatePermission(code: string, body: DictRecord): Promise<DictRecord>
  rolePerms(role: string): Promise<DictRecord>
  saveRolePerms(body: DictRecord): Promise<DictRecord>
  roleActionPerms(role: string): Promise<DictRecord>
  saveRoleActionPerms(body: DictRecord): Promise<DictRecord>
  listAlertRules(query?: Record<string, unknown>): Promise<DictRecord[]>
  alertRuleOptions(module?: string): Promise<DictRecord[]>
  createAlertRule(body: DictRecord): Promise<DictRecord>
  updateAlertRule(id: string | number, body: DictRecord): Promise<DictRecord>
  deleteAlertRule(id: string | number): Promise<void>
  getSetting(key: string): Promise<DictRecord>
  saveSetting(key: string, body: DictRecord): Promise<DictRecord>
  // 监控 / 备份 / 许可
  monitorStatus(): Promise<DictRecord>
  kickSession(id: string | number): Promise<unknown>
  portConfig(): Promise<DictRecord>
  savePortConfig(body: DictRecord): Promise<DictRecord>
  idleTimeout(): Promise<DictRecord>
  saveIdleTimeout(body: DictRecord): Promise<DictRecord>
  backupConfig(): Promise<DictRecord>
  saveBackupConfig(body: DictRecord): Promise<DictRecord>
  backupStats(): Promise<DictRecord>
  backupRecords(): Promise<DictRecord[]>
  runBackup(): Promise<unknown>
  restoreBackup(id: string | number): Promise<unknown>
  restoreBackupFile(file: Blob): Promise<unknown>
  deleteBackupRecord(id: string | number): Promise<void>
  licenseOverview(): Promise<DictRecord>
  licenseRegistrationTexts(): Promise<DictRecord>
  saveLicenseRegistrationTexts(body: DictRecord): Promise<DictRecord>
  licenseEditions(): Promise<DictRecord[]>
  saveLicenseEdition(body: DictRecord): Promise<DictRecord>
  deleteLicenseEdition(code: string): Promise<void>
  licenseCompanies(): Promise<DictRecord[]>
  saveLicenseAutoEnable(body: DictRecord): Promise<DictRecord>
  syncLicenseCompanies(): Promise<unknown>
  saveLicenseCompany(body: DictRecord): Promise<DictRecord>
  deleteLicenseCompany(id: string | number): Promise<void>
  exportLicense(): Promise<unknown>
  themeOptions(): Promise<DictRecord[]>
}

const q = (query?: Record<string, unknown>) => query as Record<string, string | number | boolean | null | undefined> | undefined

const mockEmpty: ExtendedApi = {
  async listNotices() { return [] }, async createNotice(b) { return b as Notice },
  async updateNotice(_i, b) { return b as Notice }, async deleteNotice() {},
  async listTodos() { return [] }, async listAggregatedTodos() { return [] },
  async createTodo(b) { return b as AggregatedTodo }, async updateTodo(_i, b) { return b as AggregatedTodo }, async deleteTodo() {},
  async toggleMeetingFlag() { return {} },
  async importIssuesHeaders() { return { headers: [] } }, async importIssues() { return {} }, async importIssueFields() { return [] },
  async issueTrack() { return [] }, async copyIssue() { return {} },
  async planLogs() { return [] }, async comparePlanVersions() { return {} }, async changePlanVersion() { return {} },
  async savePlanVersion() { return {} }, async refreshPlanVersion() { return {} }, async cancelPlanVersion() { return {} },
  async deletePlanVersions() {}, async planColumnSettings() { return {} }, async savePlanColumnSettings(b) { return b },
  async planImportFields() { return [] }, async importPlanHeaders() { return { headers: [] } }, async importPlans() { return {} },
  async exportPlans() { return {} }, async exportIssues() { return {} }, async exportStats() { return {} },
  async reviewProjectApplication() { return {} }, async reviewRegistration() { return {} },
  async listProjectApplications() { return [] }, async listRegistrations() { return [] },
  async listArchive() { return [] }, async createArchive(_k, b) { return b as ArchiveEntry },
  async updateArchive(_k, _c, b) { return b as ArchiveEntry }, async deleteArchive() {},
  async batchAssignPersonnelProjects() { return {} },
  async listDict() { return [] }, async createDict(_k, b) { return b }, async updateDict(_k, _key, b) { return b }, async deleteDict() {},
  async requiredFieldsRules() { return {} }, async requiredFields() { return {} }, async saveRequiredFields(b) { return b },
  async planCalendarsArchive() { return [] }, async savePlanCalendar(_y, b) { return b }, async deletePlanCalendar() {},
  async deletePlanCalendarYear() {}, async fetchGovCalendar() { return {} },
  async listUsers() { return [] }, async createUser(b) { return b }, async updateUser(_i, b) { return b }, async deleteUser() {},
  async resetUserPassword() { return {} }, async listPermissions() { return [] }, async updatePermission(_c, b) { return b },
  async rolePerms() { return {} }, async saveRolePerms(b) { return b }, async roleActionPerms() { return {} }, async saveRoleActionPerms(b) { return b },
  async listAlertRules() { return [] }, async alertRuleOptions() { return [] }, async createAlertRule(b) { return b },
  async updateAlertRule(_i, b) { return b }, async deleteAlertRule() {},
  async getSetting() { return {} }, async saveSetting(_k, b) { return b },
  async monitorStatus() { return {} }, async kickSession() { return {} }, async portConfig() { return {} }, async savePortConfig(b) { return b },
  async idleTimeout() { return {} }, async saveIdleTimeout(b) { return b },
  async backupConfig() { return {} }, async saveBackupConfig(b) { return b }, async backupStats() { return {} }, async backupRecords() { return [] },
  async runBackup() { return {} }, async restoreBackup() { return {} }, async restoreBackupFile() { return {} }, async deleteBackupRecord() {},
  async licenseOverview() { return {} }, async licenseRegistrationTexts() { return {} }, async saveLicenseRegistrationTexts(b) { return b },
  async licenseEditions() { return [] }, async saveLicenseEdition(b) { return b }, async deleteLicenseEdition() {},
  async licenseCompanies() { return [] }, async saveLicenseAutoEnable(b) { return b }, async syncLicenseCompanies() { return {} },
  async saveLicenseCompany(b) { return b }, async deleteLicenseCompany() {}, async exportLicense() { return {} },
  async themeOptions() { return [] },
}

// 真实 HTTP 实现
const httpApi: ExtendedApi = {
  listNotices: (query) => request<Notice[]>('/notices', { query: q(query) }),
  createNotice: (body) => request<Notice>('/notices', { method: 'POST', body }),
  updateNotice: (id, body) => request<Notice>(`/notices/${id}`, { method: 'PUT', body }),
  deleteNotice: (id) => request<void>(`/notices/${id}`, { method: 'DELETE' }),
  listTodos: (query) => request<AggregatedTodo[]>('/todos', { query: q(query) }),
  listAggregatedTodos: (query) => request<AggregatedTodo[]>('/todos/aggregate', { query: q(query) }),
  createTodo: (body) => request<AggregatedTodo>('/todos', { method: 'POST', body }),
  updateTodo: (id, body) => request<AggregatedTodo>(`/todos/${id}`, { method: 'PUT', body }),
  deleteTodo: (id) => request<void>(`/todos/${id}`, { method: 'DELETE' }),
  toggleMeetingFlag: (kind, id, value) => request(kind === 'issue' ? `/issues/${id}` : kind === 'plan' ? `/project-plans/${id}` : `/todos/${id}`, {
    method: 'PUT', body: kind === 'todo' ? { meeting_board: value } : { meeting_board: value },
  }),
  importIssueFields: () => request<DictRecord[]>('/issues/import/fields'),
  importIssuesHeaders: (file) => {
    const form = new FormData(); form.append('file', file)
    return request<{ headers: string[] }>('/issues/import/headers', { method: 'POST', body: form as unknown as Record<string, unknown> })
  },
  importIssues: (file, mapping) => {
    const form = new FormData(); form.append('file', file); form.append('mapping', JSON.stringify(mapping))
    return request('/issues/import', { method: 'POST', body: form as unknown as Record<string, unknown> })
  },
  issueTrack: (seq) => request<DictRecord[]>(`/issues/${seq}`).then((d: unknown) => (d as { track?: DictRecord[] })?.track ?? []),
  copyIssue: (seq) => request<unknown>(`/issues/${seq}`),
  planLogs: (id) => request<DictRecord[]>(`/project-plans/${id}/logs`),
  comparePlanVersions: (query) => request('/project-plans/versions/compare', { query: q(query) }),
  changePlanVersion: (body) => request('/project-plans/versions/change', { method: 'POST', body }),
  savePlanVersion: (id) => request(`/project-plans/versions/${id}/save`, { method: 'POST', body: {} }),
  refreshPlanVersion: (id) => request(`/project-plans/versions/${id}/refresh`, { method: 'POST', body: {} }),
  cancelPlanVersion: (id) => request(`/project-plans/versions/${id}/cancel`, { method: 'POST', body: {} }),
  deletePlanVersions: (query) => request<void>('/project-plans/versions', { method: 'DELETE', query: q(query) }),
  planColumnSettings: (project) => request<DictRecord>('/project-plans/columns', { query: q({ project }) }),
  savePlanColumnSettings: (body) => request<DictRecord>('/project-plans/columns', { method: 'PUT', body }),
  planImportFields: () => request<DictRecord[]>('/project-plans/import/fields'),
  importPlanHeaders: (file) => {
    const form = new FormData(); form.append('file', file)
    return request<{ headers: string[] }>('/project-plans/import/headers', { method: 'POST', body: form as unknown as Record<string, unknown> })
  },
  importPlans: (file, mapping) => {
    const form = new FormData(); form.append('file', file); form.append('mapping', JSON.stringify(mapping))
    return request('/project-plans/import', { method: 'POST', body: form as unknown as Record<string, unknown> })
  },
  exportPlans: (query) => request('/project-plans/export', { query: q(query) }),
  exportIssues: (query) => request('/issues/export', { query: q(query) }),
  exportStats: (filters, charts) => request('/stats/export', { method: 'POST', body: { filters, charts } }),
  reviewProjectApplication: (code, body) => request(`/project-applications/${code}/review`, { method: 'PUT', body }),
  reviewRegistration: (code, body) => request(`/registration/${code}/review`, { method: 'PUT', body }),
  // 后端无独立申请列表接口：审核入口在档案中按状态过滤（与网页端 ArchivesView 一致）。
  listProjectApplications: (query) => request<ArchiveEntry[]>('/archives/projects', { query: q({ ...query, status: '申请中' }) }).then((rows) => rows as unknown as ReviewableApplication[]),
  listRegistrations: (query) => request<ArchiveEntry[]>('/archives/personnel', { query: q({ ...query, status: '申请中' }) }).then((rows) => rows as unknown as ReviewableApplication[]),
  listArchive: (kind, query) => request<ArchiveEntry[]>(`/archives/${kind}`, { query: q(query) }),
  createArchive: (kind, body) => request<ArchiveEntry>(`/archives/${kind}`, { method: 'POST', body }),
  updateArchive: (kind, code, body) => request<ArchiveEntry>(`/archives/${kind}/${code}`, { method: 'PUT', body }),
  deleteArchive: (kind, code) => request<void>(`/archives/${kind}/${code}`, { method: 'DELETE' }),
  batchAssignPersonnelProjects: (body) => request('/archives/personnel/batch-projects', { method: 'PUT', body }),
  listDict: (kind, query) => request<DictRecord[]>(`/archives/${kind}`, { query: q(query) }),
  createDict: (kind, body) => request<DictRecord>(`/archives/${kind}`, { method: 'POST', body }),
  updateDict: (kind, key, body) => request<DictRecord>(`/archives/${kind}/${key}`, { method: 'PUT', body }),
  deleteDict: (kind, key) => request<void>(`/archives/${kind}/${key}`, { method: 'DELETE' }),
  requiredFieldsRules: () => request<DictRecord>('/archives/required-fields/rules'),
  requiredFields: (query) => request<DictRecord>('/archives/required-fields', { query: q(query) }),
  saveRequiredFields: (body) => request<DictRecord>('/archives/required-fields', { method: 'PUT', body }),
  planCalendarsArchive: (query) => request<DictRecord[]>('/archives/project-plan-calendars', { query: q(query) }),
  savePlanCalendar: (year, body) => request<DictRecord>(`/archives/project-plan-calendars/${encodeURIComponent(String(year))}`, { method: 'PUT', body }),
  deletePlanCalendar: (project, year) => request<void>(`/archives/project-plan-calendars/${encodeURIComponent(project)}/${encodeURIComponent(String(year))}`, { method: 'DELETE' }),
  deletePlanCalendarYear: (year) => request<void>(`/archives/project-plan-calendars/${encodeURIComponent(String(year))}`, { method: 'DELETE' }),
  fetchGovCalendar: (year) => request(`/archives/project-plan-calendars/gov/${encodeURIComponent(String(year))}`),
  listUsers: (query) => request<DictRecord[]>('/archives/users', { query: q(query) }),
  createUser: (body) => request<DictRecord>('/archives/users', { method: 'POST', body }),
  updateUser: (id, body) => request<DictRecord>(`/archives/users/${id}`, { method: 'PUT', body }),
  deleteUser: (id) => request<void>(`/archives/users/${id}`, { method: 'DELETE' }),
  resetUserPassword: (id, body) => request(`/archives/users/${id}/reset-password`, { method: 'POST', body: body ?? {} }),
  listPermissions: () => request<DictRecord[]>('/archives/permissions'),
  updatePermission: (code, body) => request<DictRecord>(`/archives/permissions/${code}`, { method: 'PUT', body }),
  rolePerms: (role) => request<DictRecord>('/archives/role-permissions', { query: q({ role }) }),
  saveRolePerms: (body) => request<DictRecord>('/archives/role-permissions', { method: 'PUT', body }),
  roleActionPerms: (role) => request<DictRecord>('/archives/role-action-permissions', { query: q({ role }) }),
  saveRoleActionPerms: (body) => request<DictRecord>('/archives/role-action-permissions', { method: 'PUT', body }),
  listAlertRules: (query) => request<DictRecord[]>('/archives/alert-rules', { query: q(query) }),
  alertRuleOptions: (module) => request<DictRecord[]>('/archives/alert-rule-options', { query: q({ module }) }),
  createAlertRule: (body) => request<DictRecord>('/archives/alert-rules', { method: 'POST', body }),
  updateAlertRule: (id, body) => request<DictRecord>(`/archives/alert-rules/${id}`, { method: 'PUT', body }),
  deleteAlertRule: (id) => request<void>(`/archives/alert-rules/${id}`, { method: 'DELETE' }),
  getSetting: (key) => request<DictRecord>(`/config/settings/${key}`),
  saveSetting: (key, body) => request<DictRecord>(`/config/settings/${key}`, { method: 'PUT', body }),
  monitorStatus: () => request<DictRecord>('/monitor/status'),
  kickSession: (id) => request(`/monitor/sessions/${id}/kick`, { method: 'POST', body: {} }),
  portConfig: () => request<DictRecord>('/monitor/ports'),
  savePortConfig: (body) => request<DictRecord>('/monitor/ports', { method: 'PUT', body }),
  idleTimeout: () => request<DictRecord>('/config/settings/idle-timeout'),
  saveIdleTimeout: (body) => request<DictRecord>('/config/settings/idle-timeout', { method: 'PUT', body }),
  backupConfig: () => request<DictRecord>('/backup/config'),
  saveBackupConfig: (body) => request<DictRecord>('/backup/config', { method: 'PUT', body }),
  backupStats: () => request<DictRecord>('/backup/stats'),
  backupRecords: () => request<DictRecord[]>('/backup/records'),
  runBackup: () => request('/backup/run', { method: 'POST', body: {} }),
  restoreBackup: (id) => request(`/backup/records/${id}/restore`, { method: 'POST', body: {} }),
  restoreBackupFile: (file) => {
    const form = new FormData(); form.append('file', file)
    return request('/backup/restore-file', { method: 'POST', body: form as unknown as Record<string, unknown> })
  },
  deleteBackupRecord: (id) => request<void>(`/backup/records/${id}`, { method: 'DELETE' }),
  licenseOverview: () => request<DictRecord>('/license/overview'),
  licenseRegistrationTexts: () => request<DictRecord>('/license/registration-texts'),
  saveLicenseRegistrationTexts: (body) => request<DictRecord>('/license/registration-texts', { method: 'PUT', body }),
  licenseEditions: () => request<DictRecord[]>('/license/editions'),
  saveLicenseEdition: (body) => request<DictRecord>('/license/editions', { method: 'POST', body }),
  deleteLicenseEdition: (code) => request<void>(`/license/editions/${code}`, { method: 'DELETE' }),
  licenseCompanies: () => request<DictRecord[]>('/license/companies'),
  saveLicenseAutoEnable: (body) => request<DictRecord>('/license/auto-enable', { method: 'PUT', body }),
  syncLicenseCompanies: () => request('/license/companies/sync', { method: 'POST', body: {} }),
  saveLicenseCompany: (body) => request<DictRecord>('/license/companies', { method: 'POST', body }),
  deleteLicenseCompany: (id) => request<void>(`/license/companies/${id}`, { method: 'DELETE' }),
  exportLicense: () => request('/license/export'),
  themeOptions: () => request<DictRecord[]>('/config/theme-options'),
}

// 由 index.ts 注入 USE_MOCK 实际值（避免循环依赖）。
let useMock = MOCK
export function setExtendedMock(value: boolean): void { useMock = value }
export const extendedApi: ExtendedApi = new Proxy({} as ExtendedApi, {
  get(_target, prop: string) {
    const impl = useMock ? mockEmpty : httpApi
    const fn = (impl as unknown as Record<string, unknown>)[prop]
    return typeof fn === 'function' ? fn : () => Promise.resolve(undefined)
  },
})
