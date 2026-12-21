const { request, getToken } = require('../../utils/api')
const app = getApp()

const ALL = { code: '', label: '全部' }
const PAGE_SIZE = 10
const TABS = ['全部', '问题', '计划', '手工']
const PRIORITY_OPTIONS = [
  { value: 'C', label: 'C 关键' },
  { value: 'H', label: 'H 高' },
  { value: 'M', label: 'M 中' },
  { value: 'L', label: 'L 低' },
]
const TYPE_OPTIONS = ['问题', '计划', '手工'].map((v) => ({ value: v, label: v }))

function hasPerm(code) {
  const user = app.globalData.user || {}
  if (user.role_code === 'R01' || user.role === '管理员') return true
  const perms = Array.isArray(user.perms) ? user.perms : []
  const raw = user.button_permissions
  const buttons = Array.isArray(raw) ? raw : Object.keys(raw || {}).filter((key) => !!raw[key])
  return perms.includes(code) || buttons.includes(code)
}

function fmtDate(v) {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function today() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function typeOf(row) {
  return row.type === '问题' || row.type === '计划' ? row.type : '手工'
}
function projectsOf(row) {
  if (Array.isArray(row.projects)) return row.projects.map(String)
  return row.project ? [String(row.project)] : []
}

Page({
  data: {
    todos: [],
    visibleTodos: [],
    manualTodos: [],
    expanded: false,
    moreLabel: '',
    owners: [ALL],
    projects: [ALL],
    ownerIndex: 0,
    projectIndex: 0,
    tabs: TABS,
    activeTab: '全部',
    counts: { 全部: 0, 问题: 0, 计划: 0, 手工: 0 },
    message: '',
    optionMessage: '',
    hasToken: false,
    canEditTodo: false,
    formOpen: false,
    formMode: '',
    editingId: null,
    formText: '',
    formProjects: [],
    projectChips: [],
    formOwners: [{ value: '', label: '未分配' }],
    formOwnerIndex: 0,
    formStart: '',
    formType: '手工',
    formTypeIndex: 2,
    typeOptions: TYPE_OPTIONS,
    formDue: '',
    formPrio: 'M',
    formPrioIndex: 2,
    prioOptions: PRIORITY_OPTIONS,
    formDone: false,
    formMeeting: false,
    formCompleted: '',
    formMessage: '',
  },
  onShow() {
    this.setData({
      hasToken: !!getToken(),
      canEditTodo: hasPerm('DASH_TODO'),
    })
    this.loadOptions()
    this.loadTodos()
  },
  loadOptions() {
    if (!getToken()) {
      this.setData({ optionMessage: '请先登录后再加载筛选项' })
      return
    }
    this.setData({ optionMessage: '筛选项加载中…' })
    Promise.all([
      request('/archives/personnel', { query: {} }).catch(() => []),
      request('/archives/projects', { query: {} }).catch(() => []),
      request('/todos', { query: {} }).catch(() => []),
    ]).then(([persons, projects, manual]) => {
      const owners = [ALL].concat(
        (Array.isArray(persons) ? persons : [])
          .filter((item) => item.enabled !== false)
          .map((item) => ({ code: item.code, label: item.name || item.code })),
      )
      const projectOptions = [ALL].concat(
        (Array.isArray(projects) ? projects : [])
          .map((item) => ({ code: item.code, label: item.name || item.code })),
      )
      const projectIndex = Math.max(0, projectOptions.findIndex((item) => item.code === (app.globalData.loginProject || '')))
      const formOwners = [{ value: '', label: '未分配' }].concat(
        (Array.isArray(persons) ? persons : [])
          .filter((item) => item.enabled !== false)
          .map((item) => ({ value: item.code, label: item.name || item.code })),
      )
      this.setData({
        owners,
        projects: projectOptions,
        projectIndex,
        manualTodos: Array.isArray(manual) ? manual : [],
        formOwners,
        projectChips: projectOptions.filter((item) => item.code).map((item) => ({
          code: item.code, label: item.label, active: false,
        })),
        optionMessage: `负责人 ${owners.length - 1} 人 · 项目 ${projectOptions.length - 1} 个`,
      })
      if (this.data.formOpen) this.syncProjectChips(this.data.formProjects)
    })
  },
  onOwner(e) {
    this.setData({ ownerIndex: Number(e.detail.value) })
    this.loadTodos()
  },
  onProject(e) {
    this.setData({ projectIndex: Number(e.detail.value) })
    this.loadTodos()
  },
  onTab(e) {
    this.setData({ activeTab: e.currentTarget.dataset.tab, expanded: false })
    this.applyRows(this.data.todos)
  },
  selectedOwner() {
    const item = this.data.owners[this.data.ownerIndex]
    return item && item.code ? item.code : ''
  },
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  loadTodos() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const owner = this.selectedOwner()
    const project = this.selectedProject()
    const query = {}
    if (owner) { query.owner = owner; query.owner_code = owner }
    if (project) query.project = project
    request('/todos/aggregate', { query }).then((data) => {
      const list = Array.isArray(data) ? data : []
      this.applyRows(list)
      this.setData({ message: '已加载' })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  applyRows(list) {
    // 与 web 一致：已完成的手工待办不在聚合列表中展示
    const rows = list.filter((row) => !(typeOf(row) === '手工' && !!row.done))
    const counts = { 全部: rows.length, 问题: 0, 计划: 0, 手工: 0 }
    rows.forEach((row) => { counts[typeOf(row)] += 1 })
    const tab = this.data.activeTab
    const filtered = tab === '全部' ? rows : rows.filter((row) => typeOf(row) === tab)
    const expanded = this.data.expanded
    this.setData({
      todos: list,
      counts,
      visibleTodos: expanded ? filtered : filtered.slice(0, PAGE_SIZE),
      expanded,
      moreLabel: filtered.length > PAGE_SIZE ? `详细（还有 ${filtered.length - PAGE_SIZE} 条）` : '',
    })
  },
  toggleExpand() {
    this.setData({ expanded: !this.data.expanded }, () => {
      this.applyRows(this.data.todos)
    })
  },
  viewRecord(e) {
    const row = e.currentTarget.dataset.row
    if (!row) return
    const type = typeOf(row)
    if (type === '问题') {
      const seq = row.seq || row.ref_no || row.id
      if (!seq) { wx.showToast({ title: '该待办缺少问题编号', icon: 'none' }); return }
      app.globalData.focus = { kind: 'issue', id: seq }
      wx.switchTab({ url: '/pages/issues/issues' })
    } else if (type === '计划') {
      const id = row.plan_id || row.ref || row.id
      if (!id) { wx.showToast({ title: '该待办缺少计划编号', icon: 'none' }); return }
      app.globalData.focus = { kind: 'plan', id }
      wx.switchTab({ url: '/pages/plan/plan' })
    } else {
      const projects = projectsOf(row).join('、')
      wx.showModal({
        title: '手工待办',
        content: `${row.title || row.text || '未命名待办'}\n负责人：${row.owner || '未分配'}\n截止：${fmtDate(row.due || row.due_date) || '—'}\n项目：${projects || '全员'}`,
        showCancel: false,
      })
    }
  },
  syncProjectChips(codes) {
    const selected = Array.isArray(codes) ? codes.map(String) : []
    this.setData({
      formProjects: selected,
      projectChips: this.data.projectChips.map((item) => Object.assign({}, item, { active: selected.includes(item.code) })),
    })
  },
  toggleProject(e) {
    const code = e.currentTarget.dataset.code
    const selected = this.data.formProjects.slice()
    const index = selected.indexOf(code)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(code)
    this.syncProjectChips(selected)
  },
  ownerNameOf(code) {
    const item = this.data.formOwners.find((o) => o.value === code)
    return item ? item.label : ''
  },
  ownerCodeOf(name) {
    const item = this.data.formOwners.find((o) => o.value && (o.label === name || o.value === name))
    return item ? item.value : ''
  },
  fillForm(row) {
    const projects = projectsOf(row)
    const ownerCode = row.owner_code || this.ownerCodeOf(row.owner)
    const ownerIndex = Math.max(0, this.data.formOwners.findIndex((o) => o.value === ownerCode))
    const type = row.type || '手工'
    const prio = row.prio || 'M'
    this.setData({
      formText: row.text || row.title || '',
      formStart: fmtDate(row.start_date),
      formDue: fmtDate(row.due || row.due_date),
      formType: type,
      formTypeIndex: Math.max(0, TYPE_OPTIONS.findIndex((o) => o.value === type)),
      formPrio: prio,
      formPrioIndex: Math.max(0, PRIORITY_OPTIONS.findIndex((o) => o.value === prio)),
      formOwnerCode: ownerCode,
      formOwnerIndex: ownerIndex,
      formDone: !!row.done,
      formMeeting: !!row.meeting_board,
      formCompleted: fmtDate(row.completed_at),
      formMessage: '',
    })
    this.syncProjectChips(projects)
  },
  openCreate() {
    if (!this.data.canEditTodo) { wx.showToast({ title: '无待办编辑权限', icon: 'none' }); return }
    this.setData({
      formOpen: true,
      formMode: 'create',
      editingId: null,
      formText: '',
      formStart: '',
      formDue: today(),
      formType: '手工',
      formTypeIndex: 2,
      formPrio: 'M',
      formPrioIndex: 2,
      formOwnerCode: '',
      formOwnerIndex: 0,
      formDone: false,
      formMeeting: false,
      formCompleted: '',
      formMessage: '',
    })
    const project = this.selectedProject()
    this.syncProjectChips(project ? [project] : [])
  },
  openEdit(e) {
    if (!this.data.canEditTodo) { wx.showToast({ title: '无待办编辑权限', icon: 'none' }); return }
    const row = e.currentTarget.dataset.row
    if (!row || typeOf(row) !== '手工') { wx.showToast({ title: '仅手工待办可编辑', icon: 'none' }); return }
    const id = row.id || row.ref
    const found = this.data.manualTodos.find((t) => String(t.id) === String(id)) || row
    this.setData({ formOpen: true, formMode: 'edit', editingId: id || null })
    this.fillForm(found)
  },
  closeForm() {
    this.setData({ formOpen: false, formMode: '', editingId: null, formMessage: '' })
  },
  onFormText(e) { this.setData({ formText: e.detail.value }) },
  onFormStart(e) { this.setData({ formStart: e.detail.value }) },
  onFormDue(e) { this.setData({ formDue: e.detail.value }) },
  onFormOwner(e) {
    const index = Number(e.detail.value)
    const item = this.data.formOwners[index]
    this.setData({ formOwnerIndex: index, formOwnerCode: item ? item.value : '' })
  },
  onFormType(e) {
    const index = Number(e.detail.value)
    this.setData({ formTypeIndex: index, formType: TYPE_OPTIONS[index].value })
  },
  onFormPrio(e) {
    const index = Number(e.detail.value)
    this.setData({ formPrioIndex: index, formPrio: PRIORITY_OPTIONS[index].value })
  },
  onFormDone(e) { this.setData({ formDone: !!e.detail.value }) },
  onFormMeeting(e) { this.setData({ formMeeting: !!e.detail.value }) },
  saveForm() {
    const text = String(this.data.formText || '').trim()
    if (!text) { this.setData({ formMessage: '待办内容必填' }); return }
    if (this.data.formMode === 'create' && !this.data.formProjects.length) {
      this.setData({ formMessage: '项目必填' })
      return
    }
    const code = this.data.formOwnerCode || ''
    const payload = {
      text,
      projects: this.data.formProjects,
      owner_code: code,
      owner: code ? this.ownerNameOf(code) : '',
      start_date: this.data.formStart || null,
      due: this.data.formDue || null,
      prio: this.data.formPrio,
      type: this.data.formType,
      done: !!this.data.formDone,
      meeting_board: !!this.data.formMeeting,
    }
    const editingId = this.data.editingId
    this.setData({ formMessage: '保存中…' })
    const task = editingId
      ? request(`/todos/${editingId}`, { method: 'PUT', data: payload })
      : request('/todos', { method: 'POST', data: payload })
    task.then(() => {
      this.closeForm()
      wx.showToast({ title: editingId ? '已保存' : '新增成功', icon: 'success' })
      this.loadOptions()
      this.loadTodos()
    }).catch((err) => {
      this.setData({ formMessage: `保存失败：${err.message}` })
    })
  },
  deleteRow(e) {
    if (!this.data.canEditTodo) { wx.showToast({ title: '无待办编辑权限', icon: 'none' }); return }
    const row = e.currentTarget.dataset.row
    if (!row || typeOf(row) !== '手工') return
    const id = row.id || row.ref
    if (!id) { wx.showToast({ title: '该待办缺少编号，无法删除', icon: 'none' }); return }
    wx.showModal({
      title: '删除待办',
      content: `确认删除「${row.text || row.title || '未命名待办'}」？`,
      success: (res) => {
        if (!res.confirm) return
        request(`/todos/${id}`, { method: 'DELETE' }).then(() => {
          wx.showToast({ title: '已删除', icon: 'success' })
          this.loadOptions()
          this.loadTodos()
        }).catch((err) => {
          this.setData({ message: `删除失败：${err.message}` })
        })
      },
    })
  },
})
