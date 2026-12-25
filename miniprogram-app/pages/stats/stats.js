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
const FILTER_TITLES = {
  project: '项目（多选，留空为全部）',
  stage: '阶段（跟随项目过滤）',
  status: '状态（默认未开始 / 进行中）',
}

function colLabel(col, granularity) {
  if (col === '（空）') return col
  if (granularity === 'month') return `${col}月`
  if (granularity === 'week') return `${String(col).slice(5)}周`
  return String(col).slice(5)
}

function labelText(options, selected, allLabel) {
  if (!selected.length) return allLabel
  const labels = options.filter((o) => selected.includes(o.value)).map((o) => o.label)
  if (!labels.length) return allLabel
  return labels.length > 2 ? `${labels[0]}、${labels[1]} 等 ${labels.length} 项` : labels.join('、')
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
    selectedProjects: [],
    stageDicts: [],
    selectedStages: [],
    statuses: [],
    selectedStatuses: ['未开始', '进行中'],
    projectText: '全部项目',
    stageText: '全部阶段',
    statusText: '全部状态',
    filterPickerOpen: false,
    filterKind: '',
    filterTitle: '',
    filterDrafts: [],
    filterAllChecked: true,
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
        selectedProjects,
        stageDicts: stages,
        statuses: statuses.map((d) => ({ value: d.value, label: d.label || d.value })),
      })
      this.refreshStageOptions()
      this.loadPivot()
    }).catch((err) => {
      this.setData({ message: `过滤项加载失败：${err.message}` })
      this.loadPivot()
    })
  },
  allowedStages() {
    const selected = this.data.selectedProjects
    return (this.data.stageDicts || []).filter((d) => !d.project_code || (selected.length && selected.includes(d.project_code)))
  },
  refreshStageOptions() {
    const allowed = this.allowedStages()
    const current = this.data.selectedStages.filter((v) => allowed.some((d) => d.value === v))
    this.setData({ selectedStages: current })
    this.updateTexts()
  },
  updateTexts() {
    const projectOptions = this.data.projects.map((p) => ({ value: p.code, label: p.label }))
    const stageOptions = this.allowedStages().map((d) => ({ value: d.value, label: d.label || d.value }))
    this.setData({
      projectText: labelText(projectOptions, this.data.selectedProjects, '全部项目'),
      stageText: labelText(stageOptions, this.data.selectedStages, '全部阶段'),
      statusText: labelText(this.data.statuses, this.data.selectedStatuses, '全部状态'),
    })
  },
  filterOptionsOf(kind) {
    if (kind === 'project') return this.data.projects.map((p) => ({ value: p.code, label: p.label }))
    if (kind === 'stage') return this.allowedStages().map((d) => ({ value: d.value, label: d.label || d.value }))
    if (kind === 'status') return (this.data.statuses || []).slice()
    return []
  },
  selectedOf(kind) {
    if (kind === 'project') return this.data.selectedProjects
    if (kind === 'stage') return this.data.selectedStages
    if (kind === 'status') return this.data.selectedStatuses
    return []
  },
  openFilterPicker(e) {
    const kind = e.currentTarget.dataset.kind
    const options = this.filterOptionsOf(kind)
    const selected = this.selectedOf(kind)
    const drafts = options.map((o) => ({ value: o.value, label: o.label, checked: selected.includes(o.value) }))
    this.setData({
      filterKind: kind,
      filterTitle: FILTER_TITLES[kind] || '筛选',
      filterDrafts: drafts,
      filterAllChecked: !drafts.some((d) => d.checked),
      filterPickerOpen: true,
    })
  },
  toggleFilterDraft(e) {
    const value = e.currentTarget.dataset.value
    const drafts = this.data.filterDrafts.map((d) => (d.value === value ? { ...d, checked: !d.checked } : { ...d }))
    this.setData({ filterDrafts: drafts, filterAllChecked: !drafts.some((d) => d.checked) })
  },
  toggleAllFilterDraft() {
    const drafts = this.data.filterDrafts.map((d) => ({ ...d, checked: false }))
    this.setData({ filterDrafts: drafts, filterAllChecked: true })
  },
  cancelFilterPicker() { this.setData({ filterPickerOpen: false }) },
  noop() {},
  confirmFilterPicker() {
    const kind = this.data.filterKind
    const selected = this.data.filterAllChecked
      ? []
      : this.data.filterDrafts.filter((d) => d.checked).map((d) => d.value)
    const patch = { filterPickerOpen: false }
    if (kind === 'project') patch.selectedProjects = selected
    else if (kind === 'stage') patch.selectedStages = selected
    else if (kind === 'status') patch.selectedStatuses = selected
    this.setData(patch)
    if (kind === 'project') this.refreshStageOptions()
    else this.updateTexts()
    this.loadPivot()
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
