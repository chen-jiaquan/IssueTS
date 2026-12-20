const { request, getToken } = require('../../utils/api')
const app = getApp()

const TABS = [
  { key: 'projects', label: '项目', path: '/archives/projects' },
  { key: 'products', label: '产品', path: '/archives/products' },
  { key: 'personnel', label: '人员', path: '/archives/personnel' },
  { key: 'dict-items', label: '字典', path: '/archives/dict-items' },
  { key: 'custom-fields', label: '自定义字段', path: '/archives/custom-fields' },
  { key: 'notice-types', label: '通知类型', path: '/archives/notice-types' },
  { key: 'todo-prios', label: '待办优先级', path: '/archives/todo-prios' },
  { key: 'required-fields', label: '必填字段', path: '/archives/required-fields', query: { module: 'issue' } },
  { key: 'plan-calendar', label: '计划日历', path: '/archives/project-plan-calendars' },
]
const META_LABELS = {
  code: '编码', key: '键', status: '状态', enabled: '启用', company_name: '公司',
  phone: '手机', email: '邮箱', module: '模块', type: '类型', field: '字段',
  required: '必填', year: '年度', projects: '项目',
}

function toRows(data) {
  let list = []
  if (Array.isArray(data)) list = data
  else if (data && Array.isArray(data.fields)) list = data.fields
  else if (data && Array.isArray(data.items)) list = data.items
  else if (data && typeof data === 'object') list = [data]
  return list.map((item) => {
    const title = item.name || item.title || item.label || item.value || item.code || item.username || item.person || '未命名'
    const meta = []
    Object.keys(META_LABELS).forEach((key) => {
      const value = item[key]
      if (value === undefined || value === null || value === '' || value === false) return
      meta.push(`${META_LABELS[key]} ${Array.isArray(value) ? value.join('、') : value}`)
    })
    return { title: String(title), meta: meta.join(' · ') }
  })
}

Page({
  data: { tabs: TABS, active: 'projects', rows: [], message: '', hasToken: false, loginProject: '' },
  onShow() {
    this.setData({ hasToken: !!getToken(), loginProject: app.globalData.loginProject || '' })
    this.load()
  },
  switchTab(e) {
    this.setData({ active: e.currentTarget.dataset.key })
    this.load()
  },
  load() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    const tab = TABS.find((item) => item.key === this.data.active) || TABS[0]
    this.setData({ message: '加载中…' })
    const query = Object.assign({ project: app.globalData.loginProject }, tab.query || {})
    request(tab.path, { query }).then((data) => {
      const rows = toRows(data)
      this.setData({ rows, message: `${tab.label} ${rows.length} 条` })
    }).catch((err) => {
      this.setData({ rows: [], message: `加载失败：${err.message}` })
    })
  },
})
