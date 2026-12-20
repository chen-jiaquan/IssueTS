const { request, getToken } = require('../../utils/api')
const app = getApp()

const PRIORITIES = [
  { code: 'C', label: '关键' },
  { code: 'H', label: '高' },
  { code: 'M', label: '中' },
  { code: 'L', label: '低' },
]
const STATUSES = ['未开始', '进行中', '已解决', '暂停', '关闭']
const ALL_PROJECT = { code: '', label: '全部项目' }

function userPerms() {
  const user = app.globalData.user || {}
  return Array.isArray(user.perms) ? user.perms : []
}

function blankForm() {
  return {
    project: app.globalData.loginProject || '',
    desc: '',
    priority: 'M',
    status: '未开始',
    owner: '',
    solution: '',
    version: 0,
  }
}

Page({
  data: {
    list: [],
    total: 0,
    q: '',
    focusSeq: '',
    message: '',
    hasToken: false,
    projects: [ALL_PROJECT],
    projectIndex: 0,
    projectMessage: '',
    canCreate: false,
    canEdit: false,
    priorities: PRIORITIES,
    priorityIndex: 2,
    statuses: STATUSES,
    statusIndex: 0,
    formOpen: false,
    formMode: '',
    editingSeq: null,
    formProjectIndex: 0,
    form: blankForm(),
    formMessage: '',
  },
  onShow() {
    this.setData({
      hasToken: !!getToken(),
      canCreate: userPerms().includes('ISSUE_CREATE'),
      canEdit: userPerms().includes('ISSUE_EDIT'),
    })
    this.loadProjects()
    const focus = app.globalData.focus
    if (focus && focus.kind === 'issue') {
      app.globalData.focus = null
      this.setData({ focusSeq: focus.id, q: '', projectIndex: 0, formOpen: false })
      this.loadIssues(focus.id)
    } else {
      this.loadIssues()
    }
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
  selectedProject() {
    const item = this.data.projects[this.data.projectIndex]
    return item && item.code ? item.code : ''
  },
  loadIssues(focusSeq) {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const query = { q: this.data.q, page: 1, pageSize: 20 }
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
      if (focusSeq && list.length) {
        const row = list[0]
        wx.showModal({
          title: `问题 #${row.seq || focusSeq}`,
          content: `${row.desc || '无描述'}\n状态：${row.status || '—'}\n负责人：${row.owner || '—'}\n项目：${row.project || '—'}`,
          showCancel: false,
        })
      }
    }).catch((err) => {
      this.setData({ message: `加载失败：${err.message}` })
    })
  },
  openCreate() {
    const form = blankForm()
    form.project = this.selectedProject() || app.globalData.loginProject || ''
    const projectIndex = this.data.projects.findIndex((item) => item.code === form.project)
    this.setData({
      formOpen: true,
      formMode: 'create',
      editingSeq: null,
      form,
      formProjectIndex: projectIndex >= 0 ? projectIndex : 0,
      priorityIndex: Math.max(0, PRIORITIES.findIndex((item) => item.code === form.priority)),
      statusIndex: Math.max(0, STATUSES.indexOf(form.status)),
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
      form: blankForm(),
      formMessage: '详情加载中…',
    })
    if (!getToken()) {
      this.setData({ formMessage: '请先登录后再查看问题' })
      return
    }
    request(`/issues/${seq}`).then((data) => {
      const row = data || {}
      const form = {
        project: row.project || '',
        desc: row.desc || '',
        priority: row.priority || 'M',
        status: row.status || '未开始',
        owner: row.owner || '',
        solution: row.solution || '',
        version: Number(row.version || 0),
      }
      const projectIndex = this.data.projects.findIndex((item) => item.code === form.project)
      this.setData({
        form,
        formProjectIndex: projectIndex >= 0 ? projectIndex : 0,
        priorityIndex: Math.max(0, PRIORITIES.findIndex((item) => item.code === form.priority)),
        statusIndex: Math.max(0, STATUSES.indexOf(form.status)),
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
  onFormProject(e) {
    const index = Number(e.detail.value)
    const item = this.data.projects[index]
    this.setData({ formProjectIndex: index, 'form.project': item && item.code ? item.code : '' })
  },
  onFormDesc(e) { this.setData({ 'form.desc': e.detail.value }) },
  onFormPriority(e) {
    const index = Number(e.detail.value)
    this.setData({ priorityIndex: index, 'form.priority': PRIORITIES[index].code })
  },
  onFormStatus(e) {
    const index = Number(e.detail.value)
    this.setData({ statusIndex: index, 'form.status': STATUSES[index] })
  },
  onFormOwner(e) { this.setData({ 'form.owner': e.detail.value }) },
  onFormSolution(e) { this.setData({ 'form.solution': e.detail.value }) },
  saveForm() {
    const form = this.data.form
    if (!form.project) { this.setData({ formMessage: '请选择项目' }); return }
    if (!form.desc || !form.desc.trim()) { this.setData({ formMessage: '请填写需求描述' }); return }
    const payload = {
      project: form.project,
      desc: form.desc.trim(),
      priority: form.priority,
      status: form.status,
    }
    if (form.owner && form.owner.trim()) payload.owner = form.owner.trim()
    if (form.solution && form.solution.trim()) payload.solution = form.solution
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
