const { request, getToken } = require('../../utils/api')
const app = getApp()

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
function todayStr() { return dateOf(new Date()) }
function fmtHours(value) {
  const n = Number(value) || 0
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '')
}
function cellClass(cell) {
  if (!cell || !cell.hours) return 'lv-none'
  if (cell.rate < 80) return 'lv-low'
  if (cell.rate <= 100) return 'lv-mid'
  if (cell.rate <= 150) return 'lv-high'
  return 'lv-over'
}
function cellText(cell) {
  if (!cell || !cell.hours) return '—'
  return `${fmtHours(cell.hours)}h · ${cell.rate}%`
}

Page({
  data: {
    rows: [],
    displayCols: [],
    grandTotal: '0',
    from: '',
    to: '',
    granularity: 'month',
    dimension: 'owner',
    granularityIndex: 2,
    dimensionIndex: 0,
    granularities: GRANULARITIES,
    dimensions: DIMENSIONS,
    projects: [],
    projectDrafts: [],
    allDraftChecked: true,
    projectPickerOpen: false,
    selectedProjects: [],
    projectText: '全部项目',
    projectMessage: '',
    message: '',
    hasToken: false,
  },
  onLoad() {
    this.setData({ from: todayStr(), to: todayStr() })
  },
  onShow() {
    this.setData({ hasToken: !!getToken() })
    const focus = app.globalData.focus
    if (focus && focus.kind === 'plan') {
      app.globalData.focus = null
      wx.showToast({ title: '计划页已改为人员负载视图', icon: 'none' })
    }
    this.refresh()
  },
  refresh() {
    return this.loadProjects().then(() => this.applyDefaultRange()).then(() => this.loadMatrix())
  },
  loadProjects() {
    if (!getToken()) {
      this.setData({ projects: [], selectedProjects: [], projectText: '全部项目', projectMessage: '请先登录后再加载项目' })
      return Promise.resolve()
    }
    this.setData({ projectMessage: '项目列表加载中…' })
    return request('/config/fields', { query: { scope: 1 } }).then((data) => {
      this.setProjectOptions(Array.isArray(data && data.projects) ? data.projects : [])
    }).catch(() => request('/archives/projects', { query: {} }).then((data) => {
      this.setProjectOptions(Array.isArray(data) ? data : [])
    }).catch((err) => {
      this.setData({ projects: [], selectedProjects: [], projectText: '全部项目', projectMessage: `项目列表加载失败：${err.message}` })
    }))
  },
  setProjectOptions(list) {
    const login = app.globalData.loginProject || ''
    const selected = login ? [login] : []
    const projects = list.map((item) => ({
      code: item.code,
      label: item.name || item.code,
      checked: selected.includes(item.code),
    }))
    this.setData({
      projects,
      projectDrafts: projects.map((item) => ({ ...item })),
      allDraftChecked: !selected.length,
      selectedProjects: selected,
      projectText: this.projectLabelOf(selected),
      projectMessage: list.length ? `已加载 ${list.length} 个项目，默认 ${this.projectLabelOf(selected)}` : '当前账号无可见项目',
    })
  },
  projectLabelOf(codes) {
    if (!codes.length) return '全部项目'
    return codes.map((code) => {
      const item = this.data.projects.find((p) => p.code === code)
      return item ? item.label : code
    }).join('、')
  },
  setSelectedProjects(codes) {
    const projects = this.data.projects.map((item) => ({ ...item, checked: codes.includes(item.code) }))
    this.setData({
      projects,
      projectDrafts: projects.map((item) => ({ ...item })),
      allDraftChecked: !codes.length,
      selectedProjects: codes,
      projectText: this.projectLabelOf(codes),
    })
  },
  openProjectPicker() {
    const drafts = this.data.projects.map((item) => ({ ...item }))
    this.setData({
      projectDrafts: drafts,
      allDraftChecked: !drafts.some((item) => item.checked),
      projectPickerOpen: true,
    })
  },
  toggleProjectDraft(e) {
    const code = e.currentTarget.dataset.code
    if (!code) return
    const drafts = this.data.projectDrafts.map((item) => (
      item.code === code ? { ...item, checked: !item.checked } : { ...item }
    ))
    this.setData({ projectDrafts: drafts, allDraftChecked: !drafts.some((item) => item.checked) })
  },
  toggleAllDraft() {
    const drafts = this.data.projectDrafts.map((item) => ({ ...item, checked: false }))
    this.setData({ projectDrafts: drafts, allDraftChecked: true })
  },
  cancelProjectPicker() { this.setData({ projectPickerOpen: false }) },
  noop() {},
  confirmProjectPicker() {
    const codes = this.data.allDraftChecked
      ? []
      : this.data.projectDrafts.filter((item) => item.checked).map((item) => item.code)
    this.setData({ projectPickerOpen: false })
    this.setSelectedProjects(codes)
    this.applyDefaultRange().then(() => this.loadMatrix())
  },
  applyDefaultRange() {
    if (!getToken()) return Promise.resolve()
    const query = this.data.selectedProjects.length ? { project: this.data.selectedProjects.join(',') } : {}
    return request('/project-plans', { query }).then((data) => {
      const plans = Array.isArray(data) ? data : []
      const starts = plans.map((p) => p.start_date).filter(Boolean).sort()
      const ends = plans.map((p) => p.end_date).filter(Boolean).sort()
      this.setData({
        from: starts[0] || todayStr(),
        to: ends[ends.length - 1] || todayStr(),
      })
    }).catch((err) => {
      this.setData({ message: `计划日期读取失败，保留当前周期：${err.message}` })
    })
  },
  onFrom(e) { this.setData({ from: e.detail.value }) },
  onTo(e) { this.setData({ to: e.detail.value }) },
  onGranularity(e) {
    const index = Number(e.detail.value)
    this.setData({ granularityIndex: index, granularity: GRANULARITIES[index].code })
    this.loadMatrix()
  },
  onDimension(e) {
    const index = Number(e.detail.value)
    this.setData({ dimensionIndex: index, dimension: DIMENSIONS[index].code })
    this.loadMatrix()
  },
  loadMatrix() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    const { from, to, granularity, dimension, selectedProjects } = this.data
    if (!from || !to) { this.setData({ message: '请选择开始和结束日期' }); return }
    if (from > to) { this.setData({ message: '开始日期不能晚于结束日期' }); return }
    this.setData({ message: '负载矩阵加载中…' })
    const query = { from, to, granularity, dimension }
    if (selectedProjects.length) query.project = selectedProjects.join(',')
    request('/stats/load-matrix', { query }).then((data) => {
      const matrix = (data && data.matrix) || {}
      const persons = (data && data.persons) || Object.keys(matrix)
      const cols = (data && data.cols) || []
      const rowTotals = (data && data.rowTotals) || {}
      const colTotals = (data && data.colTotals) || {}
      const colCapacity = (data && data.colCapacity) || {}
      const colCapacityDays = (data && data.colCapacityDays) || {}
      const displayCols = cols.map((col) => {
        const hours = colCapacity[col] || 0
        const days = colCapacityDays[col] || 0
        return {
          key: col,
          label: granularity === 'week' ? `${col} 起` : col,
          sub: hours || days ? `${fmtHours(hours)}h/${days || 0}天` : '',
          total: fmtHours(colTotals[col] || 0),
        }
      })
      const rows = persons.map((person) => ({
        person,
        total: fmtHours(rowTotals[person] || 0),
        cells: cols.map((col) => {
          const cell = matrix[person] && matrix[person][col]
          return { col, cls: cellClass(cell), text: cellText(cell) }
        }),
      }))
      this.setData({
        rows,
        displayCols,
        grandTotal: fmtHours((data && data.grandTotal) || 0),
        message: `项目 ${this.data.projectText} · 人员 ${persons.length} · 周期 ${cols.length} · 已加载`,
      })
    }).catch((err) => {
      this.setData({ message: `矩阵加载失败：${err.message}` })
    })
  },
})
