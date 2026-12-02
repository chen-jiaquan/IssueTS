// 统一日期格式：后端内部一律使用本地时区的 YYYY-MM-DD，避免东八区/UTC 混用导致差一天。
const pad = (n) => String(n).padStart(2, '0')

export function toDateStr(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value === 'string') return value.slice(0, 10) || fallback
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return fallback
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// 真实的 YYYY-MM-DD 日历日期（拒绝 2026-02-30 这类仅形状合法的值）。
export function isDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

// 仅用于日志/留痕：Date→本地日期，对象→JSON，其余→字符串，空值→''。
export function normValue(value) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return toDateStr(value, '')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
