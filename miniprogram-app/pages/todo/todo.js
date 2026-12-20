const { request, getToken } = require('../../utils/api')
const app = getApp()

Page({
  data: { todos: [], owner: '', project: '', message: '', hasToken: false },
  onShow() {
    this.setData({ hasToken: !!getToken(), project: app.globalData.loginProject || '' })
    this.loadTodos()
  },
  onOwner(e) { this.setData({ owner: e.detail.value }) },
  onProject(e) { this.setData({ project: e.detail.value }) },
  loadTodos() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    request('/todos/aggregate', {
      query: { project: this.data.project, owner: this.data.owner },
    }).then((data) => {
      this.setData({ todos: Array.isArray(data) ? data : [], message: '已加载' })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
})
