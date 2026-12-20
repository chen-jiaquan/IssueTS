const { request, getToken } = require('../../utils/api')
const app = getApp()

const ALL_PROJECT = { code: '', label: '全部项目' }
const GRANULARITIES = [
  { code: 'day', label: '日' },
  { code: 'week', label: '周' },
  { code: 'month', label: '月' },
  { code: 'quarter', label: '季' },
]
const DIMENSIONS = [
  { code: 'owner', label: '按负责人' },
  { code: 'owner_assistant', label: '按负责人+配合人' },
]

function pad(n) { return String(n).padStart(2, '0') }
function dateOf(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

Page({
  data: {
    rows: [],
    cols: [],
    from: '',
    to: '',
    granularity: 'month',
    dimension: 'owner',
    granularityIndex: 2,
    dimensionIndex: 0,
    granularities: GRANULARITIES,
    dimensions: DIMENSIONS,
    projects: [ALL_PROJECT],
    projectIndex: 0,
    projectMessage: '',
    message: '',
    hasToken: false,
    loginProject: '',
  },
  onLoad() {
    const now = new Date()
    const from = new Date(now.getFullYear(), now.getMonth(), 1)
    const to = new Date(now.getFullYear(), now.getMonth() + 2, 0)
    this.setData({ from: dateOf(from), to: dateOf(to) })
  },
  onShow() {
    this.setData({ hasToken: !!getToken(), loginProject: app.globalData.loginProject || '' })
    const focus = app.globalData.focus
    if (focus && focus.kind === 'plan') {
      app.globalData.focus = null
      wx.showToast({ title: '计划页已改为人员负载视图', icon: 'none' })
    }
    this.refresh()
  },
  refresh() {
    return this.loadProjects().then(() => this.loadMatrix())
  },
  loadProjects() {
    if (!getToken()) {
      this.setData({ projects: [ALL_PROJECT], projectIndex: 0, projectMessage: '请先登录后再加载项目' })
      return Promise.resolve()
    }
    this.setData({ projectMessage: '项目列表加载中…' })
    return request('/archives/projects', { query: {} }).then((data) => {
      const list = Array.isArray(data) ? data : []
      const projects = [ALL_PROJECT].concat(
        list.map((item) => ({ code: item.code, label: item.name || item.code })),
      )
      const index = projects.findIndex((item) => item.code === (app.globalData.loginProject || ''))
      this.setData({
        projects,
        projectIndex: index >= 0 ? index : 0,
        projectMessage: list.length ? `已加载 ${list.length} 个项目` : '当前账号无可见项目',
      })
    }).catch((err) => {
      this.setData({
        projects: [ALL_PROJECT],
        projectIndex: 0,
        projectMessage: `项目列表加载失败：${err.message}`,
      })
    })
  },
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  onProject(e) { this.setData({ projectIndex: Number(e.detail.value) }); this.loadMatrix() },
  onFrom(e) { this.setData({ from: e.detail.value }) },
  onTo(e) { this.setData({ to: e.detail.value }) },
  onGranularity(e) {
    const index = Number(e.detail.value)
    this.setData({ granularityIndex: index, granularity: GRANULARITIES[index].code })
  },
  onDimension(e) {
    const index = Number(e.detail.value)
    this.setData({ dimensionIndex: index, dimension: DIMENSIONS[index].code })
  },
  loadMatrix() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    const { from, to, granularity, dimension } = this.data
    if (!from || !to) { this.setData({ message: '请选择开始和结束日期' }); return }
    if (from > to) { this.setData({ message: '开始日期不能晚于结束日期' }); return }
    this.setData({ message: '负载矩阵加载中…' })
    const query = { from, to, granularity, dimension }
    const project = this.selectedProject()
    if (project) query.project = project
    request('/stats/load-matrix', { query }).then((data) => {
      const matrix = (data && data.matrix) || {}
      const persons = (data && data.persons) || Object.keys(matrix)
      const cols = (data && data.cols) || []
      const rows = persons.map((person) => ({
        person,
        cells: cols.map((col) => {
          const cell = matrix[person] && matrix[person][col]
          return { col, hours: cell ? cell.hours || 0 : 0, rate: cell ? cell.rate || 0 : 0 }
        }),
      }))
      this.setData({
        rows,
        cols,
        message: `人员 ${persons.length} · 周期 ${cols.length} · 已加载`,
      })
    }).catch((err) => {
      this.setData({ message: `矩阵加载失败：${err.message}` })
    })
  },
})
