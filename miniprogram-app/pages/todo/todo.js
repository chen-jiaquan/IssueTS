const { request, getToken } = require('../../utils/api')
const app = getApp()

const ALL = { code: '', label: '全部' }
const PAGE_SIZE = 10

Page({
  data: {
    todos: [],
    visibleTodos: [],
    expanded: false,
    moreLabel: '',
    owners: [ALL],
    projects: [ALL],
    ownerIndex: 0,
    projectIndex: 0,
    message: '',
    optionMessage: '',
    hasToken: false,
  },
  onShow() {
    this.setData({ hasToken: !!getToken() })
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
    ]).then(([persons, projects]) => {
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
      this.setData({
        owners,
        projects: projectOptions,
        projectIndex,
        optionMessage: `负责人 ${owners.length - 1} 人 · 项目 ${projectOptions.length - 1} 个`,
      })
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
      this.setData({
        todos: list,
        visibleTodos: list.slice(0, PAGE_SIZE),
        expanded: false,
        moreLabel: list.length > PAGE_SIZE ? `详细（还有 ${list.length - PAGE_SIZE} 条）` : '',
        message: '已加载',
      })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  toggleExpand() {
    const expanded = !this.data.expanded
    this.setData({
      expanded,
      visibleTodos: expanded ? this.data.todos : this.data.todos.slice(0, PAGE_SIZE),
    })
  },
  viewRecord(e) {
    const row = e.currentTarget.dataset.row
    if (!row) return
    const type = row.type || (row.source === 'issue' ? '问题' : row.source === 'plan' ? '计划' : '手工')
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
      const projects = Array.isArray(row.projects) ? row.projects.join('、') : ''
      wx.showModal({
        title: '手工待办',
        content: `${row.title || row.text || '未命名待办'}\n负责人：${row.owner || '未分配'}\n截止：${row.due_date || '—'}\n项目：${projects || '全员'}`,
        showCancel: false,
      })
    }
  },
})
