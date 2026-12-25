const { request, clearAuth } = require('../../utils/api')
const { THEME_OPTIONS, readTheme, applyTheme } = require('../../utils/theme')
const app = getApp()

Page({
  data: {
    user: null,
    message: '',
    apiBase: '',
    loginProject: '',
    themeOptions: THEME_OPTIONS,
    theme: readTheme(),
  },
  onShow() {
    this.setData({
      user: app.globalData.user,
      apiBase: app.globalData.apiBase,
      loginProject: app.globalData.loginProject || '',
      theme: app.globalData.theme || readTheme(),
    })
  },
  chooseTheme(e) {
    const key = e.currentTarget.dataset.key
    const applied = applyTheme(key)
    const hit = THEME_OPTIONS.find((o) => o.key === applied)
    app.globalData.theme = applied
    this.setData({ theme: applied, message: `主题已切换：${hit ? hit.label : applied}` })
  },
  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' })
  },
  goStats() { wx.navigateTo({ url: '/pages/stats/stats' }) },
  goMore() { wx.navigateTo({ url: '/pages/more/more' }) },
  onApiBase(e) { this.setData({ apiBase: e.detail.value }) },
  saveApiBase() {
    const base = this.data.apiBase.trim().replace(/\/$/, '')
    if (!base) { this.setData({ message: 'API 基址不能为空' }); return }
    app.globalData.apiBase = base
    wx.setStorageSync('api_base', base)
    this.setData({ apiBase: base, message: `基址已保存：${base}` })
  },
  loadMe() {
    request('/auth/me', { query: { project: app.globalData.loginProject } }).then((data) => {
      this.setData({ user: data || null, message: '用户信息已刷新' })
      app.globalData.user = data || null
      wx.setStorageSync('user', data || null)
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  doLogout() {
    request('/auth/logout', { method: 'POST', data: {} }).catch(() => {}).then(() => {
      clearAuth()
      this.setData({ user: null, message: '已退出登录' })
      wx.showToast({ title: '已退出登录', icon: 'success' })
    })
  },
})
