const { request, saveAuth, clearAuth } = require('../../utils/api')
const app = getApp()

const ALL = ''
const CREDENTIALS_HINT = '用户名或密码错误，请重新输入'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PWD_HINT = '密码须为 6-64 位'

function isCredentialsError(err) {
  return String(err && err.message || '').includes('用户名或密码错误')
}

// 40301：首次登录/管理员重置后强制改密（后端在 /auth/change-password 之外的受保护接口返回）。
function isMustChangePassword(err) {
  if (!err) return false
  if (Number(err.code) === 40301) return true
  return Number(err.statusCode) === 403 && Array.isArray(err.details)
    && err.details.some((d) => d && d.field === 'must_change_password')
}

function localNow() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function toast(title) {
  wx.showToast({ title, icon: 'none' })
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
    mode: 'login', // login | register | apply
    // 用户注册（POST /registration）
    regName: '', regPassword: '', regRole: '', regProject: '',
    regCompany: '', regGroup: '', regPhone: '', regEmail: '',
    roleOptions: [], roleIndex: 0,
    regProjectOptions: [], regProjectIndex: 0,
    regLoading: false,
    // 项目申请（POST /project-applications，三步确认）
    applyStep: 0, applyLoading: false,
    applyName: '', applyCompany: '', applyAt: '',
    applyManagerName: '', applyManagerPhone: '', applyManagerEmail: '', applyPassword: '',
    // 40301 首次登录强制改密（POST /auth/change-password）
    needChangePwd: false, changeOldPassword: '', changeNewPassword: '', changeConfirmPassword: '',
    changeLoading: false,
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
      const mustChange = !!(data && (data.mustChangePassword
        || (data.user && data.user.must_change_password)))
      if (mustChange) {
        this.setData({
          loading: false, username: resolved,
          needChangePwd: true, changeOldPassword: password,
          message: '首次登录需先修改初始密码', messageError: false,
        })
        toast('首次登录请先修改初始密码')
        return
      }
      this.setData({ loading: false, username: resolved, message: '登录成功', messageError: false })
      wx.showToast({ title: '登录成功', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      if (isMustChangePassword(err)) {
        this.setData({
          loading: false, needChangePwd: true,
          message: '首次登录需先修改初始密码', messageError: false,
        })
        return
      }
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
      const mustChange = !!(data && (data.mustChangePassword
        || (data.user && data.user.must_change_password)))
      if (mustChange) {
        this.setData({
          loading: false, username: resolved,
          needChangePwd: true, changeOldPassword: password,
          message: '首次登录需先修改初始密码', messageError: false,
        })
        return
      }
      this.setData({ loading: false, username: resolved, message: '强制下线并登录成功' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      if (isMustChangePassword(err)) {
        this.setData({ loading: false, needChangePwd: true, message: '首次登录需先修改初始密码', messageError: false })
        return
      }
      const badCredentials = isCredentialsError(err)
      this.setData({
        loading: false,
        message: badCredentials ? CREDENTIALS_HINT : `重试失败：${err.message}`,
        messageError: badCredentials,
      })
      if (badCredentials) wx.showToast({ title: CREDENTIALS_HINT, icon: 'none' })
    })
  },

  // ---------- 模式切换：登录 / 注册 / 项目申请 ----------
  switchMode(e) {
    const mode = e.currentTarget.dataset.mode || 'login'
    this.setData({ mode, message: '', messageError: false })
    if (mode === 'register' && !this.data.roleOptions.length) this.loadRegistrationOptions()
    if (mode === 'apply' && !this.data.applyAt) this.setData({ applyAt: localNow() })
  },
  onRegField(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  onRegRole(e) {
    const index = Number(e.detail.value)
    const item = this.data.roleOptions[index] || {}
    this.setData({ roleIndex: index, regRole: String(item.code || '') })
  },
  onRegProject(e) {
    const index = Number(e.detail.value)
    const item = this.data.regProjectOptions[index] || {}
    this.setData({
      regProjectIndex: index,
      regProject: String(item.code || ''),
      regCompany: String(item.company_name || ''),
    })
  },
  loadRegistrationOptions() {
    request('/registration/options', { auth: false }).then((data) => {
      const roles = (data && Array.isArray(data.roles) ? data.roles : [])
      const projects = (data && Array.isArray(data.projects) ? data.projects : [])
      this.setData({
        roleOptions: roles.map((r) => Object.assign({}, r, { label: r.name || r.code })),
        regProjectOptions: projects.map((p) => Object.assign({}, p, {
          label: `${p.code || ''} ${p.name || p.code || ''}`.trim(),
        })),
      })
    }).catch((err) => {
      this.setData({ message: `选项加载失败：${err.message}`, messageError: true })
    })
  },
  doRegister() {
    const d = this.data
    if (!d.regName.trim()) { toast('请输入姓名'); return }
    if (d.regPassword.length < 6 || d.regPassword.length > 64) { toast(PWD_HINT); return }
    if (!d.regRole) { toast('请选择岗位'); return }
    if (!d.regProject) { toast('请选择所属项目'); return }
    if (!d.regCompany.trim()) { toast('请输入所属公司'); return }
    if (!d.regPhone.trim()) { toast('请输入手机号'); return }
    if (!EMAIL_RE.test(d.regEmail.trim())) { toast('请输入正确的邮箱地址'); return }
    this.setData({ regLoading: true, message: '', messageError: false })
    const body = {
      name: d.regName.trim(), password: d.regPassword, role: d.regRole,
      company_name: d.regCompany.trim(), group: d.regGroup.trim(),
      phone: d.regPhone.trim(), email: d.regEmail.trim(), projects: [d.regProject],
    }
    request('/registration/duplicate', { auth: false, query: { company_name: body.company_name, name: body.name } })
      .then((dup) => {
        if (dup && dup.exists) {
          this.setData({ regLoading: false, message: '该公司下同名人员已存在，如需沿用请申请项目', messageError: true })
          return null
        }
        return request('/registration', { auth: false, method: 'POST', data: body })
      })
      .then((result) => {
        if (!result) return
        this.setData({
          regLoading: false,
          message: '注册信息已提交，待审核',
          messageError: false,
          regPassword: '',
        })
        wx.showModal({
          title: '提交成功',
          content: `注册编码：${result.code}\n登录账号：${result.username}\n注册信息已同步至人员档案，当前状态为“申请中”。\n待项目经理或管理员审核通过后，才会生成用户账号并生效。`,
          showCancel: false,
          confirmText: '知道了',
        })
      })
      .catch((err) => {
        this.setData({ regLoading: false, message: `注册失败：${err.message}`, messageError: true })
      })
  },

  // ---------- 项目申请（项目信息 → 负责人信息 → 确认提交） ----------
  onApplyField(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  nextApplyStep() {
    const d = this.data
    if (d.applyStep === 0) {
      if (!d.applyName.trim()) { toast('请输入项目名称'); return }
      if (!d.applyCompany.trim()) { toast('请输入公司名称'); return }
      if (!d.applyAt || Number.isNaN(Date.parse(d.applyAt))) { toast('请选择正确的申请时间'); return }
    } else if (d.applyStep === 1) {
      if (!d.applyManagerName.trim()) { toast('请输入项目经理'); return }
      if (d.applyPassword.length < 6 || d.applyPassword.length > 64) { toast(PWD_HINT); return }
      if (!d.applyManagerPhone.trim()) { toast('请输入手机号'); return }
      if (!EMAIL_RE.test(d.applyManagerEmail.trim())) { toast('请输入正确的邮箱地址'); return }
    }
    this.setData({ applyStep: d.applyStep + 1, message: '', messageError: false })
  },
  prevApplyStep() {
    this.setData({ applyStep: Math.max(0, this.data.applyStep - 1) })
  },
  submitApply() {
    const d = this.data
    const body = {
      name: d.applyName.trim(), company_name: d.applyCompany.trim(), applied_at: d.applyAt,
      manager_name: d.applyManagerName.trim(), manager_phone: d.applyManagerPhone.trim(),
      manager_email: d.applyManagerEmail.trim(), password: d.applyPassword,
      update_existing: false,
    }
    this.setData({ applyLoading: true, message: '', messageError: false })
    request('/registration/duplicate', {
      auth: false, query: { company_name: body.company_name, name: body.manager_name },
    }).then((dup) => {
      if (!dup || !dup.exists) return false
      return new Promise((resolve, reject) => {
        wx.showModal({
          title: '姓名已存在',
          content: `姓名「${body.manager_name}」在人员档案中已存在，是否使用已有人员做项目经理？填写的密码仅用于新建账号，复用已有人员时保留原登录密码。`,
          confirmText: '使用已有人员',
          cancelText: '修改姓名',
          success: (res) => {
            if (res.confirm) resolve(true)
            else {
              this.setData({ applyStep: 1, applyLoading: false, message: '不允许使用同名人员，请修改项目经理姓名后继续', messageError: true })
              reject(null)
            }
          },
          fail: () => reject(null),
        })
      })
    }).then((updateExisting) => {
      if (updateExisting === null) return
      return request('/project-applications', {
        auth: false, method: 'POST', data: Object.assign({}, body, { update_existing: !!updateExisting }),
      })
    }).then((result) => {
      if (!result) return
      this.setData({ applyLoading: false, applyPassword: '', message: '申请已提交，待管理员审核', messageError: false })
      wx.showModal({
        title: '提交成功',
        content: `申请已提交，项目编码：${result.code}\n项目经理编码：${result.manager_code}\n提交后项目档案将标记为“申请中”，管理员审核通过后生效。`,
        showCancel: false,
        confirmText: '知道了',
      })
    }).catch((err) => {
      if (!err) return
      this.setData({ applyLoading: false, message: `提交失败：${err.message}`, messageError: true })
    })
  },

  // ---------- 40301 首次登录强制改密 ----------
  onChangePwdField(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  doChangePassword() {
    const d = this.data
    if (d.changeOldPassword.length < 6 || d.changeNewPassword.length < 6 || d.changeNewPassword.length > 64) {
      toast(PWD_HINT); return
    }
    if (d.changeNewPassword !== d.changeConfirmPassword) { toast('两次输入的新密码不一致'); return }
    if (d.changeOldPassword === d.changeNewPassword) { toast('新密码不得与原密码相同'); return }
    this.setData({ changeLoading: true, message: '', messageError: false })
    request('/auth/change-password', {
      method: 'POST',
      data: { old_password: d.changeOldPassword, new_password: d.changeNewPassword },
    }).then(() => {
      this.setData({
        changeLoading: false, needChangePwd: false,
        changeOldPassword: '', changeNewPassword: '', changeConfirmPassword: '',
        message: '密码已修改，请继续使用', messageError: false,
      })
      wx.showToast({ title: '密码已修改', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
    }).catch((err) => {
      this.setData({ changeLoading: false, message: `修改密码失败：${err.message}`, messageError: true })
    })
  },
  cancelChangePassword() {
    request('/auth/logout', { method: 'POST', data: {} }).catch(() => {})
    clearAuth()
    this.setData({
      needChangePwd: false, changeOldPassword: '', changeNewPassword: '', changeConfirmPassword: '',
      mode: 'login', message: '已取消修改，下次登录仍会提示修改密码', messageError: false,
    })
  },
})
