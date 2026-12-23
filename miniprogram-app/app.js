// App 全局态：API 基址默认指向本机 dev 后端；真机调试前改为已备案的 HTTPS 域名。
// 本机开发者工具模拟器可勾选“不校验合法域名”直接用 127.0.0.1:3000。
const { readTheme, applyTheme } = require('./utils/theme')

App({
  globalData: {
    apiBase: 'http://127.0.0.1:3000/api',
    accessToken: '',
    loginProject: '',
    loginCompany: '',
    user: null,
    theme: 'ocean',
  },
  onLaunch() {
    const base = wx.getStorageSync('api_base')
    if (base) this.globalData.apiBase = base
    const token = wx.getStorageSync('access_token')
    const project = wx.getStorageSync('login_project')
    const company = wx.getStorageSync('login_company')
    const user = wx.getStorageSync('user')
    if (token) this.globalData.accessToken = token
    if (project) this.globalData.loginProject = project
    if (company) this.globalData.loginCompany = company
    if (user) this.globalData.user = user
    this.globalData.theme = readTheme()
    applyTheme(this.globalData.theme)
  },
})
