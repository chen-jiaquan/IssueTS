const { request, getToken } = require('../../utils/api')
const app = getApp()

const PERSON_FIELDS = [
  { key: 'owner', label: '负责人' },
  { key: 'developer', label: '开发人员' },
  { key: 'reporter', label: '提交人' },
]
const TIME_FIELDS = [
  { key: 'planEnd', label: '预计完成' },
  { key: 'resolvedAt', label: '实际完成' },
  { key: 'reportedAt', label: '提出日期' },
]
const GRANULARITIES = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
]

function colLabel(col, granularity) {
  if (col === '（空）') return col
  if (granularity === 'month') return `${col}月`
  if (granularity === 'week') return `${String(col).slice(5)}周`
  return String(col).slice(5)
}

Page({
  data: {
    personFields: PERSON_FIELDS,
    timeFields: TIME_FIELDS,
    granularities: GRANULARITIES,
    personFieldIndex: 0,
    timeIndex: 0,
    granularityIndex: 2,
    projects: [],
    projectChips: [],
    selectedProjects: [],
    stageDicts: [],
    stageChips: [],
    selectedStages: [],
    statusChips: [],
    selectedStatuses: ['未开始', '进行中'],
    dateFrom: '',
    dateTo: '',
    colTotals: [],
    tableRows: [],
    grandTotal: 0,
    message: '',
    hasToken: false,
  },
  onShow() {
    this.setData({ hasToken: !!getToken() })
    this.loadMeta()
    this.loadPivot()
  },
  loadMeta() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    request('/config/fields', { query: { scope: 1 } }).then((data) => {
      const projects = (data && data.projects) || []
      const stages = (data && data.dicts && data.dicts.stage) || []
      const statuses = (data && data.dicts && data.dicts.status) || []
      const loginProject = (app && app.globalData && app.globalData.loginProject) || ''
      const selectedProjects = loginProject && projects.some((p) => p.code === loginProject) ? [loginProject] : []
      this.setData({
        projects: projects.map((p) => ({ code: p.code, label: p.name || p.code })),
        projectChips: projects.map((p) => ({
          code: p.code, label: p.name || p.code, active: selectedProjects.includes(p.code),
        })),
        selectedProjects,
        stageDicts: stages,
        statusChips: statuses.map((d) => ({ value: d.value, label: d.label || d.value, active: this.data.selectedStatuses.includes(d.value) })),
      })
      this.refreshStageChips(stages)
      this.loadPivot()
    }).catch((err) => {
      this.setData({ message: `过滤项加载失败：${err.message}` })
      this.loadPivot()
    })
  },
  refreshStageChips(stages) {
    const source = stages || this.data.stageDicts || []
    const selected = this.data.selectedProjects
    const allowed = source.filter((d) => !d.project_code || (selected.length && selected.includes(d.project_code)))
    const current = this.data.selectedStages.filter((v) => allowed.some((d) => d.value === v))
    this.setData({
      stageChips: allowed.map((d) => ({ value: d.value, label: d.label || d.value, active: current.includes(d.value) })),
      selectedStages: current,
    })
  },
  onPersonField(e) {
    this.setData({ personFieldIndex: Number(e.detail.value) })
    this.loadPivot()
  },
  onTimeField(e) {
    this.setData({ timeIndex: Number(e.detail.value) })
    this.loadPivot()
  },
  onGranularity(e) {
    this.setData({ granularityIndex: Number(e.detail.value) })
    this.loadPivot()
  },
  toggleProject(e) {
    const code = e.currentTarget.dataset.code
    const selected = this.data.selectedProjects.slice()
    const index = selected.indexOf(code)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(code)
    this.setData({
      selectedProjects: selected,
      projectChips: this.data.projectChips.map((item) => Object.assign({}, item, { active: selected.includes(item.code) })),
    })
    this.refreshStageChips()
    this.loadPivot()
  },
  toggleStage(e) {
    const value = e.currentTarget.dataset.value
    const selected = this.data.selectedStages.slice()
    const index = selected.indexOf(value)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(value)
    this.setData({
      selectedStages: selected,
      stageChips: this.data.stageChips.map((item) => Object.assign({}, item, { active: selected.includes(item.value) })),
    })
    this.loadPivot()
  },
  toggleStatus(e) {
    const value = e.currentTarget.dataset.value
    const selected = this.data.selectedStatuses.slice()
    const index = selected.indexOf(value)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(value)
    this.setData({
      selectedStatuses: selected,
      statusChips: this.data.statusChips.map((item) => Object.assign({}, item, { active: selected.includes(item.value) })),
    })
    this.loadPivot()
  },
  onDateFrom(e) { this.setData({ dateFrom: e.detail.value }); this.loadPivot() },
  onDateTo(e) { this.setData({ dateTo: e.detail.value }); this.loadPivot() },
  loadPivot() {
    if (!getToken()) return
    const query = {
      dim: 'owner',
      personField: PERSON_FIELDS[this.data.personFieldIndex].key,
      timeField: TIME_FIELDS[this.data.timeIndex].key,
      granularity: GRANULARITIES[this.data.granularityIndex].key,
    }
    if (this.data.selectedProjects.length) query.project = this.data.selectedProjects.join(',')
    if (this.data.selectedStages.length) query.stage = this.data.selectedStages.join(',')
    if (this.data.selectedStatuses.length) query.status = this.data.selectedStatuses.join(',')
    if (this.data.dateFrom) query.dateFrom = this.data.dateFrom
    if (this.data.dateTo) query.dateTo = this.data.dateTo
    this.setData({ message: '统计加载中…' })
    request('/stats/pivot', { query }).then((data) => {
      const matrix = (data && data.matrix) || {}
      const cols = (data && data.cols) || []
      const rows = (data && data.rows) || []
      const granularity = query.granularity
      const tableRows = rows.map((row) => ({
        label: row,
        cells: cols.map((col) => ({
          label: colLabel(col, granularity),
          value: (matrix[row] && matrix[row][col]) || 0,
        })),
        total: (data && data.rowTotals && data.rowTotals[row]) || 0,
      }))
      this.setData({
        tableRows,
        colTotals: Object.keys((data && data.colTotals) || {}).map((key) => ({ key: colLabel(key, granularity), value: data.colTotals[key] })),
        grandTotal: (data && data.grandTotal) || 0,
        message: `负责人统计 ${rows.length} 行 × ${cols.length} 列 · 合计 ${(data && data.grandTotal) || 0}`,
      })
    }).catch((err) => {
      this.setData({ message: `统计加载失败：${err.message}` })
    })
  },
  onCell(e) {
    const { row, col, value } = e.currentTarget.dataset
    wx.showModal({
      title: '统计明细',
      content: `${row} × ${col}\n数量：${value}`,
      showCancel: false,
    })
  },
})
