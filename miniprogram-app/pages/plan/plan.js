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
function fmtDate(v) {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  return dateOf(d)
}
function hasPerm(code) {
  const user = app.globalData.user || {}
  if (user.role_code === 'R01' || user.role === '管理员') return true
  const perms = Array.isArray(user.perms) ? user.perms : []
  const raw = user.button_permissions
  const buttons = Array.isArray(raw) ? raw : Object.keys(raw || {}).filter((key) => !!raw[key])
  return perms.includes(code) || buttons.includes(code)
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
    canEditPlan: false,
    planEditOpen: false,
    planEditLoading: false,
    planEditMessage: '',
    planEditOriginal: null,
    planEditForm: {
      id: '', project: '', seq_no: '', title: '', owner: '', owner_code: '', status: '未开始',
      start_date: '', end_date: '', hours: 0, man_days: 0, completion_rate: 0, note: '',
      meeting_board: false,
    },
  },
  onLoad() {
    this.setData({ from: todayStr(), to: todayStr() })
  },
  onShow() {
    this.setData({ hasToken: !!getToken(), canEditPlan: hasPerm('PLAN_SAVE') })
    const focus = app.globalData.focus
    if (focus && focus.kind === 'plan') {
      app.globalData.focus = null
      if (focus.mode === 'edit') this.openPlanEdit(focus.id)
      else wx.showToast({ title: '计划页已改为人员负载视图', icon: 'none' })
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
  fillPlanEditForm(plan) {
    this.setData({
      planEditOriginal: plan,
      planEditLoading: false,
      planEditMessage: '',
      planEditForm: {
        id: plan.id,
        project: plan.project || '',
        seq_no: plan.seq_no || '',
        title: plan.title || '',
        owner: plan.owner || '',
        owner_code: plan.owner_code || '',
        status: plan.status || '未开始',
        start_date: fmtDate(plan.start_date),
        end_date: fmtDate(plan.end_date),
        hours: Number(plan.hours) || 0,
        man_days: Number(plan.man_days) || 0,
        completion_rate: Number(plan.completion_rate) || 0,
        note: plan.note || '',
        meeting_board: !!plan.meeting_board,
      },
    })
  },
  openPlanEdit(id) {
    if (!getToken()) { wx.showToast({ title: '请先登录', icon: 'none' }); return }
    if (!hasPerm('PLAN_SAVE')) { wx.showToast({ title: '无计划编辑权限', icon: 'none' }); return }
    this.setData({
      planEditOpen: true,
      planEditLoading: true,
      planEditMessage: '计划详情加载中…',
      planEditOriginal: null,
    })
    const findPlan = (data) => (Array.isArray(data) ? data : []).find((item) => String(item.id) === String(id))
    const query = this.data.selectedProjects.length ? { project: this.data.selectedProjects.join(',') } : {}
    request('/project-plans', { query }).then((data) => {
      const found = findPlan(data)
      if (found) return found
      return request('/project-plans', { query: {} }).then((all) => findPlan(all))
    }).then((plan) => {
      if (!plan) {
        this.setData({ planEditLoading: false, planEditMessage: '未找到该计划，可能无权限或已被删除' })
        return
      }
      this.fillPlanEditForm(plan)
    }).catch((err) => {
      this.setData({ planEditLoading: false, planEditMessage: `计划详情加载失败：${err.message}` })
    })
  },
  closePlanEdit() {
    this.setData({ planEditOpen: false, planEditLoading: false, planEditMessage: '', planEditOriginal: null })
  },
  onPlanEditInput(e) {
    const key = e.currentTarget.dataset.key
    if (!key) return
    this.setData({ [`planEditForm.${key}`]: e.detail.value })
  },
  onPlanEditToggle(e) {
    const key = e.currentTarget.dataset.key
    if (!key) return
    this.setData({ [`planEditForm.${key}`]: !!e.detail.value })
  },
  savePlanEdit() {
    const form = this.data.planEditForm
    if (!form.title || !String(form.title).trim()) {
      this.setData({ planEditMessage: '计划名称必填' })
      return
    }
    if (!form.project) {
      this.setData({ planEditMessage: '项目必填' })
      return
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      this.setData({ planEditMessage: '结束日期不能早于开始日期' })
      return
    }
    const original = this.data.planEditOriginal || {}
    const payload = Object.assign({}, original, {
      id: form.id,
      project: form.project,
      seq_no: form.seq_no,
      title: String(form.title).trim(),
      owner: form.owner || '',
      owner_code: form.owner_code || '',
      status: form.status || '未开始',
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      hours: Number(form.hours) || 0,
      man_days: Number(form.man_days) || 0,
      completion_rate: Number(form.completion_rate) || 0,
      note: form.note || '',
      meeting_board: !!form.meeting_board,
    })
    if (payload.parent_id === '__root__') payload.parent_id = null
    if (Array.isArray(payload.predecessor)) payload.predecessor = payload.predecessor.join(',')
    this.setData({ planEditMessage: '保存中…' })
    request(`/project-plans/${form.id}`, { method: 'PUT', data: payload }).then(() => {
      this.closePlanEdit()
      wx.showToast({ title: '已保存', icon: 'success' })
      this.refresh()
    }).catch((err) => {
      this.setData({ planEditMessage: `保存失败：${err.message}` })
    })
  },
})
