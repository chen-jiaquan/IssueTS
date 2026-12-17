import {
  currentUser,
  projects,
  plans as mockPlans,
  issues as mockIssues,
  loadMatrix as mockLoadMatrix,
  stats as mockStats,
  subscribeTemplates,
} from '../mock/data.js'

// 切换为 false 后，下列方法逐一替换为真实 HTTP 请求，字段/响应形状保持不变。
export const USE_MOCK = true

const clone = (value) => JSON.parse(JSON.stringify(value))
const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))

let localPlans = clone(mockPlans)
let localIssues = clone(mockIssues)

const nextIssueCode = (seq) => `ISS-issue-${String(seq).padStart(4, '0')}`

export const api = {
  // POST /api/auth/login 返回 { accessToken, loginProject, user, ... }；Demo 只取 user
  async login({ username, password, project, company }) {
    await delay(60)
    if (!username || !password) throw new Error('用户名或密码不能为空')
    return {
      loginProject: project || null,
      user: { ...clone(currentUser), projects: project ? [project] : clone(currentUser.projects) },
      mustChangePassword: false,
      company: company || null,
    }
  },

  // POST /api/auth/login-projects
  async loginProjects({ username, password }) {
    await delay(60)
    if (!username || !password) return []
    return clone(projects)
  },

  // GET /api/auth/me
  async me() {
    await delay(60)
    return clone(currentUser)
  },

  // GET /api/projects
  async listProjects() {
    await delay(60)
    return clone(projects)
  },

  // GET /api/project-plans?project=
  async listPlans(project) {
    await delay()
    return clone(localPlans.filter((row) => !project || row.project === project))
  },

  // POST/PUT /api/project-plans —— 字段沿用 planBody
  async savePlan(plan) {
    await delay()
    const index = localPlans.findIndex((row) => row.id === plan.id)
    if (index >= 0) localPlans[index] = { ...localPlans[index], ...plan }
    return clone(plan)
  },

  // GET /api/issues?project=
  async listIssues(project) {
    await delay()
    return clone(localIssues.filter((row) => !project || row.project === project))
  },

  // POST/PUT /api/issues —— 字段沿用 ISSUE_FIELDS，编码沿用 DEFAULT_CODE_RULE
  async saveIssue(issue) {
    await delay()
    if (issue.seq) {
      const index = localIssues.findIndex((row) => row.seq === issue.seq)
      if (index >= 0) {
        localIssues[index] = {
          ...localIssues[index],
          ...issue,
          version: (localIssues[index].version || 1) + 1,
        }
        return clone(localIssues[index])
      }
    }
    const seq = Math.max(...localIssues.map((row) => row.seq)) + 1
    const created = {
      ...issue,
      seq,
      code: nextIssueCode(seq),
      reported_at: issue.reported_at || new Date().toISOString().slice(0, 10),
      reporter_code: issue.reporter_code || currentUser.personnel_code,
      version: 1,
      custom_fields: issue.custom_fields || {},
    }
    localIssues.unshift(created)
    return clone(created)
  },

  // GET /api/stats/load-matrix?from=&to=&granularity=&dimension=&project=
  async loadMatrix(params = {}) {
    await delay()
    const project = typeof params === 'string' ? params : params.project
    return clone({ ...mockLoadMatrix, project: project || null })
  },

  // GET /api/home/summary
  async summary() {
    await delay()
    return clone(mockStats.summary)
  },

  // GET /api/stats/pivot
  async pivot() {
    await delay()
    return clone(mockStats.pivot)
  },

  // 兼容聚合入口：同时返回 summary 与 pivot
  async stats() {
    await delay()
    return clone(mockStats)
  },

  async subscribeTemplate() {
    await delay(60)
    return clone(subscribeTemplates.issueProgress)
  },
}
