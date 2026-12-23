// 首页工作台服务（见 docs/API契约.md 第 4 节）：KPI / 预警 / 通知 / 待办
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { getTodoRulesMap } from './settings.js'
import { parseProjectFilter, scopeWhere } from '../utils/projectFilter.js'
import { toDateStr } from '../utils/date.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import {
  text, uniqueText, personNameByCode, resolvePersonRef, resolvePersonRefs, namesByCodes,
} from './personnelRefs.js'

const csvValues = parseProjectFilter

// 全项目角色（管理员/项目经理，含显式配置全部项目的情况）看项目内全部人员；
// 其他人员只看与自己相关的记录。
function isPersonScoped(profile, scope) {
  return !!(profile?.personnel_code || profile?.person) && scope !== null && !profile.perms.includes('PROJECT_ALL')
}

// 当前用户的人员引用：编码优先，旧账号无编码时按姓名兜底解析。
async function profileRef(profile) {
  if (!profile) return { code: '', name: '' }
  const code = text(profile.personnel_code)
  const name = text(profile.person)
  if (code) return { code, name: await personNameByCode(code) || name }
  if (!name) return { code: '', name: '' }
  const ref = await resolvePersonRef({ name }, { projects: profile.projects })
  return { code: ref.code, name: ref.name }
}

// 首页统计的公共过滤：可见项目范围 + 所选项目 + 本人负责/开发/提交的问题
async function buildWhere(scope, filters = {}, alias = 'i', profile = null) {
  const clauses = []
  const params = []
  const scoped = scopeWhere(scope, `${alias}.project`, params.length + 1)
  if (scoped.clause) { params.push(...scoped.params); clauses.push(scoped.clause) }
  const projects = csvValues(filters.project)
  if (projects.length) {
    params.push(projects)
    clauses.push(`${alias}.project = ANY($${params.length})`)
  }
  const personActive = isPersonScoped(profile, scope)
  if (personActive) {
    const ref = await profileRef(profile)
    const refs = uniqueText([ref.code, ref.name])
    if (refs.length) {
      const idx = params.push(refs)
      const cols = ['owner', 'developer', 'reporter'].flatMap((k) => [`${alias}.${k}_code`, `${alias}.${k}`])
      clauses.push(`(${cols.map((c) => `${c} = ANY($${idx}::text[])`).join(' OR ')})`)
    }
  }
  return {
    sql: clauses.length ? clauses.join(' AND ') : 'TRUE',
    params, projects, personActive,
  }
}

// 项目计划预警过滤：可见项目 + 所选项目 + 本人负责/配合的计划。
async function buildPlanWhere(scope, filters = {}, profile = null) {
  const clauses = []
  const params = []
  const scoped = scopeWhere(scope, 'p.project', params.length + 1)
  if (scoped.clause) { params.push(...scoped.params); clauses.push(scoped.clause) }
  const projects = csvValues(filters.project)
  if (projects.length) {
    params.push(projects)
    clauses.push(`p.project = ANY($${params.length})`)
  }
  if (isPersonScoped(profile, scope)) {
    const ref = await profileRef(profile)
    const refs = uniqueText([ref.code, ref.name])
    if (refs.length) {
      const idx = params.push(refs)
      clauses.push(`(p.owner_code = ANY($${idx}::text[]) OR p.owner = ANY($${idx}::text[])
        OR $${idx}::text[] && COALESCE(p.assistant1_codes, '{}'::text[])
        OR $${idx}::text[] && COALESCE(p.assistant2_codes, '{}'::text[])
        OR p.assistant1 = ANY($${idx}::text[]) OR p.assistant2 = ANY($${idx}::text[]))`)
    }
  }
  return { sql: clauses.length ? clauses.join(' AND ') : 'TRUE', params }
}

// ---------- KPI ----------
export async function summary(scope, filters = {}, profile = null) {
  const w = await buildWhere(scope, filters, 'i', profile)
  const filtered = w.projects.length > 0 || w.personActive
  const statuses = (await pool.query(
    "SELECT value FROM dict_items WHERE dict_key='status' ORDER BY sort, id")).rows.map((r) => r.value)
  const projQuery = filtered
    ? pool.query(`SELECT count(DISTINCT i.project)::int AS c FROM issues i WHERE ${w.sql}`, w.params)
    : scope
      ? pool.query('SELECT count(*)::int AS c FROM projects WHERE code = ANY($1)', [scope])
      : pool.query('SELECT count(*)::int AS c FROM projects')
  const [proj, total, byStatus, byPriority, overdue] = await Promise.all([
    projQuery,
    pool.query(`SELECT count(*)::int AS c FROM issues i WHERE ${w.sql}`, w.params),
    pool.query(`SELECT status, count(*)::int AS c FROM issues i WHERE ${w.sql} GROUP BY status`, w.params),
    pool.query(`SELECT priority, count(*)::int AS c FROM issues i WHERE ${w.sql} GROUP BY priority`, w.params),
    pool.query(`SELECT count(*)::int AS c FROM issues i
                WHERE ${w.sql} AND i.plan_end < CURRENT_DATE
                  AND i.status NOT IN ('已解决','关闭')`, w.params),
  ])
  const statusMap = Object.fromEntries(byStatus.rows.map((r) => [r.status, r.c]))
  const prioMap = Object.fromEntries(byPriority.rows.map((r) => [r.priority, r.c]))
  return {
    projectCount: proj.rows[0].c,
    issueTotal: total.rows[0].c,
    byStatus: Object.fromEntries(statuses.map((s) => [s, statusMap[s] || 0])),
    byPriority: { C: prioMap.C || 0, H: prioMap.H || 0, M: prioMap.M || 0, L: prioMap.L || 0 },
    overdueCount: overdue.rows[0].c,
  }
}

// Date → 本地 YYYY-MM-DD（统一工具，避免 UTC 偏移一天）
const ymd = (v) => toDateStr(v, '')

// ---------- 预警（按 alert_rules 的项目级配置计算，具体项目覆盖全局 ALL） ----------
export async function alerts(scope, filters = {}, profile = null) {
  const [{ rows: rules }, { rows: projectRows }] = await Promise.all([
    pool.query('SELECT id, key, days, enabled, projects FROM alert_rules'),
    pool.query('SELECT code FROM projects'),
  ])
  const allProjects = projectRows.map((r) => r.code)
  // 每个项目取一条生效规则：项目级规则（含关闭）覆盖全局 ALL 规则。
  const effectiveRules = (key) => {
    const list = rules.filter((r) => r.key === key)
    const allOn = list.find((r) => r.enabled && (r.projects || []).includes('ALL'))
    const byProject = new Map()
    if (allOn) for (const p of allProjects) byProject.set(p, allOn)
    for (const rule of list) {
      for (const p of (rule.projects || []).filter((x) => x !== 'ALL')) {
        if (rule.enabled) byProject.set(p, rule)
        else byProject.delete(p)
      }
    }
    const groups = new Map()
    for (const [project, rule] of byProject) {
      const k = `${rule.id}:${rule.days ?? ''}`
      if (!groups.has(k)) groups.set(k, { rule, projects: [] })
      groups.get(k).projects.push(project)
    }
    return [...groups.values()]
  }

  const out = []
  const w = await buildWhere(scope, filters, 'i', profile)
  const projectClause = (group) => {
    const idx = w.params.length + 1
    return { sql: `i.project = ANY($${idx}::text[])`, param: group.projects, dayIdx: idx + 1 }
  }

  for (const group of effectiveRules('overdue')) {
    const c = projectClause(group)
    const { rows } = await pool.query(
      `SELECT project, seq, "desc", plan_end FROM issues i
       WHERE ${w.sql} AND ${c.sql} AND i.plan_end < CURRENT_DATE AND i.status NOT IN ('已解决','关闭')
       ORDER BY i.plan_end`, [...w.params, c.param])
    for (const r of rows) {
      out.push({ type: 'overdue', module: 'issue', project: r.project, level: 'high',
        text: `问题 #${r.seq} 预计完成 ${ymd(r.plan_end)} 已过期且未关闭`, issueSeq: r.seq })
    }
  }

  for (const group of effectiveRules('highPause')) {
    const c = projectClause(group)
    const { rows } = await pool.query(
      `SELECT project, seq, "desc", priority, status FROM issues i
       WHERE ${w.sql} AND ${c.sql} AND i.priority IN ('C','H') AND i.status IN ('未开始','暂停')
       ORDER BY i.seq`, [...w.params, c.param])
    for (const r of rows) {
      out.push({ type: 'highPause', module: 'issue', project: r.project, level: 'mid',
        text: `问题 #${r.seq} ${r.desc}：高优先级（${r.priority}）且状态为「${r.status}」，长期未推进`, issueSeq: r.seq })
    }
  }

  for (const group of effectiveRules('custTest')) {
    const c = projectClause(group)
    const days = group.rule.days || 7
    const { rows } = await pool.query(
      `SELECT project, seq, "desc" FROM issues i
       WHERE ${w.sql} AND ${c.sql} AND i.customer_test = '是' AND i.status = '已解决'
         AND i.customer_test_done IS NULL
         AND i.resolved_at <= CURRENT_DATE - $${c.dayIdx}::int
       ORDER BY i.resolved_at`, [...w.params, c.param, days])
    for (const r of rows) {
      out.push({ type: 'custTest', module: 'issue', project: r.project, level: 'low',
        text: `问题 #${r.seq} ${r.desc}：已解决但客户测试超 ${days} 天未完成`, issueSeq: r.seq })
    }
  }

  for (const group of effectiveRules('unresolvedHigh')) {
    const c = projectClause(group)
    const days = group.rule.days || 14
    const { rows } = await pool.query(
      `SELECT project, seq, "desc", priority FROM issues i
       WHERE ${w.sql} AND ${c.sql} AND i.priority IN ('C','H') AND i.status NOT IN ('已解决','关闭')
         AND i.reported_at <= CURRENT_DATE - $${c.dayIdx}::int
       ORDER BY i.reported_at`, [...w.params, c.param, days])
    for (const r of rows) {
      out.push({ type: 'unresolvedHigh', module: 'issue', project: r.project, level: 'high',
        text: `问题 #${r.seq} ${r.desc}：高优先级（${r.priority}）已登记超 ${days} 天仍未解决`, issueSeq: r.seq })
    }
  }

  for (const group of effectiveRules('noOwner')) {
    const c = projectClause(group)
    const days = group.rule.days || 7
    const { rows } = await pool.query(
      `SELECT project, seq, "desc" FROM issues i
       WHERE ${w.sql} AND ${c.sql}
         AND COALESCE(i.owner_code, '') = '' AND (i.owner IS NULL OR btrim(i.owner) = '')
         AND i.reported_at <= CURRENT_DATE - $${c.dayIdx}::int
       ORDER BY i.reported_at`, [...w.params, c.param, days])
    for (const r of rows) {
      out.push({ type: 'noOwner', module: 'issue', project: r.project, level: 'mid',
        text: `问题 #${r.seq} ${r.desc}：已登记超 ${days} 天仍未指定负责人`, issueSeq: r.seq })
    }
  }

  // 项目计划预警：与问题规则共用项目级覆盖逻辑，按 key 前缀区分单据类型。
  const pw = await buildPlanWhere(scope, filters, profile)
  const planClause = (group) => {
    const idx = pw.params.length + 1
    return { sql: `p.project = ANY($${idx}::text[])`, param: group.projects, dayIdx: idx + 1 }
  }
  for (const group of effectiveRules('planOverdue')) {
    const c = planClause(group)
    const { rows } = await pool.query(
      `SELECT project, id, title, end_date FROM project_plans p
       WHERE ${pw.sql} AND ${c.sql} AND p.end_date < CURRENT_DATE AND p.actual_end_date IS NULL
       ORDER BY p.end_date`, [...pw.params, c.param])
    for (const r of rows) {
      out.push({ type: 'planOverdue', module: 'plan', project: r.project, level: 'high',
        text: `计划「${r.title}」预计完成 ${ymd(r.end_date)} 已过期且未完成`, planId: r.id })
    }
  }

  for (const group of effectiveRules('planNoOwner')) {
    const c = planClause(group)
    const days = group.rule.days || 7
    const { rows } = await pool.query(
      `SELECT project, id, title FROM project_plans p
       WHERE ${pw.sql} AND ${c.sql}
         AND COALESCE(p.owner_code, '') = '' AND (p.owner IS NULL OR btrim(p.owner) = '')
         AND COALESCE(p.start_date, p.created_at::date) <= CURRENT_DATE - $${c.dayIdx}::int
       ORDER BY p.created_at`, [...pw.params, c.param, days])
    for (const r of rows) {
      out.push({ type: 'planNoOwner', module: 'plan', project: r.project, level: 'mid',
        text: `计划「${r.title}」已超过 ${days} 天仍未指定负责人`, planId: r.id })
    }
  }

  for (const group of effectiveRules('planNotStarted')) {
    const c = planClause(group)
    const { rows } = await pool.query(
      `SELECT project, id, title, start_date FROM project_plans p
       WHERE ${pw.sql} AND ${c.sql} AND p.start_date <= CURRENT_DATE
         AND p.actual_start_date IS NULL AND p.status = '未开始'
       ORDER BY p.start_date`, [...pw.params, c.param])
    for (const r of rows) {
      out.push({ type: 'planNotStarted', module: 'plan', project: r.project, level: 'mid',
        text: `计划「${r.title}」计划开始 ${ymd(r.start_date)} 但仍未开始`, planId: r.id })
    }
  }

  for (const group of effectiveRules('planStalled')) {
    const c = planClause(group)
    const days = group.rule.days || 7
    const { rows } = await pool.query(
      `SELECT project, id, title, completion_rate FROM project_plans p
       WHERE ${pw.sql} AND ${c.sql} AND p.actual_start_date IS NOT NULL AND p.actual_end_date IS NULL
         AND p.actual_start_date <= CURRENT_DATE - $${c.dayIdx}::int
         AND COALESCE(p.completion_rate, 0) < 50
       ORDER BY p.actual_start_date`, [...pw.params, c.param, days])
    for (const r of rows) {
      out.push({ type: 'planStalled', module: 'plan', project: r.project, level: 'low',
        text: `计划「${r.title}」已开始超 ${days} 天，完成率仅 ${Number(r.completion_rate || 0)}%`, planId: r.id })
    }
  }

  return out
}

// ---------- 通知 ----------
const strArray = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : [])

// 可见范围：项目权限内 + 接收人/所属组命中；未指定接收人和组时对项目内所有人可见
export async function listNotices(profile, scope) {
  const ref = await profileRef(profile)
  const refValues = uniqueText([ref.code, ref.name])
  const groupSql = ref.code ? 'code = $1' : 'name = $1'
  const { rows: people } = refValues.length
    ? await pool.query(
      `SELECT "group" FROM personnel WHERE ${groupSql} AND enabled = true LIMIT 1`,
      [ref.code || ref.name])
    : { rows: [] }
  const group = people[0]?.group ?? null
  const params = []
  const projectClause = scope
    ? `(cardinality(n.projects) = 0 OR n.projects && $${params.push(scope)}::text[])`
    : 'TRUE'
  let audienceClause = 'TRUE'
  // 仅系统管理员查看全部通知；其他角色即使有 DASH_NOTICE 也只看发给自己的。
  if (!isSystemAdminRole(profile?.role_code, profile?.role)) {
    // 参数顺序保持 name/group/username 在前，编码追加在末尾（兼容既有调用）。
    const personIdx = params.push(ref.name)
    const groupIdx = params.push(group)
    const userIdx = params.push(profile.username)
    const codeIdx = params.push(ref.code)
    audienceClause = `(
      n.created_by = $${userIdx}
      OR (cardinality(COALESCE(n.recipients, '{}'::text[])) = 0
          AND cardinality(COALESCE(n.recipient_codes, '{}'::text[])) = 0
          AND cardinality(COALESCE(n."groups", '{}'::text[])) = 0)
      OR ($${codeIdx}::text IS NOT NULL AND $${codeIdx}::text = ANY(COALESCE(n.recipient_codes, '{}'::text[])))
      OR $${personIdx}::text = ANY(COALESCE(n.recipients, '{}'::text[]))
      OR ($${groupIdx}::text IS NOT NULL AND $${groupIdx}::text = ANY(COALESCE(n."groups", '{}'::text[])))
    )`
  }
  const { rows } = await pool.query(
    `SELECT n.id, n.type, n.title, n.content, n.date, n.pinned, n.created_by, n.created_at,
            n.projects, n.recipients, n.recipient_codes, n."groups", n.issue_seq, n.plan_id
     FROM notices n
     WHERE ${projectClause} AND ${audienceClause}
     ORDER BY n.pinned DESC, n.date DESC NULLS LAST, n.id`, params)
  return rows
}

// 自增展示 ID（统计 prefix + 任意位数字，忽略 a<时间戳> 等历史格式）
const nextId = async (table, prefix) => {
  const { rows } = await pool.query(`SELECT id FROM ${table}`)
  let max = 0
  const re = new RegExp(`^${prefix}(\\d+)$`)
  for (const { id } of rows) {
    const m = re.exec(String(id))
    if (m && Number(m[1]) > max) max = Number(m[1])
  }
  return `${prefix}${max + 1}`
}

// 通知类型须为启用的档案项
async function checkNoticeType(type) {
  if (!type) return null
  const { rows } = await pool.query('SELECT name FROM notice_types WHERE name=$1 AND enabled=true', [type])
  if (!rows.length) throw new HttpError(400, ERR.VALIDATION, '通知类型不存在或已停用')
  return type
}

// 通知接收人同时写编码列与展示姓名；未知姓名保留展示值但不虚构编码。
async function noticePeople(body) {
  return resolvePersonRefs(body.recipient_codes ?? body.recipientCodes, strArray(body.recipients),
    { projects: strArray(body.projects) }, { field: 'recipient_codes', label: '接收人' })
}

export async function createNotice(body, user) {
  const id = await nextId('notices', 'n')
  const people = await noticePeople(body)
  const { rows } = await pool.query(
    `INSERT INTO notices(id, type, title, content, date, pinned, created_by, projects, recipients, recipient_codes, "groups")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [id, await checkNoticeType(body.type), body.title, body.content || null, body.date || null, !!body.pinned,
      user.username, strArray(body.projects), people.names, people.codes, strArray(body.groups)])
  return rows[0]
}

export async function updateNotice(id, body) {
  const people = await noticePeople(body)
  const { rows } = await pool.query(
    `UPDATE notices SET type=$2, title=$3, content=$4, date=$5, pinned=$6,
       projects=$7, recipients=$8, recipient_codes=$9, "groups"=$10 WHERE id=$1 RETURNING *`,
    [id, await checkNoticeType(body.type), body.title, body.content ?? null, body.date ?? null, !!body.pinned,
      strArray(body.projects), people.names, people.codes, strArray(body.groups)])
  if (!rows[0]) throw new HttpError(404, ERR.NOT_FOUND, `通知 ${id} 不存在`)
  return rows[0]
}

export const deleteNotice = (id) =>
  pool.query('DELETE FROM notices WHERE id=$1', [id])

// ---------- 待办 ----------
// 未指定项目视为全员可见；指定项目时与用户可见项目范围求交集
export async function getNoticeProjects(id) {
  const { rows } = await pool.query('SELECT projects FROM notices WHERE id=$1', [id])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '通知不存在')
  return rows[0].projects || []
}
export async function getTodoProjects(id) {
  const { rows } = await pool.query('SELECT projects FROM todos WHERE id=$1', [id])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '待办不存在')
  return rows[0].projects || []
}

export async function listTodos(scope, profile = null, filters = {}) {
  const personScoped = isPersonScoped(profile, scope)
  const params = scope ? [scope] : []
  const ref = personScoped ? await profileRef(profile) : { code: '', name: '' }
  const refs = uniqueText([ref.code, ref.name])
  const personIdx = personScoped ? params.push(refs) : 0
  const where = [scope ? '(cardinality(projects) = 0 OR projects && $1::text[])' : 'TRUE']
  if (personScoped) {
    where.push(`(owner_code = ANY($${personIdx}::text[]) OR owner = ANY($${personIdx}::text[]) OR owner IS NULL)`)
  }
  if (filters.meeting_board !== undefined && filters.meeting_board !== '') {
    params.push(String(filters.meeting_board) === 'true' || filters.meeting_board === '1')
    where.push(`meeting_board = $${params.length}::boolean`)
  }
  const { rows } = await pool.query(
    `SELECT id, text, projects, owner, owner_code, start_date, due, completed_at, prio, type, done,
            meeting_board, created_at FROM todos
     WHERE ${where.join(' AND ')}
     ORDER BY done, prio, due NULLS LAST, id`, params)
  const codes = uniqueText(rows.filter((r) => !r.owner && r.owner_code).map((r) => r.owner_code))
  const nameMap = await namesByCodes(codes)
  for (const row of rows) {
    if (!row.owner && row.owner_code) row.owner = nameMap.get(row.owner_code) || row.owner_code
  }
  return rows
}

// 聚合待办：问题（plan_end）+ 项目计划（end_date）+ 手工待办（due/start_date）
// 规则：截止日期不晚于今天起一周（含逾期）、未完成，按待办类型分类。
export async function listAggregatedTodos(scope, filters = {}, profile = null) {
  // 负责人筛选优先用人员编码（避免同名误筛），旧前端只传姓名时仍兼容。
  const owner = text(filters.owner_code) || text(filters.owner) || null
  // 待办类型多选：兼容单个值、逗号分隔与重复参数，全部去重后按 text[] 绑定。
  const rawTypes = filters.type == null ? [] : (Array.isArray(filters.type) ? filters.type : String(filters.type).split(','))
  const types = [...new Set(rawTypes.map((s) => String(s ?? '').trim()).filter(Boolean))]
  const project = filters.project || null
  const code = text(filters.code) || null
  const codePattern = code ? `%${code}%` : null
  const projectCodes = project
    ? [...new Set(String(project).split(',').map((s) => s.trim()).filter(Boolean))]
    : []
  // 项目经理/ALL 角色看项目内全部人员；其他人员只看与自己相关的记录
  const ref = isPersonScoped(profile, scope) ? await profileRef(profile) : { code: '', name: '' }
  const personRefs = uniqueText([ref.code, ref.name])
  const codes = projectCodes.length ? projectCodes
    : (scope || (await pool.query('SELECT code FROM projects')).rows.map((r) => r.code))
  const rules = await getTodoRulesMap(codes)
  const params = [scope, owner, types, projectCodes, personRefs,
    JSON.stringify(rules.days), JSON.stringify(rules.statuses), codePattern]
  const { rows } = await pool.query(`
    WITH agg AS (
      SELECT 'issue'::text AS source, '问题'::text AS type, i.id::text AS ref,
             i.seq::text AS ref_no, COALESCE(NULLIF(i.code::text, ''), i.seq::text) AS ref_code,
             i."desc"::text AS title,
             COALESCE(i.owner, i.owner_code)::text AS owner, i.owner_code::text AS owner_code,
             i.plan_start AS start_date, i.plan_end AS due_date,
             i.status::text AS status, ARRAY[i.project]::text[] AS projects, i.priority AS prio,
             NULL::boolean AS meeting_board
      FROM issues i
      CROSS JOIN LATERAL (
        SELECT COALESCE(($6::jsonb ->> i.project)::int, ($6::jsonb ->> '*')::int, 7) AS days,
               COALESCE($7::jsonb -> i.project, $7::jsonb -> '*')::jsonb AS statuses
      ) cfg
      WHERE ($1::text[] IS NULL OR i.project = ANY($1::text[]))
        AND ($2::text IS NULL OR i.owner = $2 OR i.owner_code = $2)
        AND (cardinality($4::text[]) = 0 OR i.project = ANY($4::text[]))
        AND (cardinality($5::text[]) = 0
             OR i.owner_code = ANY($5::text[]) OR i.owner = ANY($5::text[])
             OR i.developer_code = ANY($5::text[]) OR i.developer = ANY($5::text[])
             OR i.reporter_code = ANY($5::text[]) OR i.reporter = ANY($5::text[]))
        AND i.plan_end IS NOT NULL AND i.plan_end <= CURRENT_DATE + cfg.days
        AND i.status = ANY (SELECT jsonb_array_elements_text(cfg.statuses))

      UNION ALL

      SELECT 'plan'::text, '计划'::text, p.id::text, p.seq_no::text, NULL::text AS ref_code, p.title::text,
             COALESCE(p.owner, p.owner_code)::text AS owner, p.owner_code::text AS owner_code,
             p.start_date, p.end_date, COALESCE(p.status, '未开始')::text,
             ARRAY[p.project]::text[], NULL::varchar, NULL::boolean AS meeting_board
      FROM project_plans p
      CROSS JOIN LATERAL (
        SELECT COALESCE(($6::jsonb ->> p.project)::int, ($6::jsonb ->> '*')::int, 7) AS days,
               COALESCE($7::jsonb -> p.project, $7::jsonb -> '*')::jsonb AS statuses
      ) cfg
      WHERE ($1::text[] IS NULL OR p.project = ANY($1::text[]))
        AND ($2::text IS NULL OR p.owner = $2 OR p.owner_code = $2)
        AND (cardinality($4::text[]) = 0 OR p.project = ANY($4::text[]))
        AND (cardinality($5::text[]) = 0
             OR p.owner_code = ANY($5::text[]) OR p.owner = ANY($5::text[])
             OR $5::text[] && COALESCE(p.assistant1_codes, '{}'::text[])
             OR $5::text[] && COALESCE(p.assistant2_codes, '{}'::text[])
             OR p.assistant1 = ANY($5::text[]) OR p.assistant2 = ANY($5::text[]))
        AND p.end_date IS NOT NULL AND p.end_date <= CURRENT_DATE + cfg.days
        AND COALESCE(p.status, '未开始') = ANY (SELECT jsonb_array_elements_text(cfg.statuses))
        AND NOT EXISTS (SELECT 1 FROM project_plans c WHERE c.parent_id = p.id)

      UNION ALL

      SELECT 'todo'::text, t.type::text, t.id::text, t.id::text, NULL::text AS ref_code, t.text::text,
             COALESCE(t.owner, t.owner_code)::text AS owner, t.owner_code::text AS owner_code,
             t.start_date, COALESCE(t.due, t.start_date),
             (CASE WHEN t.done THEN '关闭' ELSE '未开始' END)::text, t.projects, NULL::varchar,
             t.meeting_board
      FROM todos t
      CROSS JOIN LATERAL (
        SELECT COALESCE(($6::jsonb ->> COALESCE(t.projects[1], '*'))::int, ($6::jsonb ->> '*')::int, 7) AS days,
               COALESCE($7::jsonb -> COALESCE(t.projects[1], '*'), $7::jsonb -> '*')::jsonb AS statuses
      ) cfg
      WHERE ($1::text[] IS NULL OR cardinality(t.projects) = 0 OR t.projects && $1::text[])
        AND ($2::text IS NULL OR t.owner = $2 OR t.owner_code = $2)
        AND (cardinality($4::text[]) = 0 OR cardinality(t.projects) = 0 OR t.projects && $4::text[])
        AND (cardinality($5::text[]) = 0
             OR t.owner_code = ANY($5::text[]) OR t.owner = ANY($5::text[]) OR t.owner IS NULL)
        AND (
          (
            t.done = false
            AND COALESCE(t.due, t.start_date) IS NOT NULL
            AND COALESCE(t.due, t.start_date) <= CURRENT_DATE + cfg.days
            AND '未开始' = ANY (SELECT jsonb_array_elements_text(cfg.statuses))
          )
          OR (t.done = true AND t.type = '手工')
        )
    )
    SELECT * FROM agg
    WHERE (cardinality($3::text[]) = 0 OR type = ANY($3::text[]))
      AND ($8::text IS NULL OR ref_code ILIKE $8 OR ref_no ILIKE $8 OR ref ILIKE $8)
    ORDER BY CASE type WHEN '问题' THEN 1 WHEN '计划' THEN 2 ELSE 3 END,
             due_date NULLS LAST, owner NULLS LAST, ref`, params)
  const nameMap = await namesByCodes(uniqueText(rows.filter((r) => r.owner_code).map((r) => r.owner_code)))
  for (const row of rows) {
    if (row.owner_code && nameMap.has(row.owner_code)) row.owner = nameMap.get(row.owner_code)
  }
  return rows
}

// 待办负责人：编码优先；无编码时按待办所属项目解析姓名，姓名保留展示。
async function todoOwner(body, current = null) {
  const name = body.owner !== undefined ? body.owner : current?.owner
  const code = body.owner_code !== undefined ? body.owner_code : current?.owner_code
  if (!text(name) && !text(code)) return { name: null, code: null }
  if (current && text(name) === text(current.owner) && text(code) === text(current.owner_code)) {
    return { name: text(name) || null, code: text(code) || null }
  }
  const ref = await resolvePersonRef({ code, name },
    { projects: body.projects === undefined ? current?.projects : strArray(body.projects) },
    { field: 'owner_code', label: '负责人' })
  return { name: ref.name || null, code: ref.code || null }
}

export async function createTodo(body) {
  const id = await nextId('todos', 't')
  const done = !!body.done
  const owner = await todoOwner(body)
  const { rows } = await pool.query(
    `INSERT INTO todos(id, text, projects, owner, owner_code, start_date, due, completed_at, prio, type, done,
                       meeting_board)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [id, body.text, strArray(body.projects), owner.name, owner.code, body.start_date || null,
      body.due || null, done ? ymd(new Date()) : null, body.prio || 'M', body.type || '手工', done,
      !!body.meeting_board])
  return rows[0]
}

export async function updateTodo(id, body) {
  const current = await pool.query('SELECT done, completed_at, owner, owner_code, projects, meeting_board FROM todos WHERE id=$1', [id])
  if (!current.rows[0]) throw new HttpError(404, ERR.NOT_FOUND, `待办 ${id} 不存在`)
  const done = body.done === undefined ? current.rows[0].done : !!body.done
  const meetingBoard = body.meeting_board === undefined ? !!current.rows[0].meeting_board : !!body.meeting_board
  const completedAt = done
    ? (current.rows[0].completed_at || ymd(new Date()))
    : null
  const projects = body.projects === undefined ? null : strArray(body.projects)
  const owner = await todoOwner(body, current.rows[0])
  const { rows } = await pool.query(
    `UPDATE todos SET text=$2, projects=COALESCE($3::text[], projects), owner=$4, owner_code=$5,
       start_date=$6, due=$7, completed_at=$8, prio=$9, type=$10, done=$11, meeting_board=$12
     WHERE id=$1 RETURNING *`,
    [id, body.text, projects, owner.name, owner.code, body.start_date ?? null, body.due ?? null, completedAt,
      body.prio ?? 'M', body.type || '手工', done, meetingBoard])
  if (!rows[0]) throw new HttpError(404, ERR.NOT_FOUND, `待办 ${id} 不存在`)
  return rows[0]
}

export const deleteTodo = (id) => pool.query('DELETE FROM todos WHERE id=$1', [id])
