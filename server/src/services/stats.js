// 统计透视服务（见 docs/API契约.md 第 3 节）
// 口径与列表可见项目一致；高频结果进程内缓存 TTL 120s，问题写入后失效
import ExcelJS from 'exceljs'
import { pool } from '../db/pool.js'
import { iterateIssuesForExport } from './issues.js'
import { getReportExportLimit } from './settings.js'
import { getCalendarMaps, GLOBAL_CALENDAR_PROJECT } from './workCalendar.js'
import { parseProjectFilter } from '../utils/projectFilter.js'
import { toDateStr } from '../utils/date.js'
import { HttpError, ERR } from '../utils/resp.js'
import { DIM_FIELD } from '../constants/statDims.js'
import { namesByCodes, text } from './personnelRefs.js'

// 行维度 → 实际字段（dim=owner 时按 personField 二选一）
export { DIM_FIELD }
const TIME_FIELD = { planEnd: 'plan_end', resolvedAt: 'resolved_at', reportedAt: 'reported_at' }
const BLANK = '（空）'

// Date → 本地 YYYY-MM-DD（pg DATE 按本地零点返回，用 UTC 会偏移一天）
const ymd = (v) => toDateStr(v, '')

// 周桶：周一日期（与原型 bucketKey 一致，用 UTC 计算避免时区漂移）
function weekStart(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const day = dt.getUTCDay()
  dt.setUTCDate(dt.getUTCDate() + (day === 0 ? -6 : 1 - day))
  return dt.toISOString().slice(0, 10)
}
function bucketKey(value, gran) {
  if (!value) return BLANK
  const s = ymd(value)
  if (gran === 'month') return s.slice(0, 7)
  if (gran === 'quarter') return `${s.slice(0, 4)}-Q${Math.floor((Number(s.slice(5, 7)) - 1) / 3) + 1}`
  if (gran === 'week') return weekStart(s)
  return s
}

// ---------- 进程内缓存（TTL 120s） ----------
const cache = new Map() // key -> { expires, value }
const TTL = 120 * 1000
export function invalidatePivotCache() {
  for (const k of [...cache.keys()]) if (k.startsWith('pivot:')) cache.delete(k)
}
const cacheGet = (key) => {
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value
  cache.delete(key)
  return null
}
const cacheSet = (key, value) => cache.set(key, { expires: Date.now() + TTL, value })

// ---------- 人员负载矩阵（项目计划末级任务） ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const roundHours = (v) => Math.round((Number(v) || 0) * 100) / 100
const nextDay = (s) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}
const workdayOf = (dateStr, calendarMap) => {
  const cal = calendarMap.get(Number(dateStr.slice(0, 4)))
    || { holidays: [], workdays: [], hours_per_day: 8 }
  const [y, m, d] = dateStr.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const holiday = (cal.holidays || []).includes(dateStr)
  const makeup = (cal.workdays || []).includes(dateStr)
  const working = !holiday && (makeup || (day !== 0 && day !== 6))
  return { working, hours: working ? Number(cal.hours_per_day || 8) : 0 }
}
const personNames = (v) => {
  if (!v) return []
  return [...new Set(String(v).split(/[,，、/]/).map((s) => s.trim()).filter(Boolean))]
}
const personEntries = (namesValue, codesValue) => {
  const names = personNames(namesValue)
  const codes = Array.isArray(codesValue)
    ? [...new Set(codesValue.map((v) => String(v ?? '').trim()).filter(Boolean))]
    : personNames(codesValue)
  if (!codes.length) return names.map((name) => ({ key: name, name }))
  return codes.map((code, i) => ({ key: code, name: names[i] || '' }))
}

export async function loadMatrix(query, scope) {
  const from = String(query.from || '')
  const to = String(query.to || '')
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
    throw new HttpError(400, ERR.VALIDATION, '统计周期非法')
  }
  const gran = ['day', 'week', 'month', 'quarter'].includes(query.granularity) ? query.granularity : 'month'
  const dimension = query.dimension === 'owner_assistant' ? 'owner_assistant' : 'owner'
  const projects = parseProjectFilter(query.project)
  const calendarMaps = await getCalendarMaps(projects)
  const globalCalendar = calendarMaps.get(GLOBAL_CALENDAR_PROJECT) || new Map()
  const { rows: tasks } = await pool.query(
    `SELECT p.project, p.owner, p.owner_code, p.assistant1, p.assistant1_codes,
            p.assistant2, p.assistant2_codes, p.start_date, p.end_date
       FROM project_plans p
      WHERE ($1::text[] IS NULL OR p.project = ANY($1::text[]))
        AND ($2::text[] IS NULL OR p.project = ANY($2::text[]))
        AND NOT EXISTS (SELECT 1 FROM project_plans c WHERE c.parent_id = p.id)
        AND p.start_date IS NOT NULL AND p.end_date IS NOT NULL
        AND p.end_date >= $3::date AND p.start_date <= $4::date`,
    [scope || null, projects.length ? projects : null, from, to])

  const colsSet = new Set()
  const personsSet = new Set()
  const capacity = new Map()
  const capacityDays = new Map()
  const cells = new Map()
  // 产能基准统一使用全局日历；任务工时按各自项目日历计算，避免多选后利用率口径漂移。
  for (let d = from; d <= to; d = nextDay(d)) {
    const info = workdayOf(d, globalCalendar)
    if (!info.working) continue
    const b = bucketKey(d, gran)
    colsSet.add(b)
    capacity.set(b, roundHours((capacity.get(b) || 0) + info.hours))
    capacityDays.set(b, (capacityDays.get(b) || 0) + 1)
  }
  for (const task of tasks) {
    const start = ymd(task.start_date) < from ? from : ymd(task.start_date)
    const end = ymd(task.end_date) > to ? to : ymd(task.end_date)
    if (start > end) continue
    // 有编码时按编码聚合（同名不同人不串账），无编码历史行仍按姓名聚合。
    // owner_assistant 维度把配合人1/2一并纳入，同一人员去重后平均分摊工时。
    const entries = [
      ...personEntries(task.owner, task.owner_code),
      ...(dimension === 'owner_assistant'
        ? [...personEntries(task.assistant1, task.assistant1_codes),
          ...personEntries(task.assistant2, task.assistant2_codes)]
        : []),
    ]
    const ownerMap = new Map()
    for (const o of entries) {
      if (!o.key) continue
      if (!ownerMap.has(o.key) || (!ownerMap.get(o.key) && o.name)) ownerMap.set(o.key, o.name)
    }
    const owners = [...ownerMap].map(([key, name]) => ({ key, name }))
    if (!owners.length) owners.push({ key: BLANK, name: BLANK })
    owners.forEach((o) => personsSet.add(o.key))
    const share = 1 / owners.length
    const taskCalendar = calendarMaps.get(task.project) || globalCalendar
    for (let d = start; d <= end; d = nextDay(d)) {
      const info = workdayOf(d, taskCalendar)
      if (!info.working) continue
      const b = bucketKey(d, gran)
      if (!cells.has(b)) cells.set(b, new Map())
      const byPerson = cells.get(b)
      for (const o of owners) {
        byPerson.set(o.key, roundHours((byPerson.get(o.key) || 0) + info.hours * share))
      }
    }
  }

  const cols = [...colsSet].sort()
  const nameMap = await namesByCodes(personsSet)
  const sortedKeys = [...personsSet].sort((a, b) => {
    if (a === BLANK) return 1
    if (b === BLANK) return -1
    return String(nameMap.get(a) || a).localeCompare(String(nameMap.get(b) || b), 'zh-CN')
  })
  // 展示仍用姓名，编码用于聚合；同名时追加编码保证行键唯一。
  const usedNames = new Set()
  const displayByKey = new Map()
  for (const key of sortedKeys) {
    const base = nameMap.get(key) || key
    const label = usedNames.has(base) ? `${base}（${key}）` : base
    usedNames.add(label)
    displayByKey.set(key, label)
  }
  const persons = sortedKeys.map((k) => displayByKey.get(k))
  const personCodes = Object.fromEntries(sortedKeys.map((k) => [displayByKey.get(k), nameMap.has(k) ? k : null]))
  const matrix = {}
  const rowTotals = {}
  const colTotals = {}
  let grandTotal = 0
  for (const key of sortedKeys) {
    const person = displayByKey.get(key)
    matrix[person] = {}
    let rowSum = 0
    for (const b of cols) {
      const hours = roundHours(cells.get(b)?.get(key) || 0)
      const cap = roundHours(capacity.get(b) || 0)
      const rate = cap > 0 ? Math.round((hours / cap) * 100) : (hours > 0 ? 100 : 0)
      matrix[person][b] = { hours, capacity: cap, rate }
      rowSum += hours
      colTotals[b] = roundHours((colTotals[b] || 0) + hours)
    }
    rowTotals[person] = roundHours(rowSum)
    grandTotal = roundHours(grandTotal + rowSum)
  }
  const colCapacity = Object.fromEntries(cols.map((c) => [c, roundHours(capacity.get(c) || 0)]))
  const colCapacityDays = Object.fromEntries(cols.map((c) => [c, capacityDays.get(c) || 0]))
  return {
    from, to, granularity: gran, dimension, persons, personCodes, cols, matrix,
    rowTotals, colTotals, grandTotal, colCapacity, colCapacityDays,
  }
}

// ---------- 透视 ----------
export async function pivot(query, scope, limit = 0) {
  const dim = query.dim || 'owner'
  const isPersonDim = dim === 'owner'
  const personField = isPersonDim
    ? ({ developer: 'developer', reporter: 'reporter' }[query.personField] ?? 'owner')
    : null
  const field = isPersonDim ? personField : DIM_FIELD[dim]
  const codeField = isPersonDim
    ? ({ owner: 'owner_code', developer: 'developer_code', reporter: 'reporter_code' }[personField] || null)
    : null
  const timeField = TIME_FIELD[query.timeField || 'planEnd']
  const gran = query.granularity || 'month'

  const key = `pivot:${JSON.stringify([query, scope, limit])}`
  const hit = cacheGet(key)
  if (hit) return hit

  const rows = new Map()
  const cols = new Map()
  const matrix = {}
  const groupKeys = new Set()
  const displayByKey = new Map()
  let grandTotal = 0

  // 全量分批遍历匹配记录（不受分页上限约束），与问题列表共用筛选条件
  for await (const it of iterateIssuesForExport(query, scope, { limit })) {
    const nameVal = text(it[field]) || BLANK
    const codeVal = codeField ? text(it[codeField]) : ''
    // 人员维度按编码分组；历史行无编码时回退姓名。
    const groupKey = codeVal || nameVal
    groupKeys.add(groupKey)
    if (!displayByKey.has(groupKey)) displayByKey.set(groupKey, nameVal)
    const colVal = bucketKey(it[timeField], gran)
    if (query.rowFilter) {
      const filters = String(query.rowFilter).split(',')
      if (!filters.includes(groupKey) && !filters.includes(nameVal) && !filters.includes(codeVal)) continue
    }
    rows.set(groupKey, (rows.get(groupKey) || 0) + 1)
    cols.set(colVal, (cols.get(colVal) || 0) + 1)
    ;(matrix[groupKey] ??= {})
    matrix[groupKey][colVal] = (matrix[groupKey][colVal] || 0) + 1
    grandTotal += 1
  }

  // 列排序（时间桶升序，空桶最后）
  const sortedCols = [...cols.keys()].sort((a, b) => {
    if (a === BLANK) return 1
    if (b === BLANK) return -1
    return a < b ? -1 : a > b ? 1 : 0
  })
  const nameMap = await namesByCodes(groupKeys)
  const usedNames = new Set()
  const displayFor = (k) => {
    if (displayByKey.has(`__label__${k}`)) return displayByKey.get(`__label__${k}`)
    const base = nameMap.get(k) || displayByKey.get(k) || k
    const label = usedNames.has(base) ? `${base}（${k}）` : base
    usedNames.add(label)
    displayByKey.set(`__label__${k}`, label)
    return label
  }
  // 行排序：按行合计降序
  const sortedKeys = [...rows.keys()].sort((a, b) => rows.get(b) - rows.get(a))
  const sortedRows = sortedKeys.map(displayFor)
  const rowCodes = Object.fromEntries(sortedKeys.map((k) => [displayFor(k), nameMap.has(k) ? k : null]))
  const rowTotals = Object.fromEntries(sortedKeys.map((k) => [displayFor(k), rows.get(k)]))
  const colTotals = Object.fromEntries(sortedCols.map((c) => [c, cols.get(c)]))
  const result = {
    dim, field, code_field: codeField, personField, timeField, granularity: gran,
    rows: sortedRows, rowCodes, cols: sortedCols,
    matrix: Object.fromEntries(sortedKeys.map((k) => [
      displayFor(k), Object.fromEntries(sortedCols.map((c) => [c, matrix[k][c] || 0])),
    ])),
    rowTotals, colTotals, grandTotal,
  }
  cacheSet(key, result)
  return result
}

// ---------- 透视导出（xlsx：统计表 + 图形统计 sheet） ----------
export async function exportPivot(query, scope, charts = [], req) {
  const limit = await getReportExportLimit(query.project, scope, req)
  const data = await pivot(query, scope, limit)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('统计透视')
  const dimLabel = {
    owner: ({ developer: '开发人员', reporter: '提交人' }[data.personField] ?? '负责人'),
    project: '项目', status: '状态', module: '模块', priority: '优先级', type: '类型',
  }[data.dim]
  const colHeaders = [...data.cols, '合计']
  ws.columns = [
    { header: dimLabel, key: 'row', width: 20 },
    ...colHeaders.map((c) => ({ header: c, key: c, width: 14 })),
  ]
  // 表头与样式
  const head = ws.getRow(1)
  head.font = { bold: true }
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } }
  head.alignment = { vertical: 'middle', horizontal: 'center' }
  for (const r of data.rows) {
    ws.addRow({ row: r, ...Object.fromEntries(colHeaders.map((c) => [c, c === '合计' ? data.rowTotals[r] : data.matrix[r][c] || 0])) })
  }
  const totalRow = { row: '合计', ...Object.fromEntries(colHeaders.map((c) => [c, c === '合计' ? data.grandTotal : data.colTotals[c] || 0])) }
  const last = ws.addRow(totalRow)
  last.font = { bold: true }
  last.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }
  ws.views = [{ state: 'frozen', ySplit: 1 }]

  // 图形统计 sheet：把前端生成的 PNG 图表嵌入
  if (charts.length) {
    const cs = wb.addWorksheet('图形统计')
    cs.getColumn(1).width = 4
    let rowCursor = 2
    for (const dataUrl of charts) {
      // data:image/png;base64, 前缀需去掉
      const base64 = String(dataUrl).replace(/^data:image\/png;base64,/, '')
      const id = wb.addImage({ buffer: Buffer.from(base64, 'base64'), extension: 'png' })
      cs.addImage(id, { tl: { col: 1, row: rowCursor }, ext: { width: 640, height: 320 } })
      rowCursor += 19
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}
