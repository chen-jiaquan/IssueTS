const { request, getToken } = require('../../utils/api')
const app = getApp()

Page({
  data: {
    plans: [], persons: [], cols: [], matrix: {}, from: '', to: '',
    message: '', hasToken: false, loginProject: '',
  },
  onShow() {
    this.setData({ hasToken: !!getToken(), loginProject: app.globalData.loginProject || '' })
    this.loadPlans()
  },
  onFrom(e) { this.setData({ from: e.detail.value }) },
  onTo(e) { this.setData({ to: e.detail.value }) },
  loadPlans() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    request('/project-plans', { query: { project: app.globalData.loginProject } }).then((data) => {
      this.setData({ plans: Array.isArray(data) ? data : [], message: `计划 ${(data || []).length} 条` })
    }).catch((err) => {
      this.setData({ message: `计划加载失败：${err.message}` })
    })
  },
  loadMatrix() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    request('/stats/load-matrix', {
      query: {
        project: app.globalData.loginProject,
        from: this.data.from || '2026-11-01',
        to: this.data.to || '2027-02-28',
        granularity: 'month', dimension: 'owner',
      },
    }).then((data) => {
      const matrix = (data && data.matrix) || {}
      this.setData({
        matrix,
        persons: (data && data.persons) || Object.keys(matrix),
        cols: (data && data.cols) || [],
        message: '负载矩阵已加载',
      })
    }).catch((err) => {
      this.setData({ message: `矩阵加载失败：${err.message}` })
    })
  },
})
