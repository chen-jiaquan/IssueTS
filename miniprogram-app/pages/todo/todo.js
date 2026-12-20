const { request, getToken } = require('../../utils/api')
const app = getApp()

const ALL = { code: '', label: '全部' }

Page({
  data: {
    todos: [],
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
      this.setData({ todos: Array.isArray(data) ? data : [], message: '已加载' })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
})
