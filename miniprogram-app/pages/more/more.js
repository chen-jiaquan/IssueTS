const ENTRIES = [
  { label: '首页', path: '/pages/index/index', tab: '1' },
  { label: '待办', path: '/pages/todo/todo', tab: '1' },
  { label: '问题', path: '/pages/issues/issues', tab: '1' },
  { label: '计划', path: '/pages/plan/plan', tab: '1' },
  { label: '统计', path: '/pages/stats/stats', tab: '' },
  { label: '档案', path: '/pages/archives/archives', tab: '' },
  { label: '系统', path: '/pages/security/security', tab: '' },
  { label: '登录', path: '/pages/login/login', tab: '' },
  { label: '我的', path: '/pages/mine/mine', tab: '1' },
]

Page({
  data: { entries: ENTRIES },
  go(e) {
    const { path, tab } = e.currentTarget.dataset
    if (tab === '1') wx.switchTab({ url: path })
    else wx.navigateTo({ url: path })
  },
})
