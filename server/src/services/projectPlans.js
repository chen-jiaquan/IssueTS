// 项目计划：编写/导入/层级汇总（父级时间与工时由下级自动汇总）
import ExcelJS from 'exceljs'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { getCalendarMaps, calcPlanMetrics } from './workCalendar.js'
import { readHeaders, buildFailFile, structuralFail, cellValue } from './excel.js'
import { getPlanExportLimit } from './settings.js'
import { parseProjectFilter, scopeWhere } from '../utils/projectFilter.js'
import { toDateStr, normValue } from '../utils/date.js'
import { resolvePersonRefs } from './personnelRefs.js'
import { notifyPlanOwnerChange } from './issueNotices.js'

// 提醒失败不影响计划主流程。
async function safeNotify(fn) {
  try {
    return await fn()
  } catch (e) {
    console.error('[projectPlans] 生成工作台提醒失败:', e.message)
    return null
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const dateStr = (v) => toDateStr(v, null)
const LOCKED_DATE_STATUSES = new Set(['关闭', '已解决'])

export const isLockedPlanDateStatus = (status) => LOCKED_DATE_STATUSES.has(String(status || '').trim())

// 清单被清空后，历史版本已没有对应的可编辑数据，应一并清理，避免前台仍可选到孤立版本。
export const shouldClearPlanVersions = (remainingCount) => Number(remainingCount) === 0

function assertPlanDatesEditable(current, body) {
  const nextStatus = body.status === undefined ? current.status : body.status
  if (!isLockedPlanDateStatus(current.status) || !isLockedPlanDateStatus(nextStatus)) return
  if (Object.prototype.hasOwnProperty.call(body, 'start_date')
    && dateStr(body.start_date) !== dateStr(current.start_date)) {
    throw new HttpError(400, ERR.VALIDATION, '关闭或已解决的任务不允许修改计划开始时间')
  }
  if (Object.prototype.hasOwnProperty.call(body, 'end_date')
    && dateStr(body.end_date) !== dateStr(current.end_date)) {
    throw new HttpError(400, ERR.VALIDATION, '关闭或已解决的任务不允许修改计划完成时间')
  }
}
const out = (r) => ({
  ...r,
  start_date: dateStr(r.start_date),
  end_date: dateStr(r.end_date),
  actual_start_date: dateStr(r.actual_start_date),
  actual_end_date: dateStr(r.actual_end_date),
  completion_rate: Number(r.completion_rate || 0),
  hours: Number(r.hours || 0),
  man_days: Number(r.man_days || 0),
  day_rate: Number(r.day_rate || 0),
  amount: Number(r.amount || 0),
  planned_amount: Number(r.amount || 0),
  actual_amount: Number(r.actual_amount || 0),
  has_children: !!r.has_children,
  meeting_board: !!r.meeting_board,
  track: Array.isArray(r.track) ? r.track : [],
  custom_fields: customFieldsOf(r.custom_fields),
  logs_count: Number(r.logs_count || 0),
})
function customFieldsOf(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const o = JSON.parse(v)
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {}
    } catch { return {} }
  }
  return {}
}

const PLAN_FIELD_LABELS = {
  project: '项目', parent_id: '上级任务', seq_no: '序号', title: '任务名称', category: '分类',
  owner: '负责人', assistant1: '配合人1', assistant2: '配合人2',
  start_date: '开始时间', end_date: '完成时间',
  actual_start_date: '实际开始', actual_end_date: '实际完成', completion_rate: '完成比例',
  adjusted_hours: '调整工时', hours: '工时', man_days: '人天',
  day_rate: '人天单价', amount: '计划金额', planned_amount: '计划金额', actual_amount: '实际金额',
  sort: '排序', status: '状态', note: '备注', predecessor: '前置任务', track: '跟踪记录',
  meeting_board: '会议看板', __create__: '创建计划',
}
const norm = normValue
const trackOf = (v) => (Array.isArray(v) ? v : [])
const splitNames = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，、]/))

// 计划人员：编码优先写入编码列；未传人员字段时沿用原值，避免无关编辑丢失编码。
async function resolvePlanPersonRefs(body, project, current = null) {
  const context = { project: project || body.project }
  const unchanged = (nameKey, codeKey) => !!current
    && (body[nameKey] === undefined || norm(body[nameKey]) === norm(current[nameKey]))
    && (body[codeKey] === undefined || norm(body[codeKey]) === norm(current[codeKey]))
  const people = {}
  if (body.owner === undefined && body.owner_code === undefined) {
    people.owner = current?.owner ?? null
    people.owner_code = current?.owner_code ?? null
  } else {
    const owner = await resolvePersonRefs(
      body.owner_code === undefined ? [] : [body.owner_code],
      body.owner === undefined ? [] : [body.owner],
      context, { field: 'owner_code', label: '负责人', allowDisabled: unchanged('owner', 'owner_code') })
    people.owner = owner.names[0] || null
    people.owner_code = owner.codes[0] || null
  }
  for (const [nameKey, codeKey] of [['assistant1', 'assistant1_codes'], ['assistant2', 'assistant2_codes']]) {
    if (body[nameKey] === undefined && body[codeKey] === undefined) {
      people[nameKey] = current?.[nameKey] || ''
      people[codeKey] = current?.[codeKey] || []
      continue
    }
    const assistants = await resolvePersonRefs(body[codeKey], splitNames(body[nameKey]), context,
      { field: codeKey, label: '配合人', allowDisabled: unchanged(nameKey, codeKey) })
    people[nameKey] = assistants.names.join(',')
    people[codeKey] = assistants.codes
  }
  return people
}
async function writePlanLogs(client, id, user, changes) {
  const by = user?.username || ''
  for (const [key, before, after] of changes) {
    const b = norm(before)
    const a = norm(after)
    if (b === a) continue
    await client.query(
      `INSERT INTO project_plan_logs(plan_id, changed_by, field_key, field_label, before_value, after_value)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, by, key, PLAN_FIELD_LABELS[key] || key, b, a])
  }
}

// 状态由实际日期驱动，但保留用户显式设置的非派生状态（如暂停/关闭）。
// 派生状态仅为 未开始/进行中/已解决；无实际日期时这三者回退为未开始。
const DERIVED_PLAN_STATUSES = new Set(['未开始', '进行中', '已解决'])
export const statusWithActual = (status, actualStart, actualEnd) => {
  if (actualEnd) return '已解决'
  if (actualStart) return '进行中'
  const s = String(status ?? '').trim()
  return s && !DERIVED_PLAN_STATUSES.has(s) ? s : '未开始'
}

// 用户显式改动状态时按所选值保存；仅日期变化时仍按实际日期派生状态。
export const resolveUpdatedPlanStatus = (currentStatus, bodyStatus, actualStart, actualEnd) => {
  if (bodyStatus !== undefined && String(bodyStatus ?? '').trim() !== String(currentStatus ?? '').trim()) {
    return String(bodyStatus ?? '').trim() || '未开始'
  }
  return statusWithActual(bodyStatus === undefined ? currentStatus : bodyStatus, actualStart, actualEnd)
}
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100
const calcAmount = (rate, manDays) => round2(round2(rate) * Number(manDays || 0))
// 项目日历优先，未配置时回退全局日历；calendarMaps 来自 getCalendarMaps()。
const calendarMapOf = (maps, project) => maps?.get(String(project || 'ALL')) || maps?.get('ALL') || new Map()
// 实际金额 = 人天单价 × 实际工时 / 日历每日工时（未配置的年份按 8 小时）
function hoursPerDayOf(date, calendarMap) {
  const year = Number(String(dateStr(date) || todayStr()).slice(0, 4))
  return Number(calendarMap?.get(year)?.hours_per_day || 8)
}
const calcActualAmount = (rate, actualHours, adjustedHours, date, calendarMap) => {
  const hpd = hoursPerDayOf(date, calendarMap)
  const hours = round2(Number(actualHours || 0) + Number(adjustedHours || 0))
  return round2(round2(rate) * (hpd > 0 ? hours / hpd : 0))
}
function todayStr() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
// 实际工时：实际开始 ~（实际完成或今天），按工作日历逐日累计工时
function calcActualHours(row, calendarMap) {
  const start = dateStr(row?.actual_start_date)
  if (!start) return 0
  const end = dateStr(row?.actual_end_date) || todayStr()
  if (end < start) return 0
  return round2(calcPlanMetrics(start, end, calendarMap || new Map()).hours)
}
// 完成率：（实际工时 + 调整工时）/ 计划工时，上限 100%，超限单独标记
function calcCompletion(totalHours, actualHours, adjustedHours) {
  const total = Number(totalHours) || 0
  const used = (Number(actualHours) || 0) + (Number(adjustedHours) || 0)
  const raw = total > 0 ? (used / total) * 100 : 0
  return { rate: Math.min(100, round2(raw)), over: raw > 100 + 1e-9, raw: round2(raw) }
}
// 派生字段：实际工时/调整工时由末级累加、上级汇总；完成率按整体计划工时重算
function enrichRows(rows, calendarMaps) {
  const byParent = new Map()
  for (const r of rows) {
    if (!r.parent_id) continue
    const key = String(r.parent_id)
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(r)
  }
  const actualById = new Map()
  const adjustedById = new Map()
  const actualAmountById = new Map()
  const collect = (row, seen) => {
    const id = String(row.id)
    if (actualById.has(id) || seen.has(id)) return
    seen.add(id)
    const kids = byParent.get(id) || []
    for (const kid of kids) collect(kid, seen)
    const rowCalendar = calendarMapOf(calendarMaps, row.project)
    const actual = kids.length
      ? kids.reduce((sum, k) => sum + (actualById.get(String(k.id)) || 0), 0)
      : calcActualHours(row, rowCalendar)
    const adjusted = kids.length
      ? kids.reduce((sum, k) => sum + (adjustedById.get(String(k.id)) || 0), 0)
      : round2(row.adjusted_hours)
    actualById.set(id, round2(actual))
    adjustedById.set(id, round2(adjusted))
    const actualAmount = kids.length
      ? kids.reduce((sum, k) => sum + (actualAmountById.get(String(k.id)) || 0), 0)
      : calcActualAmount(row.day_rate, actual, adjusted, row.actual_start_date || todayStr(), rowCalendar)
    actualAmountById.set(id, round2(actualAmount))
  }
  for (const r of rows) collect(r, new Set())
  return rows.map((r) => {
    const id = String(r.id)
    const actual = actualById.get(id) || 0
    const adjusted = adjustedById.get(id) || 0
    const c = calcCompletion(r.hours, actual, adjusted)
    return { ...out(r), actual_hours: actual, adjusted_hours: adjusted,
      actual_amount: actualAmountById.get(id) || 0,
      completion_rate: c.rate, over_run: c.over, raw_completion_rate: c.raw }
  })
}
async function enrichedRow(client, row, calendarMaps) {
  if (!row) return row
  const { rows: kids } = await client.query('SELECT * FROM project_plans WHERE parent_id=$1', [row.id])
  const maps = calendarMaps || await getCalendarMaps([row.project, ...kids.map((k) => k.project)])
  return enrichRows([row, ...kids], maps).find((r) => r.id === row.id)
}
const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const seqParts = (v) => String(v ?? '').split('.')
  .map((s) => (/^\d+$/.test(s.trim()) ? Number(s) : 0))
const planIdNum = (id) => {
  const m = /^p(\d+)$/.exec(String(id || ''))
  return m ? Number(m[1]) : 0
}

// 列表顺序：项目 → 显式排序 → WBS/序号自然序 → 数字 id，避免 p172 按字符串排在 p34 前。
export function comparePlanOrder(a, b) {
  const pa = String(a?.project || '')
  const pb = String(b?.project || '')
  if (pa !== pb) return pa.localeCompare(pb, 'zh-CN', { numeric: true })
  const sa = num(a?.sort)
  const sb = num(b?.sort)
  if (sa !== sb) return sa - sb
  const sea = seqParts(a?.seq_no)
  const seb = seqParts(b?.seq_no)
  for (let i = 0; i < Math.max(sea.length, seb.length); i += 1) {
    const d = (sea[i] || 0) - (seb[i] || 0)
    if (d) return d
  }
  return planIdNum(a?.id) - planIdNum(b?.id) || String(a?.id || '').localeCompare(String(b?.id || ''))
}

const predecessorStr = (v) => (Array.isArray(v) ? v.join(',') : (v ? String(v) : null))
const mapPredecessor = (v, idMap) => {
  if (!v) return null
  const ids = Array.isArray(v) ? v : String(v).split(',')
  return ids.map((s) => {
    const key = String(s).trim()
    return idMap.get(key) || key
  }).filter(Boolean).join(',') || null
}
function planMetrics(start, end, calendarMap, hours) {
  const metrics = calcPlanMetrics(start, end, calendarMap)
  const hasRange = !!(start && end)
  return {
    hours: hasRange ? metrics.hours : Number(hours || 0),
    man_days: hasRange ? metrics.man_days : 0,
  }
}

async function nextId(client) {
  const { rows } = await client.query('SELECT id FROM project_plans')
  let max = 0
  for (const r of rows) {
    const m = /^p(\d{1,5})$/.exec(r.id)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return max + 1
}

async function getRow(client, id) {
  const { rows } = await client.query(
    `SELECT p.*, EXISTS(SELECT 1 FROM project_plans c WHERE c.parent_id=p.id) AS has_children,
       (SELECT count(*) FROM project_plan_logs l WHERE l.plan_id=p.id) AS logs_count
     FROM project_plans p WHERE p.id=$1`, [id])
  if (!rows[0]) throw new HttpError(404, ERR.NOT_FOUND, `项目计划 ${id} 不存在`)
  return out(rows[0])
}

async function assertVisible(scope, project) {
  if (scope && !scope.includes(project)) throw new HttpError(403, ERR.SCOPE, `无权访问项目：${project}`)
}

// 校验父级存在、同项目、且不构成环
async function assertParent(client, parentId, project, excludeId = null) {
  if (!parentId) return null
  const { rows } = await client.query('SELECT id, project, parent_id FROM project_plans WHERE id=$1', [parentId])
  if (!rows[0]) throw new HttpError(400, ERR.VALIDATION, `上级计划 ${parentId} 不存在`)
  if (rows[0].project !== project) throw new HttpError(400, ERR.VALIDATION, '上级计划必须与原计划属于同一项目')
  const visited = new Set([excludeId].filter(Boolean))
  let cur = rows[0]
  while (cur) {
    if (visited.has(cur.id)) throw new HttpError(400, ERR.VALIDATION, '上级计划不能选择自己或下级计划')
    visited.add(cur.id)
    if (cur.id === excludeId) throw new HttpError(400, ERR.VALIDATION, '上级计划不能选择自己或下级计划')
    if (!cur.parent_id) break
    const r = await client.query('SELECT id, project, parent_id FROM project_plans WHERE id=$1', [cur.parent_id])
    cur = r.rows[0] || null
  }
  return parentId
}

// 从当前节点向上逐级重算：开始/实际开始取下级最早，实际完成仅在下级全部完成时取最晚，工时/人天求和
async function rollup(client, id) {
  const seen = new Set()
  while (id && !seen.has(id)) {
    seen.add(id)
    const { rows } = await client.query(
      `SELECT count(*)::int c, min(start_date) s, max(end_date) e,
         min(actual_start_date) as_, max(actual_end_date) ae, count(actual_end_date)::int done,
         COALESCE(sum(hours),0) h, COALESCE(sum(man_days),0) md, COALESCE(sum(amount),0) amt,
         COALESCE(sum(actual_amount),0) aamt
       FROM project_plans WHERE parent_id=$1`, [id])
    if (rows[0].c > 0) {
      const rolledEnd = rows[0].done === rows[0].c ? rows[0].ae : null
      const rolledStatus = rolledEnd ? '已解决' : (rows[0].as_ ? '进行中' : '未开始')
      const rolledAmount = round2(rows[0].amt)
      const rolledRate = Number(rows[0].md) > 0 ? round2(rolledAmount / Number(rows[0].md)) : 0
      await client.query(
        `UPDATE project_plans SET start_date=$2, end_date=$3, actual_start_date=$4, actual_end_date=$5,
           hours=$6, man_days=$7, status=$8, day_rate=$9, amount=$10, actual_amount=$11, updated_at=now()
         WHERE id=$1`,
        [id, rows[0].s, rows[0].e, rows[0].as_, rolledEnd, rows[0].h, rows[0].md, rolledStatus,
          rolledRate, rolledAmount, round2(rows[0].aamt)])
    }
    const p = await client.query('SELECT parent_id FROM project_plans WHERE id=$1', [id])
    id = p.rows[0]?.parent_id || null
  }
}

async function descendants(client, id) {
  const ids = []
  const queue = [id]
  const seen = new Set()
  while (queue.length) {
    const cur = queue.pop()
    if (seen.has(cur)) continue
    seen.add(cur)
    ids.push(cur)
    const { rows } = await client.query('SELECT id FROM project_plans WHERE parent_id=$1', [cur])
    queue.push(...rows.map((r) => r.id))
  }
  return ids
}

export async function listPlans(scope, project) {
  const codes = parseProjectFilter(project)
  const scoped = scopeWhere(scope, 'p.project', 1)
  const filtered = scopeWhere(codes.length ? codes : null, 'p.project', scoped.params.length + 1)
  const clauses = [scoped.clause, filtered.clause].filter(Boolean)
  const { rows } = await pool.query(
    `SELECT p.*, EXISTS(SELECT 1 FROM project_plans c WHERE c.parent_id=p.id) AS has_children,
       (SELECT count(*) FROM project_plan_logs l WHERE l.plan_id=p.id) AS logs_count
     FROM project_plans p
     ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}`, [...scoped.params, ...filtered.params])
  const ordered = [...rows].sort(comparePlanOrder)
  return enrichRows(ordered, await getCalendarMaps(ordered.map((r) => r.project)))
}

export async function logsOfPlan(id, scope) {
  const client = await pool.connect()
  try {
    const plan = await getRow(client, id)
    await assertVisible(scope, plan.project)
    const { rows } = await client.query(
      'SELECT * FROM project_plan_logs WHERE plan_id=$1 ORDER BY changed_at DESC, id DESC', [id])
    return rows
  } finally {
    client.release()
  }
}

export async function createPlan(body, user, scope) {
  await assertVisible(scope, body.project)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const calendarMaps = await getCalendarMaps([body.project])
    const calendarMap = calendarMapOf(calendarMaps, body.project)
    const metrics = planMetrics(body.start_date, body.end_date, calendarMap, body.hours)
    const id = `p${await nextId(client)}`
    const parentId = await assertParent(client, body.parent_id || null, body.project)
    const actualStart = dateStr(body.actual_start_date)
    const actualEnd = dateStr(body.actual_end_date)
    const status = statusWithActual(body.status, actualStart, actualEnd)
    const adjustedHours = round2(body.adjusted_hours)
    const actualHours = calcActualHours({ actual_start_date: actualStart, actual_end_date: actualEnd }, calendarMap)
    const completion = calcCompletion(metrics.hours, actualHours, adjustedHours)
    const dayRate = round2(body.day_rate)
    const amount = calcAmount(dayRate, metrics.man_days)
    const actualAmount = calcActualAmount(dayRate, actualHours, adjustedHours, actualStart, calendarMap)
    const people = await resolvePlanPersonRefs(body, body.project)
    await client.query(
      `INSERT INTO project_plans(id, project, seq_no, parent_id, title, owner, owner_code, assistant1, assistant1_codes,
         assistant2, assistant2_codes, status,
         start_date, end_date, actual_start_date, actual_end_date, completion_rate, adjusted_hours,
         hours, man_days, day_rate, amount, actual_amount, sort, note, category, predecessor, track,
         meeting_board, custom_fields, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)`,
      [id, body.project, body.seq_no || null, parentId, body.title, people.owner, people.owner_code,
        people.assistant1 || null, people.assistant1_codes, people.assistant2 || null, people.assistant2_codes, status,
        body.start_date || null, body.end_date || null,
        actualStart, actualEnd, completion.rate, adjustedHours,
        metrics.hours, metrics.man_days, dayRate, amount, actualAmount, Number(body.sort || 0), body.note || null,
        body.category || null, predecessorStr(body.predecessor),
        JSON.stringify(trackOf(body.track)), !!body.meeting_board,
        JSON.stringify(customFieldsOf(body.custom_fields)), user.username])
    await writePlanLogs(client, id, user, [['__create__', '', '创建计划']])
    await rollup(client, parentId)
    await client.query('COMMIT')
    const plan = await enrichedRow(client, await getRow(client, id), calendarMaps)
    await safeNotify(() => notifyPlanOwnerChange({ oldPlan: null, plan, actor: user.username }, client))
    return plan
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

async function updateFieldsInTx(client, id, current, body, calendarMaps, user, idMap = new Map()) {
  // 有下级的汇总任务禁止直接修改汇总字段；会议看板标记不参与汇总，允许单独维护
  if (current.has_children && !Object.keys(body).every((k) => ['id', 'project', 'seq_no', 'title', 'meeting_board'].includes(k))) return
  assertPlanDatesEditable(current, body)
  const project = body.project || current.project
  if (project !== current.project && (current.parent_id || current.has_children)) {
    throw new HttpError(400, ERR.VALIDATION, '有上下级关系的计划不能修改项目')
  }
  const calendarMap = calendarMapOf(calendarMaps, project)
  const start = body.start_date ?? current.start_date
  const end = body.end_date ?? current.end_date
  const metrics = planMetrics(start, end, calendarMap, body.hours ?? current.hours)
  // 有下级的汇总任务不允许直接填写实际日期，由下级汇总产生
  const isParent = !!current.has_children
  const actualStart = isParent || body.actual_start_date === undefined
    ? dateStr(current.actual_start_date) : dateStr(body.actual_start_date)
  const actualEnd = isParent || body.actual_end_date === undefined
    ? dateStr(current.actual_end_date) : dateStr(body.actual_end_date)
  const status = resolveUpdatedPlanStatus(current.status, body.status, actualStart, actualEnd)
  const category = body.category === undefined ? (current.category ?? null) : (body.category || null)
  const predecessor = body.predecessor === undefined
    ? (current.predecessor ?? null) : mapPredecessor(body.predecessor, idMap)
  const track = body.track === undefined ? trackOf(current.track) : trackOf(body.track)
  const customFields = body.custom_fields === undefined
    ? customFieldsOf(current.custom_fields) : customFieldsOf(body.custom_fields)
  const seqNo = body.seq_no === undefined ? (current.seq_no || null) : (body.seq_no || null)
  const adjustedHours = round2(body.adjusted_hours ?? current.adjusted_hours)
  const actualHours = calcActualHours({ actual_start_date: actualStart, actual_end_date: actualEnd }, calendarMap)
  const completionRate = calcCompletion(metrics.hours, actualHours, adjustedHours).rate
  const dayRate = round2(body.day_rate ?? current.day_rate)
  const amount = calcAmount(dayRate, metrics.man_days)
  const actualAmount = calcActualAmount(dayRate, actualHours, adjustedHours, actualStart, calendarMap)
  const people = await resolvePlanPersonRefs(body, project, current)
  const next = {
    project, seq_no: seqNo, title: body.title ?? current.title, owner: people.owner,
    owner_code: people.owner_code, assistant1: people.assistant1, assistant1_codes: people.assistant1_codes,
    assistant2: people.assistant2, assistant2_codes: people.assistant2_codes,
    start_date: start, end_date: end,
    actual_start_date: actualStart, actual_end_date: actualEnd, completion_rate: completionRate,
    adjusted_hours: adjustedHours,
    hours: metrics.hours, man_days: metrics.man_days, day_rate: dayRate, amount, actual_amount: actualAmount,
    sort: Number(body.sort ?? current.sort), status, note: body.note ?? current.note,
    category, predecessor, track, custom_fields: customFields,
    meeting_board: body.meeting_board === undefined ? !!current.meeting_board : !!body.meeting_board,
  }
  await client.query(
    `UPDATE project_plans SET project=$2, seq_no=$3, title=$4, owner=$5, owner_code=$6,
       assistant1=$7, assistant1_codes=$8, assistant2=$9, assistant2_codes=$10, status=$11,
       start_date=$12, end_date=$13, actual_start_date=$14, actual_end_date=$15, completion_rate=$16,
       adjusted_hours=$17, hours=$18, man_days=$19, day_rate=$20, amount=$21, actual_amount=$22,
       sort=$23, note=$24, category=$25, predecessor=$26, track=$27, custom_fields=$28,
       meeting_board=$29, updated_at=now()
     WHERE id=$1`,
    [id, next.project, seqNo, next.title, next.owner, next.owner_code,
      next.assistant1 || null, next.assistant1_codes, next.assistant2 || null, next.assistant2_codes, status,
      next.start_date, next.end_date, actualStart, actualEnd, completionRate, adjustedHours,
      next.hours, next.man_days, dayRate, amount, actualAmount, next.sort, next.note ?? null,
      category, predecessor, JSON.stringify(track), JSON.stringify(customFields), next.meeting_board])
  const changes = []
  for (const key of Object.keys(PLAN_FIELD_LABELS)) {
    if (key === '__create__' || key === 'parent_id') continue
    changes.push([key, current[key], next[key]])
  }
  const beforeCustom = customFieldsOf(current.custom_fields)
  for (const key of Object.keys(customFields)) {
    changes.push([key, beforeCustom[key], customFields[key]])
  }
  await writePlanLogs(client, id, user, changes)
}

export async function updatePlan(id, body, scope, user) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await getRow(client, id)
    const project = body.project || current.project
    await assertVisible(scope, project)
    const parentId = await assertParent(client,
      body.parent_id === undefined ? current.parent_id : (body.parent_id || null), project, id)
    const calendarMaps = await getCalendarMaps([project])
    await updateFieldsInTx(client, id, current, body, calendarMaps, user)
    await client.query('UPDATE project_plans SET parent_id=$2 WHERE id=$1', [id, parentId])
    if (current.parent_id !== parentId) {
      await writePlanLogs(client, id, user, [['parent_id', current.parent_id, parentId]])
    }
    await rollup(client, id)
    if (current.parent_id && current.parent_id !== parentId) await rollup(client, current.parent_id)
    await client.query('COMMIT')
    const plan = await getRow(client, id)
    await safeNotify(() => notifyPlanOwnerChange({ oldPlan: current, plan, actor: user.username }, client))
    return enrichedRow(client, plan, calendarMaps)
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

// 批量保存：新增行可携带 tmp-* 临时 ID，供同一批次内的 parent_id / predecessor 互相引用
export async function batchSavePlans(rows, user, scope) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let seq = await nextId(client)
    const assigned = rows.map((row) => {
      const isNew = !row.id || String(row.id).startsWith('tmp-')
      return { row, id: isNew ? `p${seq++}` : String(row.id), isNew }
    })
    const tempMap = new Map(assigned.filter((a) => a.isNew && a.row.id)
      .map((a) => [String(a.row.id), a.id]))
    const existingIds = assigned.filter((a) => !a.isNew).map((a) => a.id)
    const { rows: existingProjects } = existingIds.length
      ? await client.query('SELECT id, project FROM project_plans WHERE id = ANY($1)', [existingIds])
      : { rows: [] }
    const projectById = new Map(existingProjects.map((r) => [String(r.id), r.project]))
    const ownerChanges = []
    const calendarMaps = await getCalendarMaps(
      assigned.map((a) => a.row.project || projectById.get(a.id)))

    for (const a of assigned.filter((x) => x.isNew)) {
      const b = a.row
      await assertVisible(scope, b.project)
      const calendarMap = calendarMapOf(calendarMaps, b.project)
      const metrics = planMetrics(b.start_date, b.end_date, calendarMap, b.hours)
      const actualStart = dateStr(b.actual_start_date)
      const actualEnd = dateStr(b.actual_end_date)
      const status = resolveUpdatedPlanStatus('', b.status, actualStart, actualEnd)
      const adjustedHours = round2(b.adjusted_hours)
      const actualHours = calcActualHours({ actual_start_date: actualStart, actual_end_date: actualEnd }, calendarMap)
      const completion = calcCompletion(metrics.hours, actualHours, adjustedHours)
      const dayRate = round2(b.day_rate)
      const amount = calcAmount(dayRate, metrics.man_days)
      const actualAmount = calcActualAmount(dayRate, actualHours, adjustedHours, actualStart, calendarMap)
      const people = await resolvePlanPersonRefs(b, b.project)
      await client.query(
        `INSERT INTO project_plans(id, project, seq_no, title, owner, owner_code, assistant1, assistant1_codes,
           assistant2, assistant2_codes, status,
           start_date, end_date, actual_start_date, actual_end_date, completion_rate, adjusted_hours,
           hours, man_days, day_rate, amount, actual_amount, sort, note, category, predecessor, track,
           meeting_board, custom_fields, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [a.id, b.project, b.seq_no || null, b.title, people.owner, people.owner_code,
          people.assistant1 || null, people.assistant1_codes, people.assistant2 || null, people.assistant2_codes,
          status, b.start_date || null, b.end_date || null,
          actualStart, actualEnd, completion.rate, adjustedHours,
          metrics.hours, metrics.man_days, dayRate, amount, actualAmount,
          Number(b.sort || 0), b.note || null, b.category || null,
          mapPredecessor(b.predecessor, tempMap), JSON.stringify(trackOf(b.track)),
          !!b.meeting_board, JSON.stringify(customFieldsOf(b.custom_fields)), user.username])
      await writePlanLogs(client, a.id, user, [['__create__', '', '创建计划']])
      ownerChanges.push({ id: a.id, oldPlan: null })
    }

    const parents = new Set()
    for (const a of assigned) {
      const b = a.row
      await assertVisible(scope, b.project)
      const current = a.isNew ? null : await getRow(client, a.id)
      const project = b.project || current?.project
      const rawParent = b.parent_id === undefined ? (current?.parent_id || null) : b.parent_id
      const parentId = await assertParent(client,
        rawParent ? (tempMap.get(String(rawParent)) || String(rawParent)) : null, project, a.id)
      if (a.isNew) {
        if (parentId) await client.query('UPDATE project_plans SET parent_id=$2 WHERE id=$1', [a.id, parentId])
      } else {
        await updateFieldsInTx(client, a.id, current, b, calendarMaps, user, tempMap)
        ownerChanges.push({ id: a.id, oldPlan: current })
        if (current.parent_id !== parentId) {
          await client.query('UPDATE project_plans SET parent_id=$2 WHERE id=$1', [a.id, parentId])
          await writePlanLogs(client, a.id, user, [['parent_id', current.parent_id, parentId]])
        }
        if (current.parent_id) parents.add(current.parent_id)
      }
      if (parentId) parents.add(parentId)
    }
    for (const parentId of parents) await rollup(client, parentId)
    await client.query('COMMIT')
    await safeNotify(async () => {
      for (const change of ownerChanges) {
        await notifyPlanOwnerChange({ oldPlan: change.oldPlan, plan: await getRow(client, change.id), actor: user.username }, client)
      }
    })
    return assigned.map((a) => a.id)
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

export async function deletePlan(id, scope) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await getRow(client, id)
    await assertVisible(scope, current.project)
    const ids = await descendants(client, id)
    await client.query('DELETE FROM project_plans WHERE id = ANY($1::text[])', [ids])
    await rollup(client, current.parent_id)
    const { rows: remaining } = await client.query(
      'SELECT 1 FROM project_plans WHERE project=$1 LIMIT 1', [current.project])
    if (shouldClearPlanVersions(remaining.length)) {
      await client.query('DELETE FROM project_plan_versions WHERE project=$1', [current.project])
    }
    await client.query('COMMIT')
    return { deleted: ids.length }
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

function parseDate(v) {
  if (!v) return null
  if (v instanceof Date) return toDateStr(v, null)
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
  const s = String(v).trim()
  return DATE_RE.test(s) ? s.slice(0, 10) : null
}

// 计划导入/导出字段：与 Excel 表头一一对应，导出的文件可直接重新导入
const PLAN_FIELDS = [
  { key: 'key', label: '编号（导入用）' },
  { key: 'project', label: '项目' },
  { key: 'seqNo', label: '序号' },
  { key: 'parentKey', label: '上级编号' },
  { key: 'title', label: '计划名称' },
  { key: 'category', label: '分类' },
  { key: 'predKeys', label: '前置任务编号' },
  { key: 'owner', label: '负责人' },
  { key: 'owner_code', label: '负责人编码' },
  { key: 'assistant1', label: '配合人1' },
  { key: 'assistant1_codes', label: '配合人1编码' },
  { key: 'assistant2', label: '配合人2' },
  { key: 'assistant2_codes', label: '配合人2编码' },
  { key: 'start_date', label: '开始日期' },
  { key: 'end_date', label: '结束日期' },
  { key: 'actual_start_date', label: '实际开始日期' },
  { key: 'actual_end_date', label: '实际完成日期' },
  { key: 'actual_hours', label: '实际工时' },
  { key: 'adjusted_hours', label: '调整工时' },
  { key: 'completion_rate', label: '完成比例' },
  { key: 'hours', label: '工时' },
  { key: 'man_days', label: '人天' },
  { key: 'day_rate', label: '人天单价' },
  { key: 'planned_amount', label: '计划金额' },
  { key: 'actual_amount', label: '实际金额' },
  { key: 'status', label: '状态' },
  { key: 'note', label: '备注' },
  { key: 'sort', label: '排序' },
]
const PLAN_KEYS = PLAN_FIELDS.map((f) => f.key)
const PLAN_LABELS = Object.fromEntries(PLAN_FIELDS.map(({ key, label }) => [key, label]))
const PLAN_HEADER_TO_KEY = Object.fromEntries(PLAN_FIELDS.map(({ key, label }) => [label, key]))
const PLAN_REQUIRED = ['project', 'title']
const PLAN_MAX_LEN = {
  project: 32, title: 255, parentKey: 32, seqNo: 64, category: 100,
  owner: 64, owner_code: 32, assistant1: 255, assistant1_codes: 255, assistant2: 255, assistant2_codes: 255, status: 32,
}

export const planImportFields = () => PLAN_FIELDS.map(({ key, label }) => ({ key, label }))

export async function exportPlans(scope, project, req) {
  const all = await listPlans(scope, project)
  const limit = await getPlanExportLimit(project, scope, req)
  const list = limit > 0 ? all.slice(0, limit) : all
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('项目计划')
  ws.columns = PLAN_FIELDS.map(({ key, label }) => ({
    header: label, key, width: ['title', 'note'].includes(key) ? 32 : 16,
  }))
  for (const r of list) {
    ws.addRow({
      key: r.id,
      project: r.project,
      seqNo: r.seq_no || '',
      parentKey: r.parent_id || '',
      title: r.title,
      category: r.category || '',
      predKeys: predecessorStr(r.predecessor) || '',
      owner: r.owner || '',
      owner_code: r.owner_code || '',
      assistant1: r.assistant1 || '',
      assistant1_codes: (r.assistant1_codes || []).join(','),
      assistant2: r.assistant2 || '',
      assistant2_codes: (r.assistant2_codes || []).join(','),
      start_date: r.start_date || '',
      end_date: r.end_date || '',
      actual_start_date: r.actual_start_date || '',
      actual_end_date: r.actual_end_date || '',
      actual_hours: Number(r.actual_hours || 0),
      adjusted_hours: Number(r.adjusted_hours || 0),
      completion_rate: Number(r.completion_rate || 0),
      hours: r.hours || 0,
      man_days: r.man_days || 0,
      day_rate: Number(r.day_rate || 0),
      planned_amount: Number(r.planned_amount ?? r.amount ?? 0),
      actual_amount: Number(r.actual_amount || 0),
      status: r.status || '未开始',
      note: r.note || '',
      sort: r.sort || 0,
    })
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// mapping: { 字段key: Excel表头文字 }，由前端字段对照界面提交；无 mapping 时按默认表头自动映射
export async function importPlans(buffer, user, scope, mapping) {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(buffer)
  } catch (e) {
    throw await structuralFail(buffer, `Excel 文件解析失败：${e.message}`)
  }
  const ws = wb.worksheets[0]
  if (!ws) throw await structuralFail(buffer, '文件无工作表')

  let headers
  try {
    headers = await readHeaders(buffer)
  } catch {
    throw await structuralFail(buffer, '首行未找到表头，请把表头放在第 1 行')
  }
  const headerCols = new Map(headers.map((h) => [h.label, h.col]))
  const colMap = {}
  if (mapping && Object.keys(mapping).length) {
    for (const [key, label] of Object.entries(mapping)) {
      if (!PLAN_KEYS.includes(key) || !label) continue
      const col = headerCols.get(String(label))
      if (!col) throw await structuralFail(buffer, `映射的源列「${label}」已不在文件中，请重新选择文件`)
      colMap[key] = col
    }
  } else {
    for (const [label, key] of Object.entries(PLAN_HEADER_TO_KEY)) {
      if (headerCols.has(label)) colMap[key] = headerCols.get(label)
    }
  }
  const missing = PLAN_REQUIRED.filter((f) => !colMap[f])
  if (missing.length) {
    throw await structuralFail(buffer, `未映射必填列：${missing.map((f) => PLAN_LABELS[f]).join('、')}`)
  }
  const hasSortMapping = !!colMap.sort

  const errors = []
  const allRows = []
  const { rows: projectRows } = await pool.query('SELECT code FROM projects')
  const projectCodes = new Set(projectRows.map((row) => row.code))
  const calendarMaps = await getCalendarMaps([...projectCodes])
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const vals = ws.getRow(r).values
    const obj = { row: r }
    let hasValue = false
    for (const [key, col] of Object.entries(colMap)) {
      obj[key] = cellValue(vals[col])
      if (obj[key]) hasValue = true
    }
    if (!hasValue) continue
    for (const f of PLAN_REQUIRED) {
      if (!obj[f]) errors.push({ row: r, field: PLAN_LABELS[f], message: '必填' })
    }
    for (const [f, max] of Object.entries(PLAN_MAX_LEN)) {
      if (!obj[f]) continue
      const len = [...obj[f]].length
      if (len > max) {
        errors.push({ row: r, field: PLAN_LABELS[f], message: `内容过长（最多 ${max} 字，当前 ${len} 字）` })
      }
    }
    if (obj.project) {
      const project = String(obj.project).trim()
      if (!projectCodes.has(project)) {
        errors.push({ row: r, field: '项目', message: `项目 ${project} 不存在` })
      } else if (scope && !scope.includes(project)) {
        errors.push({ row: r, field: '项目', message: `无权访问项目 ${project}` })
      }
    }
    const start_date = parseDate(obj.start_date)
    const end_date = parseDate(obj.end_date)
    const actual_start_date = parseDate(obj.actual_start_date)
    const actual_end_date = parseDate(obj.actual_end_date)
    for (const [f, raw, parsed] of [
      ['start_date', obj.start_date, start_date], ['end_date', obj.end_date, end_date],
      ['actual_start_date', obj.actual_start_date, actual_start_date],
      ['actual_end_date', obj.actual_end_date, actual_end_date],
    ]) {
      if (raw && !parsed) {
        errors.push({ row: r, field: PLAN_LABELS[f], message: `日期格式非法：${raw}（应为 YYYY-MM-DD）` })
      }
    }
    const adjustedHours = round2(obj.adjusted_hours)
    if (obj.adjusted_hours && (Number.isNaN(Number(obj.adjusted_hours))
      || Math.abs(Number(obj.adjusted_hours)) > 99999999.99)) {
      errors.push({ row: r, field: '调整工时', message: '须为 -99999999.99~99999999.99 的数字' })
    }
    const dayRate = round2(obj.day_rate)
    if (obj.day_rate && (Number.isNaN(Number(obj.day_rate)) || Number(obj.day_rate) < 0
      || Number(obj.day_rate) > 99999999.99)) {
      errors.push({ row: r, field: '人天单价', message: '须为 0~99999999.99 的数字' })
    }
    const hours = Number(obj.hours) || 0
    const manDays = Number(obj.man_days) || 0
    if (obj.hours && (Number.isNaN(Number(obj.hours)) || hours < 0 || hours > 99999999.99)) {
      errors.push({ row: r, field: '工时', message: '须为 0~99999999.99 的数字' })
    }
    if (obj.man_days && (Number.isNaN(Number(obj.man_days)) || manDays < 0 || manDays > 99999999.99)) {
      errors.push({ row: r, field: '人天', message: '须为 0~99999999.99 的数字' })
    }
    if (obj.sort && !Number.isInteger(Number(obj.sort))) {
      errors.push({ row: r, field: '排序', message: '须为整数' })
    }
    const calendarMap = calendarMapOf(calendarMaps, obj.project)
    const metrics = calcPlanMetrics(start_date, end_date, calendarMap)
    const hasRange = !!(start_date && end_date)
    const totalHours = hasRange ? metrics.hours : hours
    const completionRate = calcCompletion(totalHours,
      calcActualHours({ actual_start_date, actual_end_date }, calendarMap), adjustedHours).rate
    // Excel 以姓名为主，编码列可直接填人员编码；两者同时存在时编码优先。
    const people = await resolvePlanPersonRefs({
      owner: obj.owner ? String(obj.owner).trim() : undefined,
      owner_code: obj.owner_code ? String(obj.owner_code).trim() : undefined,
      assistant1: obj.assistant1 ? String(obj.assistant1).trim() : undefined,
      assistant1_codes: splitNames(obj.assistant1_codes),
      assistant2: obj.assistant2 ? String(obj.assistant2).trim() : undefined,
      assistant2_codes: splitNames(obj.assistant2_codes),
    }, obj.project)
    allRows.push({
      row: r,
      key: obj.key ? String(obj.key).trim() : '',
      project: obj.project ? String(obj.project).trim() : '',
      seqNo: obj.seqNo ? String(obj.seqNo).trim() : '',
      title: obj.title ? String(obj.title).trim() : '',
      parentKey: obj.parentKey ? String(obj.parentKey).trim() : '',
      predKeys: obj.predKeys ? String(obj.predKeys).split(/[,，]/).map((s) => s.trim()).filter(Boolean) : [],
      category: obj.category ? String(obj.category).trim() : null,
      owner: people.owner,
      owner_code: people.owner_code,
      assistant1: people.assistant1 || null,
      assistant1_codes: people.assistant1_codes,
      assistant2: people.assistant2 || null,
      assistant2_codes: people.assistant2_codes,
      start_date, end_date, actual_start_date, actual_end_date,
      completion_rate: completionRate, adjusted_hours: adjustedHours,
      // 有起止日期时工时/人天一律按工作日历重算；无日期时人天默认 0
      hours: hasRange ? metrics.hours : hours,
      man_days: hasRange ? metrics.man_days : 0,
      day_rate: dayRate,
      amount: calcAmount(dayRate, hasRange ? metrics.man_days : 0),
      actual_amount: calcActualAmount(dayRate,
        calcActualHours({ actual_start_date, actual_end_date }, calendarMap),
        adjustedHours, actual_start_date, calendarMap),
      status: statusWithActual(obj.status ? String(obj.status).trim() : '', actual_start_date, actual_end_date),
      note: obj.note ? String(obj.note).trim() : null,
      // 未映射“排序”列时，用 Excel 行号保证导入顺序可复现；同一事务 created_at 相同，不能再靠 id 排序。
      sort: hasSortMapping && obj.sort !== '' && Number.isInteger(Number(obj.sort)) ? Number(obj.sort) : r,
    })
  }
  if (!allRows.length) throw await structuralFail(buffer, '无有效数据行')

  // 序号推导层级：1.2 的上级为 1，1.2.3 的上级为 1.2；序号优先于“上级编号”列
  const seqKeyMap = new Map()
  for (const row of allRows) {
    if (row.seqNo && !seqKeyMap.has(row.seqNo)) {
      seqKeyMap.set(row.seqNo, row.key || `__seq_${row.seqNo}`)
    }
  }
  for (const row of allRows) {
    if (!row.seqNo) continue
    const parts = row.seqNo.split('.').filter(Boolean)
    if (parts.length <= 1) continue
    const parentSeq = parts.slice(0, -1).join('.')
    if (seqKeyMap.has(parentSeq)) row.parentKey = seqKeyMap.get(parentSeq)
    else if (!row.parentKey) errors.push({ row: row.row, field: '序号', message: `上级序号 ${parentSeq} 不在本次导入数据中` })
  }

  // 任务名称按前端编辑规则补全直接上级名称前缀（与前端 NAME_SEP 一致）
  const NAME_SEP = ' / '
  const rowByKey = new Map()
  for (const row of allRows) {
    if (row.key) rowByKey.set(row.key, row)
    if (row.seqNo) rowByKey.set(`__seq_${row.seqNo}`, row)
  }
  for (let pass = 0; pass < allRows.length; pass += 1) {
    let changed = false
    for (const row of allRows) {
      if (!row.parentKey) continue
      const parent = rowByKey.get(row.parentKey)
      if (!parent) continue
      const prefix = String(parent.title || '').trim()
      if (!prefix) continue
      const full = `${prefix}${NAME_SEP}`
      const clean = String(row.title || '').trim()
      if (clean && !clean.startsWith(full)) {
        row.title = `${full}${clean}`
        changed = true
      }
    }
    if (!changed) break
  }
  for (const row of allRows) {
    if ([...row.title].length > 255) {
      errors.push({ row: row.row, field: '计划名称', message: '补全上级名称后超过 255 字' })
    }
  }

  // 未填前置任务时，按导入顺序取同项目前一条有完成时间的记录作为前置；
  // 开始时间始终保留 Excel 导入值，不由该规则改写
  for (let i = 0; i < allRows.length; i += 1) {
    const row = allRows[i]
    if (row.predKeys.length) continue
    let prev = null
    for (let j = i - 1; j >= 0; j -= 1) {
      const candidate = allRows[j]
      if (candidate.project === row.project && candidate.end_date) {
        prev = candidate
        break
      }
    }
    if (!prev) continue
    const key = prev.key || (prev.seqNo ? `__seq_${prev.seqNo}` : '')
    if (!key) continue
    row.predKeys = [key]
  }

  // 层级引用必须在本次导入数据内可解析，否则整行进入失败清单，不写入半截数据
  const allKeys = new Set(allRows.flatMap((r) => [r.key, r.seqNo ? `__seq_${r.seqNo}` : ''].filter(Boolean)))
  for (const row of allRows) {
    if (row.parentKey && !allKeys.has(row.parentKey)) {
      errors.push({ row: row.row, field: '上级编号', message: `上级编号 ${row.parentKey} 不在本次导入数据中` })
    }
    const missingPreds = row.predKeys.filter((k) => !allKeys.has(k))
    if (missingPreds.length) {
      errors.push({ row: row.row, field: '前置任务编号', message: `编号 ${missingPreds.join('、')} 不在本次导入数据中` })
    }
  }
  const valid = allRows.filter((row) => !errors.some((e) => e.row === row.row))

  const client = await pool.connect()
  const parents = new Set()
  try {
    await client.query('BEGIN')
    let seq = await nextId(client)
    const idByKey = new Map()
    const idList = []
    for (const r of valid) {
      const id = `p${seq++}`
      idList.push(id)
      if (r.key) idByKey.set(r.key, id)
      if (r.seqNo) idByKey.set(`__seq_${r.seqNo}`, id)
      await client.query(
        `INSERT INTO project_plans(id, project, seq_no, title, owner, owner_code, assistant1, assistant1_codes,
           assistant2, assistant2_codes, status,
           start_date, end_date, actual_start_date, actual_end_date, completion_rate, adjusted_hours,
           hours, man_days, day_rate, amount, actual_amount, sort, note, category, predecessor, track, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
        [id, r.project, r.seqNo || null, r.title, r.owner, r.owner_code, r.assistant1, r.assistant1_codes,
          r.assistant2, r.assistant2_codes, r.status,
          r.start_date, r.end_date, r.actual_start_date, r.actual_end_date, r.completion_rate, r.adjusted_hours,
          r.hours, r.man_days, r.day_rate, r.amount, r.actual_amount, r.sort, r.note, r.category,
          null, JSON.stringify([]), user.username])
      await writePlanLogs(client, id, user, [['__create__', '', '导入计划']])
    }
    for (let i = 0; i < valid.length; i += 1) {
      const row = valid[i]
      if (row.parentKey) {
        const parentId = idByKey.get(row.parentKey)
        if (parentId) {
          try {
            await assertParent(client, parentId, row.project, idList[i])
            await client.query('UPDATE project_plans SET parent_id=$2 WHERE id=$1', [idList[i], parentId])
            parents.add(parentId)
          } catch (e) {
            errors.push({ row: row.row, field: '上级编号', message: e.message })
          }
        }
      }
      const preds = row.predKeys.map((k) => idByKey.get(k)).filter(Boolean)
      if (preds.length) {
        await client.query('UPDATE project_plans SET predecessor=$2 WHERE id=$1', [idList[i], preds.join(',')])
      }
    }
    for (const parentId of parents) await rollup(client, parentId)
    await client.query('COMMIT')
    await safeNotify(async () => {
      for (const id of idList) {
        await notifyPlanOwnerChange({ oldPlan: null, plan: await getRow(client, id), actor: user.username }, client)
      }
    })
  } catch (e) {
    await client.query('ROLLBACK')
    if (e.httpStatus) throw e
    console.error('[plan-import] 写入失败:', e.message)
    throw new HttpError(400, ERR.VALIDATION, `导入写入失败：${e.message}`)
  } finally {
    client.release()
  }

  const failedRows = allRows.filter((row) => errors.some((e) => e.row === row.row))
  const failUrl = failedRows.length ? await buildFailFile(buffer, ws, headers, failedRows, errors) : null
  return { imported: valid.length, failed: failedRows.length, errors, failUrl }
}
