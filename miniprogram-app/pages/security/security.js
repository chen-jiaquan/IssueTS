const { request, getToken } = require('../../utils/api')
const app = getApp()

const TABS = [
  { key: 'users', label: '用户管理', path: '/archives/users' },
  { key: 'roles', label: '角色', path: '/archives/roles' },
  { key: 'permissions', label: '权限位', path: '/archives/permissions' },
  { key: 'role-perms', label: '角色权限', path: '/archives/role-permissions' },
  { key: 'action-perms', label: '按钮权限', path: '/archives/role-action-permissions' },
  { key: 'alerts', label: '预警规则', path: '/archives/alert-rules' },
  { key: 'settings', label: '系统设置', path: '' },
  { key: 'user-monitor', label: '用户监控', path: '/monitor/status' },
]
const SETTING_KEYS = [
  'issue-export-limit', 'plan-export-limit', 'report-export-limit',
  'idle-timeout', 'todo-due-days', 'todo-statuses', 'code-rules', 'default-user-password',
]
const META_LABELS = {
  code: '编码', username: '账号', person: '姓名', role: '角色', status: '状态',
  enabled: '启用', module: '模块', field: '字段', level: '级别', text: '内容',
  project: '项目', phone: '手机', email: '邮箱',
}

function formatValue(value) {
  if (Array.isArray(value)) return value.join('、')
  if (value && typeof value === 'object') return JSON.stringify(value)
  if (value === undefined || value === null) return '—'
  return String(value)
}

function toRows(data) {
  const rows = []
  const push = (item) => {
    if (!item || typeof item !== 'object') { rows.push({ title: formatValue(item), meta: '' }); return }
    const title = item.name || item.title || item.label || item.username || item.person || item.code || '未命名'
    const meta = []
    Object.keys(META_LABELS).forEach((key) => {
      const value = item[key]
      if (value === undefined || value === null || value === '' || value === false) return
      meta.push(`${META_LABELS[key]} ${formatValue(value)}`)
    })
    rows.push({ title: String(title), meta: meta.join(' · ') })
  }
  if (Array.isArray(data)) data.forEach(push)
  else if (data && typeof data === 'object') {
    Object.keys(data).forEach((key) => {
      const value = data[key]
      if (Array.isArray(value)) value.forEach(push)
      else push({ title: key, meta: formatValue(value) })
    })
  }
  return rows
}

Page({
  data: { tabs: TABS, active: 'users', rows: [], message: '', hasToken: false, loginProject: '' },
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
    if (tab.key === 'settings') { this.loadSettings(); return }
    request(tab.path, { query: { project: app.globalData.loginProject } }).then((data) => {
      const rows = toRows(data)
      this.setData({ rows, message: `${tab.label} ${rows.length} 条` })
    }).catch((err) => {
      this.setData({ rows: [], message: `加载失败：${err.message}` })
    })
  },
  loadSettings() {
    const query = { project: app.globalData.loginProject }
    Promise.all(SETTING_KEYS.map((key) => (
      request(`/config/settings/${key}`, { query })
        .then((value) => ({ title: key, meta: formatValue(value) }))
        .catch((err) => ({ title: key, meta: `无权访问或加载失败：${err.message}` }))
    ))).then((rows) => {
      this.setData({ rows, message: `系统设置 ${rows.length} 项` })
    })
  },
})
