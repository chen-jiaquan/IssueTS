const { request, getToken } = require('../../utils/api')
const app = getApp()

const PRIORITIES = [
  { code: 'C', label: '关键' },
  { code: 'H', label: '高' },
  { code: 'M', label: '中' },
  { code: 'L', label: '低' },
]
const TABS = [
  { key: 'meeting', label: '会议看板' },
  { key: 'issue', label: '问题跟踪' },
  { key: 'plan', label: '项目计划' },
]
const PLAN_STATUS_ORDER = ['未开始', '进行中', '已解决', '暂停', '关闭']
const PLAN_DONE_STATUSES = ['已解决', '关闭']

function trimText(v) { return String(v == null ? '' : v).trim() }
function lowerText(v) { return trimText(v).toLowerCase() }
function mergeByCode(...lists) {
  const map = new Map()
  for (const list of lists) {
    for (const item of list || []) {
      const code = trimText(item && item.code)
      if (!code) continue
      const key = lowerText(code)
      const prev = map.get(key) || {}
      map.set(key, Object.assign({}, prev, item, { code: prev.code || code }))
    }
  }
  return [...map.values()]
}
function today() {
  return fmtDate(new Date())
}
// 与 web HomeView.fmtDate 一致：按本地时区展示后端 DATE/ISO 日期。
function fmtDate(v) {
  if (!v) return ''
  const d = v instanceof Date ? v : new Date(String(v))
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function hasPerm(code) {
  const user = app.globalData.user || {}
  const perms = Array.isArray(user.perms) ? user.perms : []
  const raw = user.button_permissions
  const buttons = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',').map((s) => s.trim()) : [])
  return perms.includes(code) || buttons.includes(code)
}

function planSummaryOf(rows) {
  // 与网页端 HomeView 口径一致：父级由下级汇总，计数与状态只取末级计划。
  const leaf = (Array.isArray(rows) ? rows : []).filter((row) => !row.has_children)
  const byStatus = {}
  PLAN_STATUS_ORDER.forEach((key) => { byStatus[key] = 0 })
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  let overdue = 0
  let rateSum = 0
  leaf.forEach((row) => {
    const status = PLAN_STATUS_ORDER.indexOf(row.status) >= 0 ? row.status : '未开始'
    byStatus[status] += 1
    if (row.end_date && row.end_date < today && PLAN_DONE_STATUSES.indexOf(status) < 0) overdue += 1
    rateSum += Number(row.completion_rate || 0)
  })
  return {
    total: leaf.length,
    byStatus,
    overdue,
    rate: leaf.length ? Math.round(rateSum / leaf.length) : 0,
    statusTags: PLAN_STATUS_ORDER.map((key) => ({ label: key, value: byStatus[key] })),
  }
}

function meetingRow(row, kind) {
  const project = row.project || (Array.isArray(row.projects) ? row.projects.join('、') : '') || '全员'
  return {
    kind,
    title: row.title || row.text || row.desc || '未命名事项',
    meta: `${kind} · ${row.owner || '未分配'} · ${project}`,
  }
}

Page({
  data: {
    summary: { projectCount: 0, issueTotal: 0, overdueCount: 0 },
    statusTags: [],
    priorityTags: [],
    resolvedRate: 0,
    meetingItems: [],
    planSummary: {
      total: 0,
      byStatus: { '未开始': 0, '进行中': 0, '已解决': 0, '暂停': 0, '关闭': 0 },
      overdue: 0,
      rate: 0,
      statusTags: [],
    },
    projects: [{ code: '', label: '全部项目' }],
    projectIndex: 0,
    tabs: TABS,
    activeTab: 'meeting',
    hasToken: false,
    loginProject: '',
    apiBase: '',
    message: '',
    projectMessage: '',
    // 通知公告 / 预警（并列页签）
    noticeSectionTab: 'notice',
    notices: [],
    visibleNotices: [],
    noticeTypes: ['全部'],
    noticeTypeIndex: 0,
    noticeMessage: '',
    canEditNotice: false,
    noticeFormOpen: false,
    noticeEditingId: null,
    noticeForm: {
      title: '', content: '', type: '', date: '', pinned: false,
      projects: [], recipient_codes: [], recipients: [], groups: [],
    },
    noticeProjectChips: [],
    noticeRecipientChips: [],
    noticeGroupChips: [],
    noticePersonMeta: [],
    noticeProjectsMeta: [],
    noticeOptionMessage: '',
    alerts: [],
    visibleAlerts: [],
    alertLevels: ['全部', '高', '中', '低'],
    alertLevelIndex: 0,
    alertMessage: '',
  },
  onShow() {
    this.setData({
      hasToken: !!getToken(),
      loginProject: app.globalData.loginProject || '',
      apiBase: app.globalData.apiBase,
      canEditNotice: hasPerm('DASH_NOTICE'),
    })
    this.loadProjects()
    this.loadAll()
    this.loadNoticeTypes()
    this.loadNoticeOptions()
    this.loadNotices()
    this.loadAlerts()
  },
  goLogin() { wx.navigateTo({ url: '/pages/login/login' }) },
  goPlans() { wx.switchTab({ url: '/pages/plan/plan' }) },
  loadProjects() {
    if (!getToken()) {
      this.setData({ projects: [{ code: '', label: '全部项目' }], projectIndex: 0, projectMessage: '请先登录后再加载项目' })
      return
    }
    this.setData({ projectMessage: '项目列表加载中…' })
    request('/archives/projects', { query: { project: app.globalData.loginProject } }).then((data) => {
      const list = Array.isArray(data) ? data : []
      const projects = [{ code: '', label: '全部项目' }].concat(
        list.map((item) => ({ code: item.code, label: item.name || item.code })),
      )
      const index = projects.findIndex((item) => item.code === (app.globalData.loginProject || ''))
      this.setData({
        projects,
        projectIndex: index >= 0 ? index : 0,
        projectMessage: list.length ? `已加载 ${list.length} 个项目` : '当前账号无可见项目，请检查登录账号或联系管理员',
      })
    }).catch((err) => {
      this.setData({
        projects: [{ code: '', label: '全部项目' }],
        projectIndex: 0,
        projectMessage: `项目列表加载失败：${err.message}（检查 API 基址、登录状态与「不校验合法域名」）`,
      })
    })
  },
  onProject(e) {
    this.setData({ projectIndex: Number(e.detail.value) })
    this.loadAll()
    this.loadNotices()
    this.loadAlerts()
  },
  resetProject() {
    const index = this.data.projects.findIndex((item) => item.code === (app.globalData.loginProject || ''))
    this.setData({ projectIndex: index >= 0 ? index : 0 })
    this.loadAll()
    this.loadNotices()
    this.loadAlerts()
  },
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  switchTab(e) {
    this.setData({ activeTab: e.currentTarget.dataset.key })
  },
  loadAll() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const query = { project: this.selectedProject() }
    Promise.all([
      request('/home/summary', { query }),
      request('/issues', { query: Object.assign({}, query, { meeting_board: 'true', pageSize: 2000 }) }).catch(() => ({ list: [] })),
      request('/todos', { query: Object.assign({}, query, { meeting_board: 'true' }) }).catch(() => []),
      request('/project-plans', { query }).catch(() => []),
    ]).then(([summary, issues, todos, plans]) => {
      const data = summary || {}
      const byStatus = data.byStatus || {}
      const byPriority = data.byPriority || {}
      const resolved = (byStatus['已解决'] || 0) + (byStatus['关闭'] || 0)
      const total = data.issueTotal || 0
      const meetingItems = []
      const planMeetings = (Array.isArray(plans) ? plans : []).filter((row) => !!row.meeting_board)
      const issueMeetings = ((issues && issues.list) || []).filter((row) => !!row.meeting_board)
      const todoMeetings = (Array.isArray(todos) ? todos : []).filter((row) => !!row.meeting_board)
      planMeetings.forEach((row) => meetingItems.push(meetingRow(row, '计划')))
      issueMeetings.forEach((row) => meetingItems.push(meetingRow(row, '问题')))
      todoMeetings.forEach((row) => meetingItems.push(meetingRow(row, '手工')))
      const planSummary = planSummaryOf(plans)
      const tabs = TABS.map((tab) => (
        tab.key === 'meeting'
          ? Object.assign({}, tab, { label: `会议看板 (${meetingItems.length})` })
          : tab
      ))
      this.setData({
        summary: {
          projectCount: data.projectCount || 0,
          issueTotal: total,
          overdueCount: data.overdueCount || 0,
        },
        statusTags: Object.keys(byStatus).map((key) => ({ label: key, value: byStatus[key] })),
        priorityTags: PRIORITIES.map((item) => Object.assign({}, item, { value: byPriority[item.code] || 0 })),
        resolvedRate: total ? Math.round(resolved / total * 100) : 0,
        meetingItems,
        planSummary,
        tabs,
        message: '数据已刷新',
      })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },

  // ---------- 通知公告 ----------
  // 与 web HomeView 一致：字段配置为首选来源，档案补充启用状态与所属组。
  loadNoticeOptions() {
    if (!getToken()) return
    Promise.all([
      request('/config/fields', { query: { scope: 1 } }).catch(() => ({ personnel: [], projects: [] })),
      request('/archives/personnel', { query: {} }).catch(() => []),
      request('/archives/projects', { query: {} }).catch(() => []),
    ]).then(([cfg, persons, projects]) => {
      const meta = mergeByCode((cfg && cfg.personnel) || [],
        (Array.isArray(persons) ? persons : []).filter((p) => p.enabled !== false))
        .filter((p) => trimText(p.code) && trimText(p.name))
      const projMeta = mergeByCode((cfg && cfg.projects) || [], Array.isArray(projects) ? projects : [])
        .filter((p) => trimText(p.code))
      const groups = [...new Set(meta.map((p) => trimText(p.group)).filter(Boolean))]
      this.setData({
        noticePersonMeta: meta,
        noticeProjectsMeta: projMeta,
        noticeOptionMessage: `项目 ${projMeta.length} 个 · 接收人 ${meta.length} 人 · 所属组 ${groups.length} 个`,
      }, () => this.syncNoticeChips())
    }).catch((err) => {
      this.setData({ noticeOptionMessage: `通知选项加载失败：${err.message}` })
    })
  },
  recipientNameOf(code, fallback) {
    const hit = (this.data.noticePersonMeta || []).find((p) => lowerText(p.code) === lowerText(code))
    return trimText(hit && hit.name) || trimText(fallback) || trimText(code)
  },
  recipientCodeOf(name, project) {
    const target = trimText(name)
    if (!target) return ''
    const proj = (this.data.noticeProjectsMeta || []).find((p) => p.code === project) || {}
    const company = trimText(proj.company_name)
    const candidates = (this.data.noticePersonMeta || []).filter((p) => trimText(p.name) === target && trimText(p.code))
    if (!candidates.length) return ''
    const score = (p) => {
      const own = Array.isArray(p.projects) ? p.projects : []
      return (company && trimText(p.company_name) === company ? 2 : 0)
        + (project && own.includes(project) ? 1 : 0) + (own.includes('ALL') ? 1 : 0)
    }
    const sorted = [...candidates].sort((a, b) => score(b) - score(a))
    return sorted[1] && score(sorted[0]) === score(sorted[1]) ? '' : trimText(sorted[0].code)
  },
  syncNoticeRecipients(fallback) {
    const form = this.data.noticeForm
    const codes = [...new Set((form.recipient_codes || []).map(trimText).filter(Boolean))]
    const source = fallback === undefined ? form.recipients : fallback
    const names = codes.length ? codes.map((code) => this.recipientNameOf(code))
      : [...new Set((source || []).map(trimText).filter(Boolean))]
    this.setData({ 'noticeForm.recipient_codes': codes, 'noticeForm.recipients': names })
  },
  syncNoticeChips() {
    const form = this.data.noticeForm
    const meta = this.data.noticePersonMeta || []
    const projMeta = this.data.noticeProjectsMeta || []
    const groups = [...new Set(meta.map((p) => trimText(p.group)).filter(Boolean))]
    // 与 web personnelOptionsWith 一致：历史值仍保留为可选项
    const recipients = meta.map((p) => ({ code: trimText(p.code), label: trimText(p.name) }))
    for (const code of form.recipient_codes || []) {
      if (!recipients.some((o) => lowerText(o.code) === lowerText(code))) {
        recipients.push({ code, label: this.recipientNameOf(code) })
      }
    }
    const projects = projMeta.map((p) => ({ code: trimText(p.code), label: trimText(p.name) || trimText(p.code) }))
    for (const code of form.projects || []) {
      if (!projects.some((o) => lowerText(o.code) === lowerText(code))) projects.push({ code, label: code })
    }
    for (const name of form.groups || []) if (!groups.includes(name)) groups.push(name)
    this.setData({
      noticeProjectChips: projects.map((o) => Object.assign({}, o, { active: (form.projects || []).includes(o.code) })),
      noticeRecipientChips: recipients.map((o) => Object.assign({}, o, { active: (form.recipient_codes || []).includes(o.code) })),
      noticeGroupChips: groups.map((name) => ({ name, active: (form.groups || []).includes(name) })),
    })
  },
  toggleNoticeProject(e) {
    const code = e.currentTarget.dataset.code
    const selected = (this.data.noticeForm.projects || []).slice()
    const index = selected.indexOf(code)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(code)
    this.setData({ 'noticeForm.projects': selected }, () => this.syncNoticeChips())
  },
  toggleNoticeRecipient(e) {
    const code = e.currentTarget.dataset.code
    const selected = (this.data.noticeForm.recipient_codes || []).slice()
    const index = selected.indexOf(code)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(code)
    this.setData({ 'noticeForm.recipient_codes': selected }, () => {
      this.syncNoticeRecipients([])
      this.syncNoticeChips()
    })
  },
  toggleNoticeGroup(e) {
    const name = e.currentTarget.dataset.name
    const selected = (this.data.noticeForm.groups || []).slice()
    const index = selected.indexOf(name)
    if (index >= 0) selected.splice(index, 1)
    else selected.push(name)
    this.setData({ 'noticeForm.groups': selected }, () => this.syncNoticeChips())
  },
  onNoticeDate(e) { this.setData({ 'noticeForm.date': e.detail.value }) },
  onNoticePinned(e) { this.setData({ 'noticeForm.pinned': !!e.detail.value }) },
  loadNoticeTypes() {
    if (!getToken()) return
    request('/archives/notice-types').then((list) => {
      const names = (Array.isArray(list) ? list : [])
        .map((item) => String(item && (item.name || item.label || item.code || '')).trim())
        .filter(Boolean)
      this.setData({ noticeTypes: ['全部'].concat([...new Set(names)]) })
    }).catch(() => { /* 字典不可用时仍按通知自带类型过滤 */ })
  },
  loadNotices() {
    if (!getToken()) {
      this.setData({ notices: [], visibleNotices: [], noticeMessage: '请先登录后再加载通知公告' })
      return
    }
    request('/notices', { query: { project: this.selectedProject() } }).then((list) => {
      const notices = Array.isArray(list) ? list : []
      const currentTypes = this.data.noticeTypes.filter((t) => t && t !== '全部')
      const types = ['全部'].concat([...new Set(currentTypes.concat(notices.map((n) => String(n.type || '未分类'))))])
      this.setData({ notices, noticeTypes: types, noticeMessage: '' })
      this.applyNotices()
    }).catch((err) => {
      this.setData({ notices: [], visibleNotices: [], noticeMessage: `通知公告加载失败：${err.message}` })
    })
  },
  applyNotices() {
    const project = this.selectedProject()
    const type = this.data.noticeTypes[this.data.noticeTypeIndex] || '全部'
    const visibleNotices = this.data.notices.filter((n) => {
      const ps = Array.isArray(n.projects) ? n.projects : (n.project ? [n.project] : [])
      if (project && ps.length && !ps.includes(project)) return false
      return type === '全部' || (n.type || '未分类') === type
    })
    this.setData({ visibleNotices: visibleNotices.map((n) => Object.assign({}, n, { dateText: fmtDate(n.date) })) })
  },
  switchNoticeSectionTab(e) {
    this.setData({ noticeSectionTab: e.currentTarget.dataset.tab || 'notice' })
  },
  onNoticeType(e) {
    this.setData({ noticeTypeIndex: Number(e.detail.value) })
    this.applyNotices()
  },
  openNoticeForm(e) {
    if (!this.data.canEditNotice) {
      wx.showToast({ title: '无通知编辑权限', icon: 'none' })
      return
    }
    const row = e && e.currentTarget && e.currentTarget.dataset.notice
    const rowProjects = row && Array.isArray(row.projects) ? row.projects.map(String) : []
    const rowCodes = row && Array.isArray(row.recipient_codes) ? row.recipient_codes.map(String) : []
    const rowRecipients = row && Array.isArray(row.recipients) ? row.recipients.map(String) : []
    const codes = row
      ? (rowCodes.length ? rowCodes : rowRecipients.map((n) => this.recipientCodeOf(n, rowProjects[0])).filter(Boolean))
      : []
    const project = this.selectedProject()
    this.setData({
      noticeFormOpen: true,
      noticeEditingId: row && row.id ? row.id : null,
      noticeForm: {
        title: row && row.title ? row.title : '',
        content: row && row.content ? row.content : '',
        type: row && row.type ? row.type : '',
        date: row ? fmtDate(row.date) : today(),
        pinned: !!(row && row.pinned),
        projects: row ? rowProjects : (project ? [project] : []),
        recipient_codes: [...new Set(codes)],
        recipients: [],
        groups: row && Array.isArray(row.groups) ? row.groups.map(String) : [],
      },
    }, () => {
      this.syncNoticeRecipients(rowRecipients)
      this.syncNoticeChips()
    })
  },
  closeNoticeForm() {
    this.setData({ noticeFormOpen: false })
  },
  onNoticeField(e) {
    this.setData({ [`noticeForm.${e.currentTarget.dataset.field}`]: e.detail.value })
  },
  onNoticeTypePicker(e) {
    const index = Number(e.detail.value)
    const types = this.data.noticeTypes
    const value = types[index] === '全部' ? '' : types[index]
    this.setData({ [`noticeForm.type`]: value })
  },
  saveNotice() {
    const form = this.data.noticeForm
    if (!String(form.title || '').trim()) { wx.showToast({ title: '标题必填', icon: 'none' }); return }
    const codes = [...new Set((form.recipient_codes || []).map(trimText).filter(Boolean))]
    const recipients = codes.length ? codes.map((code) => this.recipientNameOf(code))
      : [...new Set((form.recipients || []).map(trimText).filter(Boolean))]
    this.setData({ 'noticeForm.recipient_codes': codes, 'noticeForm.recipients': recipients })
    const body = {
      title: String(form.title).trim(),
      content: form.content || '',
      type: form.type || undefined,
      // 与 web HomeView 提交口径一致：编码优先、姓名仅作展示；日期为空传 null。
      projects: [...new Set((form.projects || []).map(trimText).filter(Boolean))],
      recipient_codes: codes,
      recipients,
      groups: [...new Set((form.groups || []).map(trimText).filter(Boolean))],
      date: form.date || null,
      pinned: !!form.pinned,
    }
    const editingId = this.data.noticeEditingId
    const req = editingId
      ? request(`/notices/${encodeURIComponent(editingId)}`, { method: 'PUT', data: body })
      : request('/notices', { method: 'POST', data: body })
    req.then(() => {
      this.setData({ noticeFormOpen: false, noticeMessage: '通知已保存' })
      wx.showToast({ title: '通知已保存', icon: 'success' })
      this.loadNotices()
    }).catch((err) => {
      this.setData({ noticeMessage: `通知保存失败：${err.message}` })
    })
  },
  removeNotice(e) {
    const row = e && e.currentTarget && e.currentTarget.dataset.notice
    if (!this.data.canEditNotice) { wx.showToast({ title: '无通知编辑权限', icon: 'none' }); return }
    if (!row || !row.id) { wx.showToast({ title: '该通知缺少编号，无法删除', icon: 'none' }); return }
    wx.showModal({
      title: '删除通知',
      content: `确认删除「${row.title || '未命名通知'}」？`,
      success: (res) => {
        if (!res.confirm) return
        request(`/notices/${encodeURIComponent(row.id)}`, { method: 'DELETE' }).then(() => {
          wx.showToast({ title: '通知已删除', icon: 'success' })
          this.loadNotices()
        }).catch((err) => {
          this.setData({ noticeMessage: `通知删除失败：${err.message}` })
        })
      },
    })
  },

  // ---------- 预警（与通知公告并列页签） ----------
  loadAlerts() {
    if (!getToken()) {
      this.setData({ alerts: [], visibleAlerts: [], alertMessage: '请先登录后再加载预警' })
      return
    }
    request('/home/alerts', { query: { project: this.selectedProject() } }).then((list) => {
      this.setData({ alerts: Array.isArray(list) ? list : [], alertMessage: '' })
      this.applyAlerts()
    }).catch((err) => {
      this.setData({ alerts: [], visibleAlerts: [], alertMessage: `预警加载失败：${err.message}` })
    })
  },
  applyAlerts() {
    const project = this.selectedProject()
    const level = this.data.alertLevels[this.data.alertLevelIndex] || '全部'
    const levelKey = { 高: 'high', 中: 'mid', 低: 'low' }[level]
    const visibleAlerts = this.data.alerts.filter((a) => {
      if (project && a.project && a.project !== project) return false
      return !levelKey || a.level === levelKey
    })
    this.setData({ visibleAlerts })
  },
  onAlertLevel(e) {
    const index = Number(e.detail.value)
    this.setData({ alertLevelIndex: index })
    this.applyAlerts()
  },
  openAlert(e) {
    const row = e && e.currentTarget && e.currentTarget.dataset.alert
    if (!row) return
    if (row.module === 'issue' && row.issueSeq) {
      app.globalData.focus = { kind: 'issue', id: row.issueSeq, mode: 'view' }
      wx.switchTab({ url: '/pages/issues/issues' })
    } else if (row.module === 'plan' && row.planId) {
      app.globalData.focus = { kind: 'plan', id: row.planId, mode: 'view' }
      wx.switchTab({ url: '/pages/plan/plan' })
    } else {
      wx.showToast({ title: '该预警缺少可跳转编号', icon: 'none' })
    }
  },
})
