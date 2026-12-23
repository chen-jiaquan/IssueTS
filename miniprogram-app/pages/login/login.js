const { request, saveAuth } = require('../../utils/api')
const app = getApp()

const ALL = ''
const CREDENTIALS_HINT = '用户名或密码错误，请重新输入'

function isCredentialsError(err) {
  return String(err && err.message || '').includes('用户名或密码错误')
}

// 兼容尚未重启的后端：账号大小写不一致导致“用户名或密码错误”时，用小写回退一次；
// 密码仍由服务端严格校验，成功后回写规范化账号，避免后续登录再次失败。
function requestWithCaseFallback(path, username, password, extra = {}) {
  const trimmed = String(username || '').trim()
  const lower = trimmed.toLowerCase()
  const call = (name) => request(path, {
    method: 'POST',
    auth: false,
    data: Object.assign({ username: name, password }, extra),
  }).then((data) => ({ data, username: name }))
  return call(trimmed).catch((err) => {
    if (lower !== trimmed && String(err.message || '').includes('用户名或密码错误')) {
      return call(lower)
    }
    throw err
  })
}

Page({
  data: {
    username: '', password: '', company: '', project: '',
    companyOptions: [],
    projectOptions: [],
    filteredProjects: [],
    companyIndex: 0,
    projectIndex: 0,
    isAdmin: false,
    optionsLoading: false,
    optionsMessage: '',
    optionsError: false,
    apiBase: app.globalData.apiBase,
    loading: false, message: '', messageError: false,
  },
  onLoad() {
    const base = wx.getStorageSync('api_base')
    if (base) {
      app.globalData.apiBase = base
      this.setData({ apiBase: base })
    }
  },
  scheduleOptions() {
    if (this.optionsTimer) clearTimeout(this.optionsTimer)
    this.optionsTimer = setTimeout(() => this.loadOptions(), 300)
  },
  loadOptions() {
    const username = String(this.data.username || '').trim()
    const password = this.data.password || ''
    if (!username || !password) {
      this.setData({
        company: '', project: '',
        companyOptions: [], projectOptions: [], filteredProjects: [],
        companyIndex: 0, projectIndex: 0, isAdmin: false,
        optionsMessage: '', optionsError: false,
      })
      return
    }
    this.setData({ optionsLoading: true, optionsMessage: '可选项目加载中…', optionsError: false })
    requestWithCaseFallback('/auth/login-projects', username, password).then(({ data, username: resolved }) => {
      if (resolved !== username) this.setData({ username: resolved })
      // 兼容尚未重启的后端：旧接口直接返回项目数组，新接口返回 { is_admin, projects }。
      const payload = data && !Array.isArray(data) ? data : {}
      const list = Array.isArray(payload.projects) ? payload.projects : (Array.isArray(data) ? data : [])
      const isAdmin = !Array.isArray(data) && Boolean(payload.is_admin)
      // 与 web 一致：公司按项目列表顺序去重，项目按所选公司过滤；
      // 普通用户默认自动带出排在最前的项；管理员保持公司与项目为空，按需选择。
      const companyOptions = [...new Set(list.map((p) => String(p.company_name || '').trim()).filter(Boolean))]
      let company = isAdmin ? '' : String(this.data.company || '')
      let project = isAdmin ? '' : String(this.data.project || '')
      if (!isAdmin) {
        if (!company && project) {
          const selected = list.find((p) => String(p.code || '') === project)
          if (selected && String(selected.company_name || '').trim()) {
            company = String(selected.company_name).trim()
          }
        }
        if (!company || !companyOptions.includes(company)) company = companyOptions[0] || ''
        const filteredAfter = company ? list.filter((p) => String(p.company_name || '').trim() === company) : list
        if (!project || !filteredAfter.some((p) => String(p.code || '') === project)) {
          project = filteredAfter.length ? String(filteredAfter[0].code || '') : ''
        }
      }
      const filteredForPicker = company ? list.filter((p) => String(p.company_name || '').trim() === company) : list
      const companyIndex = Math.max(0, companyOptions.indexOf(company))
      const projectIndex = isAdmin ? 0 : Math.max(0, filteredForPicker.findIndex((p) => String(p.code || '') === project))
      this.setData({
        companyOptions,
        projectOptions: list,
        filteredProjects: filteredForPicker.map((p) => Object.assign({}, p, {
          label: `${p.code || ''} ${p.name || p.code || ''}`.trim(),
        })),
        company,
        project,
        companyIndex,
        projectIndex,
        isAdmin,
        optionsLoading: false,
        optionsError: false,
        optionsMessage: list.length
          ? (isAdmin
            ? `已匹配 ${companyOptions.length} 家公司 / ${list.length} 个项目，管理员可不选公司和项目`
            : `已匹配 ${companyOptions.length} 家公司 / ${list.length} 个项目，已默认带出首项`)
          : '该账号暂无可选项目',
      })
    }).catch((err) => {
      const badCredentials = isCredentialsError(err)
      this.setData({
        company: '', project: '',
        companyOptions: [], projectOptions: [], filteredProjects: [],
        companyIndex: 0, projectIndex: 0, isAdmin: false,
        optionsLoading: false,
        optionsError: badCredentials,
        optionsMessage: badCredentials ? CREDENTIALS_HINT : `可选项目加载失败：${err.message}`,
      })
    })
  },
  onUsername(e) {
    this.setData({ username: e.detail.value })
    this.scheduleOptions()
  },
  onPassword(e) {
    this.setData({ password: e.detail.value })
    this.scheduleOptions()
  },
  onCompany(e) {
    const index = Number(e.detail.value)
    const company = this.data.companyOptions[index] || ALL
    const filtered = (company
      ? this.data.projectOptions.filter((p) => String(p.company_name || '').trim() === company)
      : this.data.projectOptions)
      .map((p) => Object.assign({}, p, { label: `${p.code || ''} ${p.name || p.code || ''}`.trim() }))
    const project = this.data.isAdmin ? '' : (
      this.data.project && filtered.some((p) => String(p.code || '') === this.data.project)
        ? this.data.project : (filtered.length ? String(filtered[0].code || '') : '')
    )
    this.setData({
      company, companyIndex: index, filteredProjects: filtered, project,
      projectIndex: this.data.isAdmin ? 0 : Math.max(0, filtered.findIndex((p) => String(p.code || '') === project)),
    })
  },
  onProject(e) {
    const index = Number(e.detail.value)
    const selected = this.data.filteredProjects[index]
    const project = selected ? String(selected.code || '') : ''
    let company = this.data.company
    if (!this.data.isAdmin && project && !company && selected && String(selected.company_name || '').trim()) {
      company = String(selected.company_name).trim()
    }
    this.setData({ project, projectIndex: index, company })
  },
  onApiBase(e) { this.setData({ apiBase: e.detail.value }) },
  saveApiBase() {
    const base = this.data.apiBase.trim().replace(/\/$/, '')
    if (!base) { this.setData({ message: 'API 基址不能为空' }); return }
    app.globalData.apiBase = base
    wx.setStorageSync('api_base', base)
    this.setData({ apiBase: base, message: '基址已保存' })
  },
  doLogin() {
    const { username, password, project, company } = this.data
    if (!username.trim() || !password) { this.setData({ message: '请填写用户名和密码', messageError: false }); return }
    this.setData({ loading: true, message: '', messageError: false, optionsMessage: '', optionsError: false })
    requestWithCaseFallback('/auth/login', username.trim(), password, {
      project: project.trim() || null,
      company: company.trim() || null,
      forceLogout: false,
    }).then(({ data, username: resolved }) => {
      saveAuth(data || {})
      app.globalData.loginCompany = company.trim() || ''
      wx.setStorageSync('login_company', app.globalData.loginCompany)
      this.setData({ loading: false, username: resolved, message: '登录成功', messageError: false })
      wx.showToast({ title: '登录成功', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      const badCredentials = isCredentialsError(err)
      this.setData({
        loading: false,
        message: badCredentials ? CREDENTIALS_HINT : `登录失败：${err.message}`,
        messageError: badCredentials,
      })
      if (badCredentials) {
        wx.showToast({ title: CREDENTIALS_HINT, icon: 'none' })
      } else if (err.message.includes('其他位置登录')) {
        wx.showModal({
          title: '会话冲突',
          content: '该账号已在其他位置登录，是否强制下线后重试？',
          success: (res) => { if (res.confirm) this.forceLogin() },
        })
      }
    })
  },
  forceLogin() {
    const { username, password, project, company } = this.data
    this.setData({ loading: true })
    requestWithCaseFallback('/auth/login', username.trim(), password, {
      project: project.trim() || null,
      company: company.trim() || null,
      forceLogout: true,
    }).then(({ data, username: resolved }) => {
      saveAuth(data || {})
      app.globalData.loginCompany = company.trim() || ''
      wx.setStorageSync('login_company', app.globalData.loginCompany)
      this.setData({ loading: false, username: resolved, message: '强制下线并登录成功' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      const badCredentials = isCredentialsError(err)
      this.setData({
        loading: false,
        message: badCredentials ? CREDENTIALS_HINT : `重试失败：${err.message}`,
        messageError: badCredentials,
      })
      if (badCredentials) wx.showToast({ title: CREDENTIALS_HINT, icon: 'none' })
    })
  },
})
