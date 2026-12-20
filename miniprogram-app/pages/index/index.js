const { request, getToken } = require('../../utils/api')
const app = getApp()

Page({
  data: {
    summary: { issueTotal: 0, overdueCount: 0 },
    alerts: [],
    hasToken: false,
    loginProject: '',
    apiBase: '',
    message: '',
  },
  onShow() {
    this.setData({
      hasToken: !!getToken(),
      loginProject: app.globalData.loginProject || '',
      apiBase: app.globalData.apiBase,
    })
    this.loadAll()
  },
  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' })
  },
  loadAll() {
    if (!getToken()) {
      this.setData({ message: '请先登录' })
      return
    }
    this.setData({ message: '加载中…' })
    const query = { project: app.globalData.loginProject }
    Promise.all([
      request('/home/summary', { query }),
      request('/home/alerts', { query }),
    ]).then(([summary, alerts]) => {
      this.setData({
        summary: summary || { issueTotal: 0, overdueCount: 0 },
        alerts: Array.isArray(alerts) ? alerts : [],
        message: '数据已刷新',
      })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
})
