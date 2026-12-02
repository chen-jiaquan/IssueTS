// 前后端共用的问题/计划展示元数据（与 seed.js 字典保持一致）。
export const PRIORITY_TAGS = Object.freeze({ C: 'danger', H: 'warning', M: 'primary', L: 'info' })
export const PRIORITY_LABELS = Object.freeze({ C: '关键', H: '高', M: '中', L: '低' })

export const prioTagType = (p) => PRIORITY_TAGS[p] ?? 'info'
export const prioLabel = (p) => PRIORITY_LABELS[p] ?? (p ?? '')

// 计划状态字典（seed.js status + V31/V36/V38 派生状态）。
export const PLAN_STATUS_ORDER = Object.freeze(['未开始', '进行中', '已解决', '暂停', '关闭'])
export const PLAN_DONE_STATUSES = Object.freeze(['已解决', '关闭'])
