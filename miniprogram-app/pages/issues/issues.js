const { request, getToken } = require('../../utils/api')
const app = getApp()

const ALL_PROJECT = { code: '', label: '全部项目' }
const PRIORITY_OPTIONS = [
  { value: 'C', label: '关键' },
  { value: 'H', label: '高' },
  { value: 'M', label: '中' },
  { value: 'L', label: '低' },
]
const STATUS_OPTIONS = ['未开始', '进行中', '已解决', '暂停', '关闭'].map((v) => ({ value: v, label: v }))
const DEFAULT_STATUSES = ['未开始', '进行中']
const PERSON_KEYS = ['reporter', 'owner', 'developer']
const PERSON_CODE_KEYS = ['reporter_code', 'owner_code', 'developer_code']
let filterTimer = null

function filterState(key, values) {
  const options = key === 'status' ? STATUS_OPTIONS : PRIORITY_OPTIONS
  const prefix = key === 'status' ? 'status' : 'priority'
  return {
    [prefix === 'status' ? 'filterStatuses' : 'filterPriorities']: values.slice(),
    [prefix === 'status' ? 'statusFilterChips' : 'priorityFilterChips']: options.map((o) => Object.assign({}, o, {
      active: values.includes(o.value),
    })),
    [prefix === 'status' ? 'statusLabel' : 'priorityLabel']: values.length
      ? values.join('、')
      : (key === 'status' ? '全部状态' : '全部优先级'),
  }
}

function clearFilterTimer() {
  if (filterTimer) {
    clearTimeout(filterTimer)
    filterTimer = null
  }
}
function scheduleFilter(page) {
  clearFilterTimer()
  filterTimer = setTimeout(() => {
    filterTimer = null
    page.loadIssues()
  }, 300)
}

function hasPerm(code) {
  const user = app.globalData.user || {}
  if (user.role_code === 'R01' || user.role === '管理员') return true
  const perms = Array.isArray(user.perms) ? user.perms : []
  const raw = user.button_permissions
  const buttons = Array.isArray(raw) ? raw : Object.keys(raw || {}).filter((key) => !!raw[key])
  return perms.includes(code) || buttons.includes(code)
}

function trimText(v) { return String(v ?? '').trim() }
function lowerText(v) { return trimText(v).toLowerCase() }
function firstProject(v) { return Array.isArray(v) ? v[0] : v }
function projectCompanyOf(projects, project) {
  const code = firstProject(project)
  if (!code) return ''
  const found = (Array.isArray(projects) ? projects : []).find((p) => String((p && p.code) || '') === String(code))
  return trimText(found && found.company_name)
}
function allPersonnelOptions(personnel) {
  const map = new Map()
  for (const p of personnel || []) {
    const code = trimText(p && p.code)
    const name = trimText(p && p.name)
    if (!code || !name || map.has(lowerText(code))) continue
    map.set(lowerText(code), { value: code, label: name })
  }
  return Array.from(map.values())
}
function personnelOptionsFor(project, personnel, projects) {
  const code = firstProject(project)
  const company = projectCompanyOf(projects, code)
  const allowed = (personnel || []).filter((p) => {
    if (!code) return true
    const codes = Array.isArray(p && p.projects) ? p.projects : []
    return codes.includes('ALL') || codes.includes(code) || (!!company && trimText(p.company_name) === company)
  })
  return allPersonnelOptions(allowed)
}
function resolvePersonCode(name, project, personnel, projects) {
  const target = trimText(name)
  if (!target) return ''
  const company = projectCompanyOf(projects, project)
  const projectCodes = (Array.isArray(project) ? project : [project]).filter(Boolean).map(String)
  const candidates = (personnel || []).filter((p) => trimText(p && p.name) === target && trimText(p && p.code))
  if (!candidates.length) return ''
  const score = (p) => {
    const own = Array.isArray(p.projects) ? p.projects : []
    let s = 0
    if (company && trimText(p.company_name) === company) s += 2
    if (projectCodes.some((c) => own.includes(c))) s += 1
    if (own.includes('ALL')) s += 1
    return s
  }
  const sorted = candidates.slice().sort((a, b) => score(b) - score(a) || lowerText(a.code).localeCompare(lowerText(b.code)))
  const best = sorted[0]
  const second = sorted[1]
  if (second && score(best) === score(second)) return ''
  return trimText(best.code)
}
function personNameOf(code, personnel, fallback) {
  const key = lowerText(code)
  const found = key && (personnel || []).find((p) => lowerText(p && p.code) === key)
  return trimText(found && found.name) || trimText(fallback) || (key ? trimText(code) : '')
}
function withHistory(options, current) {
  const value = current === undefined || current === null ? '' : String(current)
  if (!value || options.some((o) => String(o.value) === value)) return options
  return [{ value, label: value }].concat(options)
}
function fmtDate(v) {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function todayStr() { return fmtDate(new Date()) }
function normalizeTrack(list) {
  return Array.isArray(list)
    ? list.filter((t) => t && typeof t === 'object').map((t) => ({
      date: trimText(t.date),
      text: trimText(t.text),
      by: trimText(t.by),
    })).filter((t) => t.date || t.text || t.by)
    : []
}

Page({
  data: {
    list: [],
    total: 0,
    q: '',
    code: '',
    focusSeq: '',
    message: '',
    hasToken: false,
    projects: [ALL_PROJECT],
    projectIndex: 0,
    filterStatuses: DEFAULT_STATUSES.slice(),
    statusFilterChips: STATUS_OPTIONS.map((o) => Object.assign({}, o, { active: DEFAULT_STATUSES.includes(o.value) })),
    statusLabel: DEFAULT_STATUSES.join('、'),
    statusDropdownOpen: false,
    filterPriorities: [],
    priorityFilterChips: PRIORITY_OPTIONS.map((o) => Object.assign({}, o, { active: false })),
    priorityLabel: '全部优先级',
    priorityDropdownOpen: false,
    projectMessage: '',
    canCreate: false,
    canEdit: false,
    metaFields: [],
    dicts: {},
    personnel: [],
    configProjects: [],
    formOpen: false,
    formMode: '',
    editingSeq: null,
    formFields: [],
    form: {},
    formTrack: [],
    trackDraft: { date: '', text: '', by: '' },
    trackEditIndex: -1,
    formMessage: '',
  },
  onShow() {
    this.setData({
      hasToken: !!getToken(),
      canCreate: hasPerm('ISSUE_CREATE'),
      canEdit: hasPerm('ISSUE_EDIT'),
    })
    this.loadMeta()
    this.loadProjects()
    const focus = app.globalData.focus
    if (focus && focus.kind === 'issue') {
      app.globalData.focus = null
      const focusMode = focus.mode === 'edit' && this.data.canEdit ? 'edit' : 'view'
      this.setData(Object.assign({
        focusSeq: focus.id, q: '', code: '', projectIndex: 0,
        statusDropdownOpen: false, priorityDropdownOpen: false, formOpen: false,
      }, filterState('status', DEFAULT_STATUSES), filterState('priority', [])))
      this.loadIssues(focus.id, focusMode)
    } else {
      this.loadIssues()
    }
  },
  loadMeta() {
    if (!getToken()) return
    request('/config/fields', { query: { scope: 1 } }).then((data) => {
      const fields = Array.isArray(data && data.fields) ? data.fields : []
      const custom = Array.isArray(data && data.customFields) ? data.customFields : []
      this.setData({
        metaFields: fields.filter((f) => f.key !== 'track').concat(
          custom.map((f) => Object.assign({}, f, { custom: true })),
        ),
        dicts: (data && data.dicts) || {},
        personnel: (data && data.personnel) || [],
        configProjects: (data && data.projects) || [],
      })
    }).catch(() => {
      this.setData({ metaFields: [], dicts: {}, personnel: [], configProjects: [] })
    })
  },
  loadProjects() {
    if (!getToken()) {
      this.setData({ projects: [ALL_PROJECT], projectIndex: 0, projectMessage: '请先登录后再加载项目' })
      return
    }
    request('/archives/projects', { query: {} }).then((data) => {
      const list = Array.isArray(data) ? data : []
      const projects = [ALL_PROJECT].concat(
        list.map((item) => ({ code: item.code, label: item.name || item.code })),
      )
      const index = projects.findIndex((item) => item.code === (app.globalData.loginProject || ''))
      this.setData({
        projects,
        projectIndex: index >= 0 ? index : 0,
        projectMessage: list.length ? `已加载 ${list.length} 个项目` : '当前账号无可见项目',
      })
    }).catch((err) => {
      this.setData({
        projects: [ALL_PROJECT],
        projectIndex: 0,
        projectMessage: `项目列表加载失败：${err.message}`,
      })
    })
  },
  onProject(e) {
    this.setData({ projectIndex: Number(e.detail.value), focusSeq: '' })
    clearFilterTimer()
    this.loadIssues()
  },
  closeFilterDropdowns() {
    this.setData({ statusDropdownOpen: false, priorityDropdownOpen: false })
  },
  toggleStatusDropdown() {
    this.setData({ statusDropdownOpen: !this.data.statusDropdownOpen, priorityDropdownOpen: false })
  },
  togglePriorityDropdown() {
    this.setData({ priorityDropdownOpen: !this.data.priorityDropdownOpen, statusDropdownOpen: false })
  },
  onStatusFilter(e) {
    this.updateMultiFilter('status', String(e.currentTarget.dataset.value || ''))
  },
  onPriorityFilter(e) {
    this.updateMultiFilter('priority', String(e.currentTarget.dataset.value || ''))
  },
  clearStatusFilter() {
    this.updateMultiFilter('status', null)
  },
  clearPriorityFilter() {
    this.updateMultiFilter('priority', null)
  },
  updateMultiFilter(key, value) {
    const listKey = key === 'status' ? 'filterStatuses' : 'filterPriorities'
    const prev = this.data[listKey] || []
    const next = value === null ? [] : (prev.includes(value) ? prev.filter((v) => v !== value) : prev.concat(value))
    this.setData(Object.assign({ focusSeq: '' }, filterState(key, next)))
    clearFilterTimer()
    this.loadIssues()
  },
  onQ(e) {
    this.setData({ q: e.detail.value, focusSeq: '' })
    scheduleFilter(this)
  },
  onCode(e) {
    this.setData({ code: e.detail.value, focusSeq: '' })
    scheduleFilter(this)
  },
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  loadIssues(focusSeq, focusMode) {
    clearFilterTimer()
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const query = { q: this.data.q, code: this.data.code, page: 1, pageSize: 20 }
    const project = this.selectedProject()
    if (project) query.project = project
    // 从待办/首页定位指定问题时不受默认状态/优先级过滤影响，避免已解决/关闭的目标问题查不到。
    const locating = !!focusSeq
    const statuses = locating ? [] : (this.data.filterStatuses || [])
    const priorities = locating ? [] : (this.data.filterPriorities || [])
    if (statuses.length) query.status = statuses.join(',')
    if (priorities.length) query.priority = priorities.join(',')
    if (focusSeq) query.seq = focusSeq
    request('/issues', { query }).then((data) => {
      // 后端已支持逗号分隔多选；本地再按同一口径兜底，兼容未重启的旧后端。
      const list = ((data && data.list) || []).filter((row) =>
        (!statuses.length || statuses.includes(String(row.status || '')))
        && (!priorities.length || priorities.includes(String(row.priority || ''))))
      this.setData({
        list,
        total: (statuses.length || priorities.length) ? list.length : ((data && data.total) || 0),
        message: '已加载',
      })
      if (focusSeq && list.length) {
        if (focusMode === 'edit') this.loadForm(list[0].seq, 'edit')
        else this.openView({ currentTarget: { dataset: { seq: list[0].seq } } })
      }
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  fieldOptions(field, row) {
    const dicts = this.data.dicts || {}
    const source = row || {}
    const project = String(source.project || this.selectedProject() || app.globalData.loginProject || '')
    const personnel = this.data.personnel || []
    const configProjects = this.data.configProjects || []
    if (field.key === 'project') {
      const options = (this.data.projects || []).filter((p) => p.code).map((p) => ({
        value: p.code,
        label: `${p.code} ${p.label || p.name || p.code}`,
      }))
      return withHistory(options, source.project)
    }
    if (PERSON_KEYS.includes(field.key)) {
      const base = personnelOptionsFor(project, personnel, configProjects)
      const codeKey = `${field.key}_code`
      let current = source[codeKey] || ''
      if (!current && source[field.key]) current = resolvePersonCode(source[field.key], project, personnel, configProjects)
      if (current && !base.some((o) => String(o.value) === String(current))) {
        return [{ value: current, label: personNameOf(current, personnel, source[field.key] || current) }].concat(base)
      }
      return base
    }
    const items = dicts[field.key] || []
    const baseItems = items.length ? items
      : (field.key === 'priority' ? PRIORITY_OPTIONS : field.key === 'status' ? STATUS_OPTIONS : [])
    const filtered = baseItems.filter((d) => !d.project_code || (project && d.project_code === project))
    return withHistory(filtered.map((d) => ({ value: d.value, label: d.label || d.value })), source[field.key])
  },
  buildFields(row) {
    const project = this.selectedProject() || app.globalData.loginProject || ''
    const personnel = this.data.personnel || []
    const configProjects = this.data.configProjects || []
    const form = {}
    const fields = this.data.metaFields.map((field) => {
      const raw = field.custom && row && row.custom_fields
        ? row.custom_fields[field.key]
        : (row ? row[field.key] : undefined)
      let value = raw === undefined || raw === null ? '' : raw
      if (PERSON_KEYS.includes(field.key)) {
        const codeKey = `${field.key}_code`
        const code = (row && row[codeKey]) || (row ? resolvePersonCode(raw, project, personnel, configProjects) : '')
        value = code || value
      }
      // 与 web 对齐：meeting_board 及 boolean 字段固定用开关，不生成下拉选项，
      // 避免 withHistory 把 true/false 转成伪历史项而渲染成下拉框。
      const isBoolean = field.key === 'meeting_board' || field.type === 'boolean'
      if (isBoolean) value = !!value
      if (!row) {
        if (field.key === 'project') value = project
        if (field.key === 'priority') value = 'M'
        if (field.key === 'status') value = '未开始'
      }
      form[field.key] = value
      const options = isBoolean ? [] : this.fieldOptions(field, row)
      const optionIndex = options.findIndex((item) => String(item.value) === String(value))
      const matched = optionIndex >= 0 ? options[optionIndex] : null
      return {
        key: field.key,
        label: field.label || field.key,
        type: isBoolean ? 'boolean' : (field.type || 'text'),
        required: !!field.required,
        custom: !!field.custom,
        value,
        valueLabel: matched ? matched.label : (value ? String(value) : ''),
        options,
        optionIndex: optionIndex >= 0 ? optionIndex : 0,
      }
    })
    PERSON_CODE_KEYS.forEach((key) => {
      const personKey = key.replace(/_code$/, '')
      const code = (row && row[key]) || (row ? resolvePersonCode(row[personKey], project, personnel, configProjects) : '')
      form[key] = code || ''
    })
    form.version = row ? Number(row.version || 0) : 0
    form.custom_fields = row && row.custom_fields ? Object.assign({}, row.custom_fields) : {}
    form.track = normalizeTrack(row && row.track)
    return { fields, form }
  },
  openCreate() {
    const built = this.buildFields(null)
    const user = app.globalData.user || {}
    const project = built.form.project || ''
    const personnel = this.data.personnel || []
    const configProjects = this.data.configProjects || []
    const reporterCode = user.personnel_code || resolvePersonCode(user.person, project, personnel, configProjects)
    if (reporterCode) {
      built.form.reporter = reporterCode
      built.form.reporter_code = reporterCode
      const index = built.fields.findIndex((f) => f.key === 'reporter')
      if (index >= 0) {
        const field = built.fields[index]
        const optionIndex = field.options.findIndex((o) => String(o.value) === String(reporterCode))
        field.value = reporterCode
        field.optionIndex = optionIndex >= 0 ? optionIndex : 0
        field.valueLabel = optionIndex >= 0 ? field.options[optionIndex].label : personNameOf(reporterCode, personnel, user.person)
      }
    }
    const now = new Date()
    const reportedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    built.form.reported_at = reportedAt
    const reportedIndex = built.fields.findIndex((f) => f.key === 'reported_at')
    if (reportedIndex >= 0) built.fields[reportedIndex].value = reportedAt
    this.setData({
      formOpen: true,
      formMode: 'create',
      editingSeq: null,
      formFields: built.fields,
      form: built.form,
      formTrack: [],
      formMessage: '',
    })
    this.resetTrackDraft()
  },
  openView(e) { this.loadForm(e.currentTarget.dataset.seq, 'view') },
  loadForm(seq, mode) {
    if (!seq) return
    this.setData({
      formOpen: true,
      formMode: mode,
      editingSeq: seq,
      formFields: [],
      form: {},
      formTrack: [],
      trackEditIndex: -1,
      formMessage: '详情加载中…',
    })
    this.resetTrackDraft()
    if (!getToken()) {
      this.setData({ formMessage: '请先登录后再查看问题' })
      return
    }
    request(`/issues/${seq}`).then((data) => {
      const built = this.buildFields(data || {})
      this.setData({
        formFields: built.fields,
        form: built.form,
        formTrack: built.form.track || [],
        formMessage: mode === 'view' ? '只读查看详情' : '可编辑字段后保存',
      })
    }).catch((err) => {
      this.setData({ formMessage: `详情加载失败：${err.message}` })
    })
  },
  switchToEdit() {
    this.setData({ formMode: 'edit', formMessage: '可编辑字段后保存' })
  },
  closeForm() {
    this.setData({ formOpen: false, formMode: '', editingSeq: null, formMessage: '' })
  },
  resetTrackDraft() {
    const user = app.globalData.user || {}
    this.setData({
      trackDraft: { date: todayStr(), text: '', by: trimText(user.person) },
      trackEditIndex: -1,
    })
  },
  onTrackDate(e) { this.setData({ 'trackDraft.date': e.detail.value }) },
  onTrackText(e) { this.setData({ 'trackDraft.text': e.detail.value }) },
  onTrackBy(e) { this.setData({ 'trackDraft.by': e.detail.value }) },
  addTrackRecord() {
    const draft = this.data.trackDraft
    const text = trimText(draft.text)
    if (!text) { this.setData({ formMessage: '请填写跟踪记录内容' }); return }
    const rec = { date: draft.date || todayStr(), text, by: trimText(draft.by) }
    const list = (this.data.formTrack || []).slice()
    const index = this.data.trackEditIndex
    if (index >= 0 && index < list.length) list.splice(index, 1, rec)
    else list.push(rec)
    this.setData({ formTrack: list, formMessage: '' })
    this.resetTrackDraft()
  },
  editTrackRecord(e) {
    const i = Number(e.currentTarget.dataset.index)
    const r = (this.data.formTrack || [])[i]
    if (!r) return
    this.setData({
      trackDraft: { date: r.date || todayStr(), text: r.text || '', by: r.by || '' },
      trackEditIndex: i,
    })
  },
  removeTrackRecord(e) {
    const i = Number(e.currentTarget.dataset.index)
    const list = (this.data.formTrack || []).slice()
    if (i < 0 || i >= list.length) return
    list.splice(i, 1)
    const idx = this.data.trackEditIndex
    const nextIndex = idx === i ? -1 : (idx > i ? idx - 1 : idx)
    this.setData({ formTrack: list, trackEditIndex: nextIndex })
    if (nextIndex === -1) this.resetTrackDraft()
  },
  cancelTrackEdit() { this.resetTrackDraft() },
  onFormInput(e) {
    const { key, index } = e.currentTarget.dataset
    const value = e.detail.value
    this.setData({
      [`form.${key}`]: value,
      [`formFields[${index}].value`]: value,
    })
  },
  onFormPicker(e) {
    const { key, index } = e.currentTarget.dataset
    const optionIndex = Number(e.detail.value)
    const field = this.data.formFields[index]
    const option = field && field.options[optionIndex]
    if (!option) return
    const updates = {
      [`form.${key}`]: option.value,
      [`formFields[${index}].value`]: option.value,
      [`formFields[${index}].valueLabel`]: option.label,
      [`formFields[${index}].optionIndex`]: optionIndex,
    }
    if (PERSON_KEYS.includes(key)) updates[`form.${key}_code`] = option.value
    const nextForm = Object.assign({}, this.data.form, { [key]: option.value })
    if (PERSON_KEYS.includes(key)) nextForm[`${key}_code`] = option.value
    if (key === 'project') {
      const allowed = personnelOptionsFor(option.value, this.data.personnel, this.data.configProjects)
      PERSON_KEYS.forEach((personKey) => {
        const codeKey = `${personKey}_code`
        if (nextForm[codeKey] && !allowed.some((o) => String(o.value) === String(nextForm[codeKey]))) {
          updates[`form.${codeKey}`] = ''
          updates[`form.${personKey}`] = ''
          nextForm[codeKey] = ''
          nextForm[personKey] = ''
        }
      })
      Object.keys(this.data.dicts || {}).forEach((dictKey) => {
        const candidates = this.fieldOptions({ key: dictKey }, { project: option.value })
        if (nextForm[dictKey] && !candidates.some((o) => String(o.value) === String(nextForm[dictKey]))) {
          updates[`form.${dictKey}`] = ''
          nextForm[dictKey] = ''
        }
      })
    }
    this.setData(updates)
    if (key === 'project') {
      const rebuilt = this.buildFields({ project: option.value })
      const fields = this.data.formFields.map((f, i) => {
        const match = rebuilt.fields.find((r) => r.key === f.key)
        const options = match ? match.options : f.options
        const current = i === index ? option.value : nextForm[f.key]
        const optionIndex = options.findIndex((o) => String(o.value) === String(current))
        return Object.assign({}, f, {
          options,
          optionIndex: optionIndex >= 0 ? optionIndex : 0,
          valueLabel: optionIndex >= 0 ? options[optionIndex].label : (current ? String(current) : ''),
        })
      })
      this.setData({ formFields: fields })
    }
  },
  onFormSwitch(e) {
    const { key, index } = e.currentTarget.dataset
    const value = !!e.detail.value
    this.setData({
      [`form.${key}`]: value,
      [`formFields[${index}].value`]: value,
    })
  },
  saveForm() {
    const form = this.data.form
    const missing = this.data.formFields.find((f) => f.required && (form[f.key] === '' || form[f.key] === undefined || form[f.key] === null))
    if (missing) {
      this.setData({ formMessage: `请填写「${missing.label}」` })
      return
    }
    const payload = {}
    const custom = {}
    this.data.metaFields.forEach((field) => {
      if (field.key === 'track' || field.key === 'custom_fields' || PERSON_KEYS.includes(field.key)) return
      const value = form[field.key]
      if (field.type === 'boolean') {
        payload[field.key] = !!value
      } else if (value !== undefined && value !== null && String(value).trim() !== '') {
        payload[field.key] = value
      }
      if (field.custom && value !== undefined && value !== null && String(value).trim() !== '') {
        custom[field.key] = value
      }
    })
    if (Object.keys(custom).length) payload.custom_fields = custom
    if (this.data.formMode === 'edit') payload.track = normalizeTrack(this.data.formTrack)
    PERSON_KEYS.forEach((key) => {
      const codeKey = `${key}_code`
      const personnel = this.data.personnel || []
      const configProjects = this.data.configProjects || []
      let code = form[codeKey] || ''
      if (!code && form[key]) code = resolvePersonCode(form[key], form.project, personnel, configProjects)
      if (code) {
        payload[key] = personNameOf(code, personnel, form[key])
        payload[codeKey] = code
      }
    })
    const editingSeq = this.data.editingSeq
    if (editingSeq) payload.version = Number(form.version || 0)
    this.setData({ formMessage: '保存中…' })
    const task = editingSeq
      ? request(`/issues/${editingSeq}`, { method: 'PUT', data: payload })
      : request('/issues', { method: 'POST', data: payload })
    task.then((data) => {
      this.closeForm()
      this.loadIssues()
      wx.showToast({
        title: editingSeq ? '保存成功' : `登记成功 ${(data && data.code) || ''}`.trim(),
        icon: 'success',
      })
    }).catch((err) => {
      this.setData({ formMessage: `保存失败：${err.message}` })
    })
  },
})
