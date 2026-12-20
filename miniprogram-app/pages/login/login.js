const { request, saveAuth } = require('../../utils/api')
const app = getApp()

Page({
  data: {
    username: '', password: '', project: '',
    apiBase: app.globalData.apiBase,
    loading: false, message: '',
  },
  onLoad() {
    const base = wx.getStorageSync('api_base')
    if (base) {
      app.globalData.apiBase = base
      this.setData({ apiBase: base })
    }
  },
  onUsername(e) { this.setData({ username: e.detail.value }) },
  onPassword(e) { this.setData({ password: e.detail.value }) },
  onProject(e) { this.setData({ project: e.detail.value }) },
  onApiBase(e) { this.setData({ apiBase: e.detail.value }) },
  saveApiBase() {
    const base = this.data.apiBase.trim().replace(/\/$/, '')
    if (!base) { this.setData({ message: 'API 基址不能为空' }); return }
    app.globalData.apiBase = base
    wx.setStorageSync('api_base', base)
    this.setData({ apiBase: base, message: '基址已保存' })
  },
  doLogin() {
    const { username, password, project } = this.data
    if (!username.trim() || !password) { this.setData({ message: '请填写用户名和密码' }); return }
    this.setData({ loading: true, message: '' })
    request('/auth/login', {
      method: 'POST',
      auth: false,
      data: { username: username.trim(), password, project: project.trim() || null, forceLogout: false },
    }).then((data) => {
      saveAuth(data || {})
      this.setData({ loading: false, message: '登录成功' })
      wx.showToast({ title: '登录成功', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      this.setData({ loading: false, message: `登录失败：${err.message}` })
      if (err.message.includes('其他位置登录')) {
        wx.showModal({
          title: '会话冲突',
          content: '该账号已在其他位置登录，是否强制下线后重试？',
          success: (res) => { if (res.confirm) this.forceLogin() },
        })
      }
    })
  },
  forceLogin() {
    const { username, password, project } = this.data
    this.setData({ loading: true })
    request('/auth/login', {
      method: 'POST',
      auth: false,
      data: { username: username.trim(), password, project: project.trim() || null, forceLogout: true },
    }).then((data) => {
      saveAuth(data || {})
      this.setData({ loading: false, message: '强制下线并登录成功' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      this.setData({ loading: false, message: `重试失败：${err.message}` })
    })
  },
})
