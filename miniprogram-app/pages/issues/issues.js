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
const PERSON_KEYS = ['reporter', 'owner', 'developer']
const PERSON_CODE_KEYS = ['reporter_code', 'owner_code', 'developer_code']

function hasPerm(code) {
  const user = app.globalData.user || {}
  if (user.role_code === 'R01' || user.role === '管理员') return true
  const perms = Array.isArray(user.perms) ? user.perms : []
  const raw = user.button_permissions
  const buttons = Array.isArray(raw) ? raw : Object.keys(raw || {}).filter((key) => !!raw[key])
  return perms.includes(code) || buttons.includes(code)
}

function toOptions(list) {
  return (Array.isArray(list) ? list : []).map((item) => {
    if (typeof item === 'string') return { value: item, label: item }
    const value = item.value ?? item.code ?? item.name ?? ''
    return { value, label: item.label || item.name || value }
  })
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
    projectMessage: '',
    canCreate: false,
    canEdit: false,
    metaFields: [],
    dicts: {},
    personnel: [],
    formOpen: false,
    formMode: '',
    editingSeq: null,
    formFields: [],
    form: {},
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
      this.setData({ focusSeq: focus.id, q: '', code: '', projectIndex: 0, formOpen: false })
      this.loadIssues(focus.id)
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
      })
    }).catch(() => {
      this.setData({ metaFields: [], dicts: {}, personnel: [] })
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
    this.loadIssues()
  },
  onQ(e) {
    this.setData({ q: e.detail.value, focusSeq: '' })
    this.loadIssues()
  },
  onCode(e) {
    this.setData({ code: e.detail.value, focusSeq: '' })
    this.loadIssues()
  },
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  loadIssues(focusSeq) {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const query = { q: this.data.q, code: this.data.code, page: 1, pageSize: 20 }
    const project = this.selectedProject()
    if (project) query.project = project
    if (focusSeq) query.seq = focusSeq
    request('/issues', { query }).then((data) => {
      const list = (data && data.list) || []
      this.setData({
        list,
        total: (data && data.total) || 0,
        message: '已加载',
      })
      if (focusSeq && list.length) this.openView({ currentTarget: { dataset: { seq: list[0].seq } } })
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  fieldOptions(field) {
    const dicts = this.data.dicts || {}
    if (field.key === 'project') return toOptions(this.data.projects.filter((p) => p.code))
    if (field.key === 'priority') return toOptions(dicts.priority || PRIORITY_OPTIONS)
    if (field.key === 'status') return toOptions(dicts.status || STATUS_OPTIONS)
    if (PERSON_KEYS.includes(field.key)) {
      return toOptions((this.data.personnel || []).filter((p) => p.enabled !== false))
    }
    if (dicts[field.key]) return toOptions(dicts[field.key])
    return []
  },
  buildFields(row) {
    const project = this.selectedProject() || app.globalData.loginProject || ''
    const form = {}
    const fields = this.data.metaFields.map((field) => {
      const raw = field.custom && row && row.custom_fields
        ? row.custom_fields[field.key]
        : (row ? row[field.key] : undefined)
      let value = raw === undefined || raw === null ? '' : raw
      if (field.type === 'boolean') value = !!value
      if (!row) {
        if (field.key === 'project') value = project
        if (field.key === 'priority') value = 'M'
        if (field.key === 'status') value = '未开始'
      }
      form[field.key] = value
      const options = this.fieldOptions(field)
      const optionIndex = options.findIndex((item) => String(item.value) === String(value))
      return {
        key: field.key,
        label: field.label || field.key,
        type: field.type || 'text',
        required: !!field.required,
        custom: !!field.custom,
        value,
        options,
        optionIndex: optionIndex >= 0 ? optionIndex : 0,
      }
    })
    PERSON_CODE_KEYS.forEach((key) => {
      form[key] = row && row[key] ? row[key] : ''
    })
    form.version = row ? Number(row.version || 0) : 0
    form.custom_fields = row && row.custom_fields ? Object.assign({}, row.custom_fields) : {}
    return { fields, form }
  },
  openCreate() {
    const built = this.buildFields(null)
    this.setData({
      formOpen: true,
      formMode: 'create',
      editingSeq: null,
      formFields: built.fields,
      form: built.form,
      formMessage: '',
    })
  },
  openView(e) { this.loadForm(e.currentTarget.dataset.seq, 'view') },
  openEdit(e) { this.loadForm(e.currentTarget.dataset.seq, 'edit') },
  loadForm(seq, mode) {
    if (!seq) return
    this.setData({
      formOpen: true,
      formMode: mode,
      editingSeq: seq,
      formFields: [],
      form: {},
      formMessage: '详情加载中…',
    })
    if (!getToken()) {
      this.setData({ formMessage: '请先登录后再查看问题' })
      return
    }
    request(`/issues/${seq}`).then((data) => {
      const built = this.buildFields(data || {})
      this.setData({
        formFields: built.fields,
        form: built.form,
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
    this.setData({
      [`form.${key}`]: option.value,
      [`formFields[${index}].value`]: option.value,
      [`formFields[${index}].optionIndex`]: optionIndex,
    })
  },
  onFormSwitch(e) {
    const { key, index } = e.currentTarget.dataset
    const value = !!e.detail.value
    this.setData({
      [`form.${key}`]: value,
      [`formFields[${index}].value`]: value,
    })
  },
  personCodeOf(name, key) {
    const field = (this.data.formFields || []).find((f) => f.key === key)
    const option = field && field.options.find((o) => o.label === name || o.value === name)
    return option ? option.value : ''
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
      if (field.key === 'track' || field.key === 'custom_fields') return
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
    PERSON_KEYS.forEach((key) => {
      const codeKey = `${key}_code`
      const code = form[codeKey] || this.personCodeOf(form[key], key)
      if (code) payload[codeKey] = code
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
