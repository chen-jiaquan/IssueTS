const { request, getToken } = require('../../utils/api')
const app = getApp()

const DIMS = [
  { key: 'owner', label: '负责人' },
  { key: 'project', label: '项目' },
  { key: 'status', label: '状态' },
  { key: 'module', label: '模块' },
  { key: 'priority', label: '优先级' },
  { key: 'type', label: '类型' },
]
const TIME_FIELDS = [
  { key: 'planEnd', label: '计划完成' },
  { key: 'resolvedAt', label: '解决时间' },
  { key: 'reportedAt', label: '上报时间' },
]
const GRANULARITIES = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
]

function pairTags(obj) {
  return Object.keys(obj || {}).map((key) => ({ key, value: obj[key] }))
}

Page({
  data: {
    dims: DIMS,
    timeFields: TIME_FIELDS,
    granularities: GRANULARITIES,
    dimIndex: 0,
    timeIndex: 0,
    granularityIndex: 2,
    summary: { issueTotal: 0, overdueCount: 0 },
    statusTags: [],
    priorityTags: [],
    alerts: [],
    colTotals: [],
    tableRows: [],
    grandTotal: 0,
    message: '',
    hasToken: false,
  },
  onShow() {
    this.setData({ hasToken: !!getToken() })
    this.loadAll()
  },
  onDim(e) { this.setData({ dimIndex: Number(e.detail.value) }); this.loadPivot() },
  onTime(e) { this.setData({ timeIndex: Number(e.detail.value) }); this.loadPivot() },
  onGranularity(e) { this.setData({ granularityIndex: Number(e.detail.value) }); this.loadPivot() },
  loadAll() {
    if (!getToken()) { this.setData({ message: '请先登录' }); return }
    this.setData({ message: '加载中…' })
    const query = { project: app.globalData.loginProject }
    Promise.all([
      request('/home/summary', { query }),
      request('/home/alerts', { query }),
    ]).then(([summary, alerts]) => {
      this.setData({
        summary: summary || { issueTotal: 0, overdueCount: 0 },
        statusTags: pairTags(summary && summary.byStatus),
        priorityTags: pairTags(summary && summary.byPriority),
        alerts: Array.isArray(alerts) ? alerts : [],
        message: 'KPI 与预警已加载',
      })
    }).catch((err) => {
      this.setData({ message: `KPI 加载失败：${err.message}` })
    })
    this.loadPivot()
  },
  loadPivot() {
    if (!getToken()) return
    request('/stats/pivot', {
      query: {
        project: app.globalData.loginProject,
        dim: DIMS[this.data.dimIndex].key,
        timeField: TIME_FIELDS[this.data.timeIndex].key,
        granularity: GRANULARITIES[this.data.granularityIndex].key,
      },
    }).then((data) => {
      const matrix = (data && data.matrix) || {}
      const cols = (data && data.cols) || []
      const rows = (data && data.rows) || []
      const tableRows = rows.map((row) => ({
        label: row,
        cells: cols.map((col) => ({ label: col, value: (matrix[row] && matrix[row][col]) || 0 })),
        total: (data && data.rowTotals && data.rowTotals[row]) || 0,
      }))
      this.setData({
        tableRows,
        colTotals: pairTags(data && data.colTotals),
        grandTotal: (data && data.grandTotal) || 0,
        message: `透视 ${rows.length} 行 × ${cols.length} 列`,
      })
    }).catch((err) => {
      this.setData({ message: `透视加载失败：${err.message}` })
    })
  },
})
