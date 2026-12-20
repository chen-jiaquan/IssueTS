const { request, getToken } = require('../../utils/api')
const app = getApp()

Page({
  data: { list: [], total: 0, q: '', message: '', hasToken: false },
  onShow() {
    this.setData({ hasToken: !!getToken() })
    this.loadIssues()
  },
  onQ(e) { this.setData({ q: e.detail.value }) },
  loadIssues() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    request('/issues', {
      query: { project: app.globalData.loginProject, q: this.data.q, page: 1, pageSize: 20 },
    }).then((data) => {
      this.setData({
        list: (data && data.list) || [],
        total: (data && data.total) || 0,
        message: '已加载',
      })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  openIssue(e) {
    const seq = e.currentTarget.dataset.seq
    wx.showModal({ title: `问题 #${seq}`, content: '详情链路将在后续阶段补齐', showCancel: false })
  },
})
