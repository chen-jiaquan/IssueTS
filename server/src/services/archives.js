// 档案服务：通用 CRUD + 引用校验（删除前检查，防悬挂引用）
// 错误统一抛 HttpError（40001 校验 / 40901 业务冲突）
import bcrypt from 'bcryptjs'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import {
  assertProjectsEditable, assertProjectsRequired, assertCompanyRequired, isSystemAdminRole,
  assertProjectVisible, SYSTEM_ADMIN_ROLE_CODE, SYSTEM_ADMIN_ROLE_NAME,
} from '../middleware/scope.js'
import { isRegistrationReviewer } from '../middleware/rbac.js'
import { getDefaultUserPassword } from './settings.js'
import { ALERT_RULE_OPTIONS, ALERT_RULE_OPTIONS_BY_MODULE } from '../constants/alertRules.js'
import { generateBusinessCode } from './codeGenerator.js'
import { upsertCompanyLicense } from './license.js'
import { parseProjectFilter } from '../utils/projectFilter.js'
import { text, assertPersonnelCode } from './personnelRefs.js'

const UNIQ = '23505' // unique_violation
const FK = '23503'   // foreign_key_violation

// “按钮权限”页签实际维护的权限码。镜像到 role_permissions 时只替换这些，
// 避免把 ISSUE_ASSIGN / USER_MANAGE 等未在该页签展示的功能权限误删。
export const MANAGED_BUTTON_CODES = new Set([
  'PLAN_CREATE', 'PLAN_BATCH_CREATE', 'PLAN_BATCH_EDIT', 'PLAN_SAVE', 'PLAN_DELETE_SELECTED',
  'PLAN_CLEAR_DRAFT', 'PLAN_COLUMN_SETTING', 'PLAN_LOCK', 'PLAN_HIDE_TABLE', 'PLAN_SHOW_GANTT',
  'PLAN_LOAD_MATRIX', 'PLAN_IMPORT', 'PLAN_VERSION_CHANGE', 'PLAN_EXPORT', 'PLAN_VERSION_DELETE',
  'ISSUE_CREATE', 'ISSUE_EDIT', 'ISSUE_DELETE', 'ISSUE_BATCH', 'ISSUE_IMPORT', 'DATA_EXPORT', 'ISSUE_LOG',
  'ARCHIVE_CREATE', 'ARCHIVE_EDIT', 'ARCHIVE_DELETE', 'DASH_NOTICE', 'DASH_TODO',
])

function wrap(err, fallbackMsg) {
  if (err.code === UNIQ) throw new HttpError(409, ERR.CONFLICT, '编码或名称已存在')
  if (err.code === FK) throw new HttpError(409, ERR.CONFLICT, '存在关联数据，禁止删除或引用了不存在的编码')
  throw new HttpError(500, ERR.SERVER, fallbackMsg || '数据库操作失败')
}

// 注册时填写的登录密码统一校验，避免明文暂存且限制 bcrypt 输入长度。
export function assertRegistrationPassword(password) {
  const value = String(password ?? '')
  if (value.length < 6 || value.length > 64) {
    throw new HttpError(400, ERR.VALIDATION, '登录密码须为 6-64 位', [{ field: 'password' }])
  }
  return value
}

// ---------- 多选项目通用处理 ----------
const normalizeProjects = (v) =>
  [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))]

// 写操作统一收敛项目与预置标记：非管理员只能维护具体项目，且不能写入系统预置标记。
async function resolveWritableProjects(req, value, allowPending = false) {
  const projects = normalizeProjects(value)
  assertProjectsEditable(req, projects)
  return validateProjects(projects, allowPending)
}
function resolvePresetFlag(req, value, existing = false) {
  if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) return existing
  return value === undefined ? existing : !!value
}
function assertPersonnelVisible(req, row) {
  if (!req?.scope || !Array.isArray(req.scope)) return
  const own = Array.isArray(row?.projects) ? row.projects : []
  if (!own.includes('ALL') && !own.some((p) => req.scope.includes(p))) {
    throw new HttpError(403, ERR.SCOPE, '无权维护该人员所属的其它项目')
  }
}

// 列表过滤项目：兼容 ?project=A&project=B 与 ?project=A,B（统一解析口径）
const normalizeProjectFilter = parseProjectFilter
const sameCodes = (a, b) => [...a].sort().join('|') === [...b].sort().join('|')

async function validateProjects(projects, allowPending = false) {
  const codes = projects.filter((p) => p !== 'ALL')
  if (!codes.length) return projects
  // 默认只允许引用已生效项目；人员档案下推用户时可引用本流程刚建的申请中项目。
  const { rows } = await pool.query(
    `SELECT code FROM projects WHERE code = ANY($1)${allowPending ? '' : " AND status = '已生效'"}`, [codes])
  if (rows.length !== codes.length) {
    throw new HttpError(400, ERR.VALIDATION, '所属项目编码不存在', [{ field: 'projects' }])
  }
  return projects
}

// 项目权限过滤：scope=null（ALL 权限）不过滤；scope 数组可见全局(空数组)、ALL 或与其相交的档案。
// 空数组 projects 表示通用/全局档案，对所有项目可见；仅维护权限受限。返回 { clause, params }。
function scopeClause(scope, startIdx, alias = '') {
  if (scope === null || scope === undefined) return { clause: '', params: [] }
  const p = alias ? `${alias}.` : ''
  // 无任何可见项目时，仍应看到通用/全局档案。
  if (!scope.length) return { clause: ` AND cardinality(${p}projects)=0`, params: [] }
  return {
    clause: ` AND (cardinality(${p}projects)=0 OR ${p}projects && $${startIdx}::text[]`
      + ` OR ${p}projects @> ARRAY['ALL']::text[])`,
    params: [scope],
  }
}

// 角色/预警等项目过滤：scope 与查询项目均按“命中具体项目或 ALL”匹配
function projectScopeClause(scope, project, startIdx, alias = '') {
  const p = alias ? `${alias}.` : ''
  const clauses = []
  const params = []
  let idx = startIdx
  if (scope !== null && scope !== undefined) {
    if (!scope.length) clauses.push('FALSE')
    else {
      params.push(scope)
      clauses.push(`(${p}projects && $${idx}::text[] OR ${p}projects @> ARRAY['ALL']::text[])`)
      idx += 1
    }
  }
  const codes = normalizeProjectFilter(project)
  if (codes.length) {
    params.push(codes)
      clauses.push(`(${p}projects && $${idx}::text[] OR ${p}projects @> ARRAY['ALL']::text[])`)
  }
  return { clause: clauses.length ? ` AND ${clauses.map((c) => `(${c})`).join(' AND ')}` : '', params }
}

// ---------- 项目 ----------
const PROJECT_COLS = `code, name, company_name, edition_code, note, color, contract_man_days, enabled, preset, status, applicant, applied_at,
  manager_code, manager_name, manager_phone, manager_email, reviewed_by, reviewed_at, review_note`
// 默认只返回已生效项目，避免申请中的项目进入业务下拉；档案页通过 includePending 查看全部。
export const listProjects = (scope, includePending = false) => pool.query(
  `SELECT ${PROJECT_COLS} FROM projects WHERE true
   ${includePending ? '' : "AND status = '已生效'"}
   ${scope === null || scope === undefined ? '' : (scope.length ? 'AND code = ANY($1::text[])' : 'AND FALSE')}
   ORDER BY (status = '申请中') DESC, code`, scope && scope.length ? [scope] : []).then((r) => r.rows)
const assertCompanyNameRequired = (req, value) => {
  // 系统管理员可留空；其他角色新增/编辑项目时必填。
  if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)
    && !String(value ?? '').trim()) {
    throw new HttpError(400, ERR.VALIDATION, '公司名称必填', [{ field: 'company_name' }])
  }
}

// 项目档案直接新增/编辑时同步项目经理：复用同公司同名人员，或新建已生效人员并下推账号。
async function syncArchiveProjectManager(b, projectCode, req) {
  const name = String(b.manager_name ?? '').trim()
  const company = String(b.company_name ?? '').trim()
  if (!name || !company) return null
  const phone = String(b.manager_phone ?? '').trim()
  const email = String(b.manager_email ?? '').trim()
  const existing = await findPersonnelByCompanyName(company, name)
  const managerCode = String(b.manager_code ?? '').trim() || existing?.code
    || await generatePersonnelCode([projectCode], {
      name, role: 'R02', company_name: company, phone, email, projects: [projectCode],
    })
  await syncProjectManager(
    managerCode,
    { manager_name: name, manager_phone: phone, manager_email: email },
    projectCode, company, null, null,
    { activate: true, allowCreate: true, actor: req?.profile, note: '项目档案保存同步' })
  return managerCode
}

export async function createProject(b, req) {
  assertCompanyNameRequired(req, b.company_name)
  const code = String(b.code || '').trim()
    || await generateBusinessCode('project', { fields: b, company_name: b.company_name })
  try {
    await pool.query(`INSERT INTO projects(code, name, company_name, note, color, contract_man_days, enabled, preset, status,
      manager_name, manager_phone, manager_email)
      VALUES ($1,$2,$3,$4,$5,COALESCE($6,0),COALESCE($7,true),COALESCE($8,false),'已生效',$9,$10,$11)`,
      [code, b.name ?? code, b.company_name, b.note, b.color,
        b.contract_man_days, b.enabled, b.preset,
        b.manager_name ?? null, b.manager_phone ?? null, b.manager_email ?? null])
    await pool.query(
      `INSERT INTO role_permissions(role_code, project_code, perm_code)
       SELECT role_code, $1, perm_code FROM role_permissions WHERE project_code='ALL'
       ON CONFLICT DO NOTHING`, [code])
    await pool.query(
      `INSERT INTO role_button_permissions(role_code, project_code, perm_code)
       SELECT role_code, $1, perm_code FROM role_button_permissions WHERE project_code='ALL'
       ON CONFLICT DO NOTHING`, [code])
    let managerCode = null
    try {
      managerCode = await syncArchiveProjectManager(b, code, req)
    } catch (e) {
      await pool.query('DELETE FROM projects WHERE code=$1', [code])
      throw e
    }
    if (managerCode) await pool.query('UPDATE projects SET manager_code=$2 WHERE code=$1', [code, managerCode])
    return (await pool.query(`SELECT ${PROJECT_COLS} FROM projects WHERE code=$1`, [code])).rows[0]
  } catch (e) { wrap(e) }
}
export async function updateProject(code, b, req) {
  assertProjectVisible(req, code)
  const existing = (await pool.query('SELECT status, company_name FROM projects WHERE code=$1', [code])).rows[0]
  if (!existing) throw new HttpError(404, ERR.NOT_FOUND, '项目不存在')
  if (existing.status !== '已生效') {
    // 未生效项目只能由管理员通过审核接口启用，防止绕过审批流。
    if (b.enabled === true) {
      throw new HttpError(409, ERR.CONFLICT, '请先通过项目审核使其生效', [{ field: 'enabled' }])
    }
    if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
      throw new HttpError(403, ERR.FORBIDDEN, '该项目处于申请中或已拒绝状态，仅管理员可维护', [{ field: 'code' }])
    }
  }
  const companyName = b.company_name !== undefined ? b.company_name : existing.company_name
  assertCompanyNameRequired(req, companyName)
  try {
    const { rows } = await pool.query(
      `UPDATE projects SET name=COALESCE($2,name), note=COALESCE($3,note), color=COALESCE($4,color),
         contract_man_days=COALESCE($5,contract_man_days), enabled=COALESCE($6,enabled),
         preset=COALESCE($7,preset), company_name=COALESCE($8,company_name),
         manager_name=COALESCE($9,manager_name), manager_phone=COALESCE($10,manager_phone),
         manager_email=COALESCE($11,manager_email)
       WHERE code=$1 RETURNING ${PROJECT_COLS}`,
      [code, b.name, b.note, b.color, b.contract_man_days, b.enabled, b.preset, companyName,
        b.manager_name ?? null, b.manager_phone ?? null, b.manager_email ?? null])
    if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '项目不存在')
    // 问题表单的项目下拉来自 dict_key='project' 字典项，保持两边状态一致
    if (typeof b.enabled === 'boolean') {
      await pool.query("UPDATE dict_items SET enabled=$1 WHERE dict_key='project' AND value=$2", [b.enabled, code])
    }
    const managerCode = await syncArchiveProjectManager({ ...b, company_name: companyName }, code, req)
    if (managerCode) await pool.query('UPDATE projects SET manager_code=$2 WHERE code=$1', [code, managerCode])
    return (await pool.query(`SELECT ${PROJECT_COLS} FROM projects WHERE code=$1`, [code])).rows[0]
  } catch (e) { e.httpStatus ? e : wrap(e) }
}
export async function removeProject(code, req) {
  assertProjectVisible(req, code)
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM issues WHERE project=$1)::int AS issues,
            (SELECT count(*) FROM personnel WHERE projects ? $1)::int AS personnel`,
    [code],
  )
  if (rows[0].issues > 0) throw new HttpError(409, ERR.CONFLICT, `该项目下有 ${rows[0].issues} 条问题，禁止删除`)
  if (rows[0].personnel > 0) throw new HttpError(409, ERR.CONFLICT, `该项目下关联 ${rows[0].personnel} 名人员，禁止删除`)
  const { rowCount } = await pool.query('DELETE FROM projects WHERE code=$1', [code])
  if (!rowCount) throw new HttpError(404, ERR.NOT_FOUND, '项目不存在')
}

// ---------- 项目申请 ----------
// 登录页可匿名提交；申请阶段只写待审核人员档案，审核通过后才启用人员并下推登录账号。
// 待审核人员不持有任何项目权限，避免凭自设密码在审核前登录系统。
async function syncProjectManager(code, b, projectCode, companyName, appliedAt, passwordHash = null, options = {}) {
  const name = String(b.manager_name || '').trim()
  if (!code || !name) return null
  const phone = String(b.manager_phone || '').trim()
  const email = String(b.manager_email || '').trim()
  const company = String(companyName || '').trim()
  const byCode = (await pool.query(
    `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [code])).rows[0]
  const existing = byCode || await findPersonnelByCompanyName(company, name)

  if (!options.activate) {
    if (existing) {
      // 复用既有人员：只补充联系方式，不提前授予待审核项目，也不改密码/账号。
      await pool.query(
        `UPDATE personnel SET phone=COALESCE(NULLIF($2,''),phone), email=COALESCE(NULLIF($3,''),email)
         WHERE code=$1`,
        [existing.code, phone, email])
      return existing.code
    }
    // 新项目负责人：存为“申请中”，密码哈希留待审核通过后下推，当前不创建用户。
    const person = await createPersonnel({
      code, name, role: 'R02', company_name: company, phone, email,
      projects: [], enabled: false, preset: false, status: '申请中', applied_at: appliedAt,
    }, null, { skipUserSync: true, passwordHash })
    return person.code
  }

  // 审核通过：补齐项目归属、启用人员，并从人员档案下推登录账号。
  if (!existing) {
    if (!options.allowCreate) throw new HttpError(404, ERR.NOT_FOUND, '项目负责人档案不存在')
    const person = await createPersonnel({
      code, name, role: 'R02', company_name: company, phone, email,
      projects: [projectCode], enabled: true, preset: false, status: '已生效',
    }, null)
    return person.code
  }
  const projects = [...new Set([...(Array.isArray(existing.projects) ? existing.projects : []), projectCode])]
  const { rows } = await pool.query(
    `UPDATE personnel SET phone=COALESCE(NULLIF($2,''),phone), email=COALESCE(NULLIF($3,''),email),
       projects=$4::jsonb, status='已生效', enabled=true, reviewed_by=$5, reviewed_at=now(), review_note=$6
     WHERE code=$1 RETURNING ${PERSONNEL_AUTH_COLS}`,
    [existing.code, phone, email, JSON.stringify(projects),
      options.actor?.username || options.actor?.person || '', options.note || null])
  await syncPersonnelUser(rows[0])
  return rows[0].code
}

export async function submitProjectApplication(b) {
  // 项目注册不允许指定编码，始终按系统编码规则生成。
  const code = await generateBusinessCode('project', { fields: b, company_name: b.company_name })
  const name = String(b.name || '').trim()
  const companyName = String(b.company_name || '').trim()
  const applicant = String(b.applicant || '').trim()
  const managerName = String(b.manager_name || '').trim()
  const managerPhone = String(b.manager_phone || '').trim()
  const managerEmail = String(b.manager_email || '').trim()
  const password = String(b.password ?? '')
  const updateExisting = b.update_existing === true
  const appliedAt = b.applied_at ? new Date(b.applied_at) : new Date()
  if (!companyName) {
    throw new HttpError(400, ERR.VALIDATION, '公司名称必填', [{ field: 'company_name' }])
  }
  if (!managerName || !managerPhone || !managerEmail) {
    throw new HttpError(400, ERR.VALIDATION, '项目负责人信息必填', [{ field: 'manager_name' }])
  }
  assertRegistrationPassword(password)
  if (Number.isNaN(appliedAt.getTime())) {
    throw new HttpError(400, ERR.VALIDATION, '申请时间格式非法', [{ field: 'applied_at' }])
  }
  const existingManager = await findPersonnelByCompanyName(companyName, managerName)
  if (existingManager && !updateExisting) {
    throw new HttpError(409, ERR.CONFLICT,
      `姓名「${managerName}」在人员档案中已存在，请修改姓名后继续，或确认使用已有人员做项目经理`, [{ field: 'manager_name' }])
  }
  const managerCode = existingManager?.code || await generatePersonnelCode([code], {
    name: managerName,
    role: 'R02',
    company_name: companyName,
    phone: managerPhone,
    email: managerEmail,
    projects: [code],
  })
  try {
    await pool.query(
      `INSERT INTO projects(code, name, company_name, applicant, applied_at,
         manager_code, manager_name, manager_phone, manager_email, status, enabled, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'申请中',false,NULL)`,
      [code, name, companyName, applicant || null, appliedAt,
        managerCode, managerName, managerPhone, managerEmail],
    )
    try {
      await syncProjectManager(
        managerCode,
        { manager_name: managerName, manager_phone: managerPhone, manager_email: managerEmail },
        code, companyName, appliedAt, bcrypt.hashSync(password, 10), { activate: false })
    } catch (e) {
      // 人员同步失败时不留下只有项目没有负责人的申请记录。
      await pool.query('DELETE FROM projects WHERE code=$1', [code])
      throw e
    }
    try {
      await upsertCompanyLicense(companyName)
    } catch (e) {
      await pool.query('DELETE FROM projects WHERE code=$1', [code])
      throw e
    }
    return (await pool.query(
      `SELECT ${PROJECT_COLS} FROM projects WHERE code=$1`, [code])).rows[0]
  } catch (e) {
    if (e.code === UNIQ) {
      throw new HttpError(409, ERR.CONFLICT, '项目编码已存在，请勿重复提交', [{ field: 'code' }])
    }
    throw e.httpStatus ? e : wrap(e)
  }
}

// 仅管理员审核：通过→启用人员并下推账号；拒绝→解除项目关联且账号保持禁用。
export async function reviewProjectApplication(code, b, actor) {
  const current = (await pool.query(
    `SELECT status, manager_code, manager_name, manager_phone, manager_email, company_name, applied_at
     FROM projects WHERE code=$1`, [code])).rows[0]
  if (!current) throw new HttpError(404, ERR.NOT_FOUND, '项目申请不存在')
  if (current.status !== '申请中') {
    throw new HttpError(409, ERR.CONFLICT, '该项目申请已处理，不能重复审核', [{ field: 'code' }])
  }
  const approve = b.approve === true || b.approve === 'true'
  if (approve && current.manager_code) {
    // 审核间隔可能有同名账号产生，此时不能覆盖已有账号。
    const linked = await pool.query('SELECT id FROM users WHERE personnel_code=$1', [current.manager_code])
    if (!linked.rowCount) {
      const taken = await pool.query('SELECT 1 FROM users WHERE username=$1', [current.manager_code.toLowerCase()])
      if (taken.rowCount) {
        throw new HttpError(409, ERR.CONFLICT, '登录账号已存在，无法审核通过', [{ field: 'code' }])
      }
    }
    await syncProjectManager(
      current.manager_code,
      { manager_name: current.manager_name, manager_phone: current.manager_phone, manager_email: current.manager_email },
      code, current.company_name, current.applied_at, null,
      { activate: true, actor, note: b.note })
  } else if (!approve && current.manager_code) {
    // 拒绝：解除项目关联；本次申请新建的人员保持禁用，复用既有人员不受影响。
    const person = (await pool.query(
      `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [current.manager_code])).rows[0]
    if (person) {
      const projects = (Array.isArray(person.projects) ? person.projects : []).filter((p) => p !== code)
      const rejected = person.status === '申请中'
      const { rows: [updated] } = await pool.query(
        `UPDATE personnel SET projects=$2::jsonb, status=$3, enabled=$4, reviewed_by=$5, reviewed_at=now(), review_note=$6
         WHERE code=$1 RETURNING ${PERSONNEL_AUTH_COLS}`,
        [person.code, JSON.stringify(projects), rejected ? '已拒绝' : person.status,
          rejected ? false : person.enabled,
          actor?.username || actor?.person || '', b.note || null])
      if (await findPersonnelUser(updated.code)) await syncPersonnelUser(updated)
    }
  }
  const { rows } = await pool.query(
    `UPDATE projects SET status=$2, enabled=$3, reviewed_by=$4, reviewed_at=now(), review_note=$5
     WHERE code=$1 RETURNING ${PROJECT_COLS}`,
    [code, approve ? '已生效' : '已拒绝', approve, actor?.username || actor?.person || '', b.note || null],
  )
  return rows[0]
}

// ---------- 产品 ----------
const PRODUCT_COLS = 'code, note, color, enabled, preset, projects'
export const listProducts = (scope) => {
  const s = scopeClause(scope, 1)
  return pool.query(`SELECT ${PRODUCT_COLS} FROM products WHERE true${s.clause} ORDER BY code`, s.params).then((r) => r.rows)
}
export async function createProduct(b) {
  const projects = await validateProjects(normalizeProjects(b.projects))
  try {
    await pool.query(`INSERT INTO products(code, note, color, enabled, preset, projects)
      VALUES ($1,$2,$3,COALESCE($4,true),COALESCE($5,false),$6::text[])`,
      [b.code, b.note, b.color, b.enabled, b.preset, projects])
    return (await pool.query(`SELECT ${PRODUCT_COLS} FROM products WHERE code=$1`, [b.code])).rows[0]
  } catch (e) { wrap(e) }
}
export async function updateProduct(code, b) {
  const projects = b.projects === undefined ? null : await validateProjects(normalizeProjects(b.projects))
  const { rows } = await pool.query(
    `UPDATE products SET note=COALESCE($2,note), color=COALESCE($3,color), enabled=COALESCE($4,enabled),
       preset=COALESCE($5,preset), projects=COALESCE($6::text[],projects) WHERE code=$1 RETURNING ${PRODUCT_COLS}`,
    [code, b.note, b.color, b.enabled, b.preset, projects])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '产品不存在')
  return rows[0]
}
export async function removeProduct(code) {
  const { rowCount } = await pool.query('DELETE FROM products WHERE code=$1', [code]) // FK: dict_items.product_code
  if (!rowCount) throw new HttpError(404, ERR.NOT_FOUND, '产品不存在')
}

// ---------- 人员 ----------
// 人员编码按系统设置生成，并避开已有登录账号，防止下推用户时撞号。
export async function generatePersonnelCode(projects = [], body = {}) {
  const project = Array.isArray(projects) ? projects[0] : projects
  const fields = { ...body, project: body.project || project }
  for (let i = 0; i < 20; i += 1) {
    const candidate = await generateBusinessCode('personnel', {
      project,
      fields,
      company_name: body.company_name,
    })
    const [person, user] = await Promise.all([
      pool.query('SELECT 1 FROM personnel WHERE code=$1', [candidate]),
      pool.query('SELECT 1 FROM users WHERE username=$1', [candidate.toLowerCase()]),
    ])
    if (!person.rowCount && !user.rowCount) return candidate
  }
  throw new HttpError(500, ERR.SERVER, '人员编码生成失败，请重试')
}

// 公司 + 姓名判定是否为同一人（姓名忽略大小写与首尾空格）。
export async function findPersonnelByCompanyName(companyName, name, excludeCode = null) {
  const company = String(companyName || '').trim()
  const personName = String(name || '').trim()
  if (!company || !personName) return null
  const params = [company, personName]
  const exclude = excludeCode ? ' AND code <> $3' : ''
  if (excludeCode) params.push(excludeCode)
  const { rows } = await pool.query(
    `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel
     WHERE btrim(company_name) = btrim($1) AND lower(trim(name)) = lower($2)${exclude} LIMIT 1`,
    params)
  return rows[0] || null
}

// 用户按「姓名 + 公司」判重；空姓名允许，避免系统账号互相冲突。
async function assertPersonNameAvailable(person, companyName, excludeUserId = null) {
  const name = String(person ?? '').trim()
  if (!name) return
  const company = String(companyName ?? '').trim()
  const { rows } = await pool.query(
    `SELECT id, username FROM users
     WHERE lower(trim(person)) = lower($1)
       AND btrim(COALESCE(company_name,'')) = btrim(COALESCE($2,''))
       AND ($3::bigint IS NULL OR id <> $3::bigint) LIMIT 1`,
    [name, company, excludeUserId])
  if (rows.length) {
    throw new HttpError(409, ERR.CONFLICT,
      `姓名「${name}」在公司「${company}」下已被账号 ${rows[0].username} 使用，不允许重复`, [{ field: 'person' }])
  }
}

async function findPersonnelUser(code) {
  const { rows } = await pool.query(
    `SELECT id FROM users WHERE personnel_code=$1 OR username=lower($2)
     ORDER BY (personnel_code=$1) DESC, id LIMIT 1`, [code, code])
  return rows[0]
}

async function resolveRoleCode(value) {
  const roleValue = String(value || '').trim() || 'R03'
  const { rows } = await pool.query(
    `SELECT code FROM roles WHERE code=$1 OR name=$1 ORDER BY (code=$1) DESC, code LIMIT 1`, [roleValue])
  if (rows[0]) return rows[0].code
  throw new HttpError(400, ERR.VALIDATION, `岗位「${roleValue}」在角色档案中不存在，无法下推用户`, [{ field: 'role' }])
}

// 人员新增/修改后下推用户：优先按 personnel_code 定位；用户名取人员编码小写；已存在则同步资料，不覆盖用户自改密码
async function syncPersonnelUser(person) {
  const roleCode = await resolveRoleCode(person.role)
  const username = String(person.code).toLowerCase()
  const existing = await findPersonnelUser(person.code)
  const base = {
    person: person.name,
    personnel_code: person.code,
    company_name: person.company_name ?? null,
    role_code: roleCode,
    // 已拒绝的申请不得保留可用账号，避免审核前/拒绝后仍能登录。
    status: person.status === '已拒绝' ? '停用' : '启用',
    projects: Array.isArray(person.projects) ? person.projects : [],
  }
  if (existing) {
    await updateUser(existing.id, base, null, { fromPersonnel: true })
    return
  }
  // 注册时已加密的密码优先；旧档案/档案新增没有密码时仍回退到系统默认密码。
  const credentials = person.password_hash
    ? { password_hash: person.password_hash }
    : { password: await getDefaultUserPassword(base.projects) }
  await createUser({ username, ...credentials, ...base }, null, { fromPersonnel: true })
}

export const PERSONNEL_COLS = `code, name, role, "group", company_name, color, phone, email, day_rate, projects, enabled, preset,
  status, applied_at, reviewed_by, reviewed_at, review_note`
// 仅内部下推账号时读取密码哈希，接口响应始终使用 PERSONNEL_COLS，避免泄露。
const PERSONNEL_AUTH_COLS = `${PERSONNEL_COLS}, password_hash`
const PERSONNEL_SELECT = `p.code, p.name, p.role, r.name AS role_name, p."group", p.company_name, p.color, p.phone, p.email,
  p.day_rate, p.projects, p.enabled, p.preset, p.status, p.applied_at, p.reviewed_by, p.reviewed_at, p.review_note`
export const listPersonnel = (scope) => {
  let where = '', params = []
  if (scope !== null && scope !== undefined) {
    if (!scope.length) where = 'AND FALSE'
    else { params = [scope]; where = `AND (p.projects ? 'ALL' OR p.projects ?| $1::text[])` }
  }
  return pool.query(
    `SELECT ${PERSONNEL_SELECT} FROM personnel p LEFT JOIN roles r ON r.code = p.role
     WHERE true ${where} ORDER BY p.code`, params).then((r) => r.rows)
}

export async function createPersonnel(b, req, options = {}) {
  const phone = String(b.phone || '').trim()
  const email = String(b.email || '').trim()
  const companyName = String(b.company_name || '').trim()
  if (!companyName) {
    throw new HttpError(400, ERR.VALIDATION, '所属公司必填', [{ field: 'company_name' }])
  }
  if (!phone) throw new HttpError(400, ERR.VALIDATION, '手机必填', [{ field: 'phone' }])
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, ERR.VALIDATION, '邮箱必填且格式非法', [{ field: 'email' }])
  }
  const duplicate = await findPersonnelByCompanyName(companyName, b.name)
  if (duplicate) {
    throw new HttpError(409, ERR.CONFLICT,
      `所属公司「${companyName}」下姓名「${String(b.name || '').trim()}」已存在，不允许重复`, [{ field: 'name' }])
  }
  if (b.role !== undefined) {
    const roleCode = await resolveRoleCode(b.role)
    // 仅系统管理员角色可把人员岗位设为管理员，防止下推产生管理员账号。
    if (isSystemAdminRole(roleCode) && !isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
      throw new HttpError(409, ERR.CONFLICT, '仅系统管理员角色可将人员岗位设为管理员', [{ field: 'role' }])
    }
  }
  const projects = await resolveWritableProjects(req, b.projects)
  const status = b.status ?? '已生效'
  let code = String(b.code || '').trim()
  if (!code) {
    // 档案新增不传编码：生成同时避开已有登录账号，防止下推用户时撞号。
    for (let i = 0; i < 20; i += 1) {
      const candidate = await generatePersonnelCode(projects, b)
      const { rowCount } = await pool.query('SELECT 1 FROM users WHERE username=$1', [candidate.toLowerCase()])
      if (!rowCount) { code = candidate; break }
    }
    if (!code) throw new HttpError(409, ERR.CONFLICT, '人员编码生成失败，请重试')
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO personnel(code, name, role, "group", company_name, color, phone, email, day_rate,
         projects, enabled, preset, status, applied_at, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,0),$10,COALESCE($11,true),COALESCE($12,false),$13,$14,$15)
       RETURNING ${PERSONNEL_COLS}`,
      [code, b.name, b.role, b.group, companyName, b.color, phone, email, b.day_rate, JSON.stringify(projects),
        b.enabled, resolvePresetFlag(req, b.preset), status, b.applied_at ?? null, options.passwordHash ?? null],
    )
    // 注册申请只写人员档案，待审核通过后才下推用户账号。
    if (!options.skipUserSync && status === '已生效') {
      const full = (await pool.query(
        `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [code])).rows[0]
      await syncPersonnelUser(full)
    }
    return rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}

export async function updatePersonnel(code, b, req) {
  if (b.role !== undefined) {
    const roleCode = await resolveRoleCode(b.role)
    // 仅系统管理员角色可把人员岗位设为管理员，防止下推产生管理员账号。
    if (isSystemAdminRole(roleCode) && !isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
      throw new HttpError(409, ERR.CONFLICT, '仅系统管理员角色可将人员岗位设为管理员', [{ field: 'role' }])
    }
  }
  const current = (await pool.query('SELECT name, company_name, status, preset, projects FROM personnel WHERE code=$1', [code])).rows[0]
  if (!current) throw new HttpError(404, ERR.NOT_FOUND, '人员不存在')
  assertPersonnelVisible(req, current)
  if (current.status !== '已生效') {
    // 待审核记录不能直接启用或由非审核人编辑，防止绕过注册审批。
    if (b.enabled === true) {
      throw new HttpError(409, ERR.CONFLICT, '请先审核该注册申请', [{ field: 'enabled' }])
    }
    if (!isRegistrationReviewer(req?.profile)) {
      throw new HttpError(403, ERR.FORBIDDEN, '该注册申请待审核，仅项目经理或管理员可维护', [{ field: 'code' }])
    }
  }
  const projects = b.projects === undefined ? null : JSON.stringify(await resolveWritableProjects(req, b.projects))
  const companyName = b.company_name === undefined ? null : (String(b.company_name || '').trim() || null)
  const duplicate = await findPersonnelByCompanyName(
    companyName ?? current.company_name, b.name ?? current.name, code)
  if (duplicate) {
    throw new HttpError(409, ERR.CONFLICT,
      `所属公司「${companyName ?? current.company_name}」下姓名「${String(b.name ?? current.name).trim()}」已存在，不允许重复`,
      [{ field: 'name' }])
  }
  const { rows } = await pool.query(
    `UPDATE personnel SET name=COALESCE($2,name), role=COALESCE($3,role), "group"=COALESCE($4,"group"),
       company_name=COALESCE($5,company_name), color=COALESCE($6,color), phone=COALESCE($7,phone),
       email=COALESCE($8,email), day_rate=COALESCE($9,day_rate), projects=COALESCE($10,projects),
       enabled=COALESCE($11,enabled), preset=COALESCE($12,preset)
     WHERE code=$1 RETURNING ${PERSONNEL_COLS}`,
    [code, b.name, b.role, b.group, companyName, b.color, b.phone, b.email, b.day_rate, projects, b.enabled,
      resolvePresetFlag(req, b.preset, current.preset)],
  )
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '人员不存在')
  // 未生效的注册记录不触发账号下推，审核接口是唯一生成用户的入口。
  if (rows[0].status === '已生效') {
    const full = (await pool.query(
      `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [code])).rows[0]
    await syncPersonnelUser(full)
  }
  return rows[0]
}

// 批量为人员追加所属项目：保留既有项目，重复追加幂等；事务提交后再同步下推用户账号。
export async function batchAssignPersonnelProjects(b, req) {
  const codes = normalizeProjects(b.codes)
  if (!codes.length) throw new HttpError(400, ERR.VALIDATION, '请至少选择一名人员', [{ field: 'codes' }])
  const projects = await resolveWritableProjects(req, b.projects)
  if (!projects.length) throw new HttpError(400, ERR.VALIDATION, '请至少选择一个项目', [{ field: 'projects' }])

  const client = await pool.connect()
  const updated = []
  try {
    await client.query('BEGIN')
    for (const code of codes) {
      const { rows } = await client.query(
        `SELECT code, name, role, company_name, status, projects, preset FROM personnel WHERE code=$1 FOR UPDATE`, [code])
      if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, `人员「${code}」不存在`, [{ field: 'codes' }])
      const person = rows[0]
      assertPersonnelVisible(req, person)
      if (person.status !== '已生效') {
        throw new HttpError(409, ERR.CONFLICT, `人员「${person.name || code}」尚未生效，请先审核注册申请`, [{ field: 'codes' }])
      }
      const merged = normalizeProjects([...(Array.isArray(person.projects) ? person.projects : []), ...projects])
      const result = await client.query(
        `UPDATE personnel SET projects=$2 WHERE code=$1 RETURNING ${PERSONNEL_COLS}`,
        [code, JSON.stringify(merged)])
      updated.push(result.rows[0])
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e.httpStatus ? e : wrap(e)
  } finally {
    client.release()
  }

  for (const row of updated) {
    const full = (await pool.query(`SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [row.code])).rows[0]
    if (full?.status === '已生效') await syncPersonnelUser(full)
  }
  return { updated: updated.length, codes: updated.map((r) => r.code), projects, rows: updated }
}

// 注册审核通过后，按人员档案生成/更新登录账号。
export async function activatePersonnel(code) {
  const person = (await pool.query(
    `SELECT ${PERSONNEL_AUTH_COLS} FROM personnel WHERE code=$1`, [code])).rows[0]
  if (!person) throw new HttpError(404, ERR.NOT_FOUND, '人员不存在')
  await syncPersonnelUser(person)
  return person
}

export async function removePersonnel(code, req) {
  const row = (await pool.query('SELECT code, projects FROM personnel WHERE code=$1', [code])).rows[0]
  if (!row) throw new HttpError(404, ERR.NOT_FOUND, '人员不存在')
  assertPersonnelVisible(req, row)
  // 只按人员编码检查引用，避免同名人员互相误拦；姓名历史行不参与删除阻断。
  const { rows } = await pool.query(
    `SELECT
       (SELECT count(*) FROM issues WHERE reporter_code=$1 OR owner_code=$1 OR developer_code=$1) AS issues,
       (SELECT count(*) FROM project_plans WHERE owner_code=$1
          OR $1 = ANY(COALESCE(assistant1_codes,'{}'::text[]))
          OR $1 = ANY(COALESCE(assistant2_codes,'{}'::text[]))) AS plans,
       (SELECT count(*) FROM todos WHERE owner_code=$1) AS todos,
       (SELECT count(*) FROM notices WHERE $1 = ANY(COALESCE(recipient_codes,'{}'::text[]))) AS notices,
       (SELECT count(*) FROM users WHERE personnel_code=$1) AS users`,
    [code])
  const r = rows[0]
  const counts = Object.fromEntries(Object.entries(r ?? {}).map(([key, value]) => [key, Number(value) || 0]))
  if (counts.issues > 0 || counts.plans > 0 || counts.todos > 0 || counts.notices > 0 || counts.users > 0) {
    throw new HttpError(409, ERR.CONFLICT,
      `人员编码 ${code} 仍被问题(${counts.issues})、计划(${counts.plans})、待办(${counts.todos})、通知(${counts.notices})或账号(${counts.users})引用，禁止删除`)
  }
  await pool.query('DELETE FROM personnel WHERE code=$1', [code])
}

// ---------- 字典项 ----------
const DICT_COLS = 'id, dict_key, value, label, color, note, product_code, project_code, sort, enabled, preset'

function assertDictProjectEditable(req, code) {
  if (!code) {
    if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
      throw new HttpError(403, ERR.SCOPE, '非管理员只能维护具体项目的字典项')
    }
    return
  }
  assertProjectVisible(req, code)
}
async function validateDictProject(code, req) {
  assertDictProjectEditable(req, code)
  if (!code) return
  const { rows } = await pool.query('SELECT 1 FROM projects WHERE code=$1', [code])
  if (!rows[0]) throw new HttpError(400, ERR.VALIDATION, '归属项目不存在', [{ field: 'project_code' }])
}
export const listDictItems = (dictKey, scope) => {
  // 可见范围：通用项(project_code='')始终可见；专属项仅可见项目匹配；空 scope 只见通用项
  const scoped = scope !== null && scope !== undefined
  const cond = scoped
    ? (scope.length ? `AND (project_code='' OR project_code = ANY($n::text[]))` : `AND project_code=''`)
    : ''
  const withParam = (sql, idx) => scoped && scope.length ? sql.replace('$n', `$${idx}`) : sql
  if (dictKey) {
    const params = scope !== null && scope !== undefined && scope.length ? [dictKey, scope] : [dictKey]
    return pool.query(withParam(
      `SELECT ${DICT_COLS} FROM dict_items WHERE dict_key=$1 ${cond} ORDER BY sort, id`, 2), params)
      .then((r) => r.rows)
  }
  const params = scope !== null && scope !== undefined && scope.length ? [scope] : []
  return pool.query(withParam(
    `SELECT ${DICT_COLS} FROM dict_items WHERE true ${cond} ORDER BY dict_key, sort, id`, 1), params)
    .then((r) => r.rows)
}
async function assertDictItemWritable(id, action, req) {
  const { rows } = await pool.query('SELECT preset, project_code FROM dict_items WHERE id=$1', [id])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '字典项不存在')
  if (rows[0].preset) throw new HttpError(409, ERR.CONFLICT, `系统预置字典项不允许${action}`)
  assertDictProjectEditable(req, rows[0].project_code)
}
const SYSTEM_PRESET_DICT_KEYS = ['customer_test', 'priority', 'status', 'pending_test']

export async function createDictItem(b, req) {
  await validateDictProject(b.project_code, req)
  // 系统预置字典的新增项同样按预置保护。
  const preset = SYSTEM_PRESET_DICT_KEYS.includes(b.dict_key) || !!b.preset
  try {
    const { rows } = await pool.query(
      `INSERT INTO dict_items(dict_key, value, label, color, note, product_code, project_code, sort, enabled, preset)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,''),COALESCE($8,0),COALESCE($9,true),$10)
       RETURNING ${DICT_COLS}`,
      [b.dict_key, b.value, b.label || b.value, b.color, b.note, b.product_code, b.project_code, b.sort, b.enabled, preset])
    return rows[0]
  } catch (e) { wrap(e) }
}
export async function updateDictItem(id, b, req) {
  await assertDictItemWritable(id, '编辑', req)
  await validateDictProject(b.project_code, req)
  const { rows } = await pool.query(
    `UPDATE dict_items SET value=COALESCE($2,value), label=COALESCE($3,label), color=COALESCE($4,color),
       note=COALESCE($5,note), product_code=COALESCE($6,product_code), project_code=COALESCE($7,project_code),
       sort=COALESCE($8,sort), enabled=COALESCE($9,enabled), preset=COALESCE($10,preset)
     WHERE id=$1 RETURNING ${DICT_COLS}`,
    [id, b.value, b.label, b.color, b.note, b.product_code, b.project_code, b.sort, b.enabled, b.preset])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '字典项不存在')
  return rows[0]
}
export async function removeDictItem(id, req) {
  await assertDictItemWritable(id, '删除', req)
  const r = await pool.query('DELETE FROM dict_items WHERE id=$1', [id])
  if (!r.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '字典项不存在')
}

// ---------- 角色 / 权限 / 矩阵 ----------
const ROLE_COLS = 'code, name, "desc", external, color, preset, projects'
export function listRoles(scope, project) {
  const f = projectScopeClause(scope, project, 1)
  return pool.query(`SELECT ${ROLE_COLS} FROM roles WHERE true${f.clause} ORDER BY code`, f.params).then((r) => r.rows)
}
async function seedRolePermissions(roleCode, roleName, projects) {
  const { rows } = await pool.query('SELECT code FROM permissions WHERE allow ? $1::text', [roleName])
  for (const { code } of rows) {
    await pool.query(
      `INSERT INTO role_permissions(role_code, project_code, perm_code) VALUES ($1,'ALL',$2)
       ON CONFLICT DO NOTHING`, [roleCode, code])
    for (const project of projects) {
      await pool.query(
        `INSERT INTO role_permissions(role_code, project_code, perm_code) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`, [roleCode, project, code])
    }
  }
}

export async function createRole(b, req) {
  const projects = await validateProjects(normalizeProjects(b.projects))
  assertProjectsRequired(req, projects)
  try {
    await pool.query(
      `INSERT INTO roles(code, name, "desc", external, color, preset, projects)
       VALUES ($1,$2,$3,COALESCE($4,false),$5,COALESCE($6,false),$7::text[])`,
      [b.code, b.name, b.desc, b.external, b.color, b.preset, projects])
    await seedRolePermissions(b.code, b.name, projects)
    return (await pool.query(`SELECT ${ROLE_COLS} FROM roles WHERE code=$1`, [b.code])).rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}
export async function updateRole(code, b, req) {
  const existing = (await pool.query('SELECT name, projects, preset FROM roles WHERE code=$1', [code])).rows[0]
  if (!existing) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
  if (existing.preset) throw new HttpError(409, ERR.CONFLICT, '系统预置角色不允许编辑', [{ field: 'code' }])
  const projects = b.projects === undefined
    ? existing.projects
    : await validateProjects(normalizeProjects(b.projects))
  assertProjectsRequired(req, projects)
  try {
    const { rows } = await pool.query(
      `UPDATE roles SET name=COALESCE($2,name), "desc"=COALESCE($3,"desc"), external=COALESCE($4,external),
         color=COALESCE($5,color), preset=COALESCE($6,preset), projects=COALESCE($7::text[],projects)
       WHERE code=$1 RETURNING ${ROLE_COLS}`,
      [code, b.name, b.desc, b.external, b.color, b.preset, projects])
    if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
    for (const project of projects) {
      await pool.query(
        `INSERT INTO role_permissions(role_code, project_code, perm_code)
         SELECT $1, $2, perm_code FROM role_permissions
         WHERE role_code=$1 AND project_code='ALL' ON CONFLICT DO NOTHING`, [code, project])
      await pool.query(
        `INSERT INTO role_button_permissions(role_code, project_code, perm_code)
         SELECT $1, $2, perm_code FROM role_button_permissions
         WHERE role_code=$1 AND project_code='ALL' ON CONFLICT DO NOTHING`, [code, project])
    }
    return rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}
export async function removeRole(code) {
  const found = (await pool.query('SELECT preset FROM roles WHERE code=$1', [code])).rows[0]
  if (!found) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
  if (found.preset) throw new HttpError(409, ERR.CONFLICT, '系统预置角色不允许删除', [{ field: 'code' }])
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users WHERE role_code=$1', [code])
  if (rows[0].n > 0) throw new HttpError(409, ERR.CONFLICT, `有 ${rows[0].n} 个账号使用该角色，禁止删除`)
  const { rowCount } = await pool.query('DELETE FROM roles WHERE code=$1', [code])
  if (!rowCount) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
}

const PERMISSION_COLS = 'code, module, name, "desc", allow, no_assign, is_menu'
export const listPermissions = () => pool.query(`SELECT ${PERMISSION_COLS} FROM permissions ORDER BY code`).then((r) => r.rows)
export async function createPermission(b) {
  try {
    await pool.query(
      `INSERT INTO permissions(code, module, name, "desc", allow, no_assign, is_menu)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,false),COALESCE($7,false))`,
      [b.code, b.module, b.name, b.desc, b.allow ? JSON.stringify(b.allow) : null, b.no_assign, b.is_menu])
    return (await pool.query(`SELECT ${PERMISSION_COLS} FROM permissions WHERE code=$1`, [b.code])).rows[0]
  } catch (e) { wrap(e) }
}
export async function updatePermission(code, b) {
  const { rows } = await pool.query(
    `UPDATE permissions SET module=COALESCE($2,module), name=COALESCE($3,name), "desc"=COALESCE($4,"desc"),
       no_assign=COALESCE($5,no_assign), is_menu=COALESCE($6,is_menu)
     WHERE code=$1 RETURNING ${PERMISSION_COLS}`,
    [code, b.module, b.name, b.desc, b.no_assign, b.is_menu])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '权限不存在')
  // 标记为禁止分配时，清除非管理员角色的历史授权；管理员角色始终拥有全部权限，不受影响。
  if (b.no_assign === true) {
    await pool.query(
      `DELETE FROM role_permissions rp USING roles r
       WHERE rp.role_code = r.code AND rp.perm_code = $1
         AND NOT (r.code = $2 OR r.name = $3)`,
      [code, SYSTEM_ADMIN_ROLE_CODE, SYSTEM_ADMIN_ROLE_NAME])
  }
  return rows[0]
}
export async function removePermission(code) {
  const { rowCount } = await pool.query('DELETE FROM permissions WHERE code=$1', [code])
  if (!rowCount) throw new HttpError(404, ERR.NOT_FOUND, '权限不存在')
}

// 权限分配矩阵：GET/PUT 均按项目作用域隔离，ALL 为全局默认模板。
export function getRolePerms(scope, project) {
  const target = normalizeProjectFilter(project)[0] || 'ALL'
  const f = projectScopeClause(scope, target === 'ALL' ? undefined : target, 1, 'r')
  const params = [...f.params, target]
  return pool.query(
    `SELECT rp.role_code, rp.perm_code FROM role_permissions rp
     JOIN roles r ON r.code = rp.role_code WHERE true${f.clause}
       AND rp.project_code = $${params.length}::text
     ORDER BY rp.role_code, rp.perm_code`, params).then((r) => r.rows)
}
export async function putRolePerms(roleCode, permCodes, actor, scope, project) {
  const target = normalizeProjectFilter(project)[0] || 'ALL'
  if (target === 'ALL' && !isSystemAdminRole(actor?.role_code, actor?.role)) {
    throw new HttpError(403, ERR.FORBIDDEN, '无权维护全部项目角色权限')
  }
  const role = await pool.query('SELECT code, name, projects FROM roles WHERE code=$1', [roleCode])
  if (!role.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
  if (scope !== null && scope !== undefined && target !== 'ALL' && !scope.includes(target)) {
    throw new HttpError(403, ERR.FORBIDDEN, `无权维护项目：${target}`)
  }
  const own = role.rows[0].projects || []
  if (target !== 'ALL' && !own.includes('ALL') && !own.includes(target)) {
    throw new HttpError(403, ERR.FORBIDDEN, '角色不适用于该项目', [{ field: 'role_code' }])
  }
  // 管理员角色（R01/管理员）的权限仅系统管理员角色可修改，防止绕过界面。
  if (isSystemAdminRole(role.rows[0].code, role.rows[0].name)
      && !isSystemAdminRole(actor?.role_code, actor?.role)) {
    throw new HttpError(403, ERR.FORBIDDEN, '管理员角色的权限仅系统管理员角色可修改', [{ field: 'role_code' }])
  }
  const targetIsAdmin = isSystemAdminRole(role.rows[0].code, role.rows[0].name)
  // 纵深防御：系统状态监控、备份、许可权限即使误标 no_assign=false，也不允许非系统管理员分配。
  const ADMIN_ONLY_PERMS = new Set([
    'SECURITY_TAB_SYSTEM_MONITOR',
    'SECURITY_TAB_BACKUP', 'SECURITY_TAB_LICENSE',
  ])
  if (!isSystemAdminRole(actor?.role_code, actor?.role)
      && permCodes.some((p) => ADMIN_ONLY_PERMS.has(p))) {
    throw new HttpError(403, ERR.FORBIDDEN, '系统状态监控/备份/许可权限仅系统管理员可分配', [{ field: 'perm_codes' }])
  }
  if (!targetIsAdmin && permCodes.length) {
    const { rows: blocked } = await pool.query(
      'SELECT code FROM permissions WHERE no_assign=true AND code = ANY($1::text[])', [permCodes])
    if (blocked.length) {
      throw new HttpError(409, ERR.CONFLICT, '以下权限禁止分配：' + blocked.map((x) => x.code).join('、'),
        [{ field: 'perm_codes' }])
    }
  }
  let finalCodes = permCodes
  if (targetIsAdmin) {
    const { rows: forced } = await pool.query('SELECT code FROM permissions WHERE no_assign=true')
    finalCodes = [...new Set([...permCodes, ...forced.map((r) => r.code)])]
  }
  // 界面只维护菜单权限；同一项目作用域内的非菜单功能权限保留原有授权。
  const { rows: kept } = await pool.query(
    `SELECT rp.perm_code FROM role_permissions rp
     JOIN permissions p ON p.code = rp.perm_code
     WHERE rp.role_code=$1 AND rp.project_code=$2 AND p.is_menu=false`, [roleCode, target])
  finalCodes = [...new Set([...finalCodes, ...kept.map((r) => r.perm_code)])]
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('DELETE FROM role_permissions WHERE role_code=$1 AND project_code=$2', [roleCode, target])
    for (const pc of finalCodes) {
      await client.query(
        `INSERT INTO role_permissions(role_code, project_code, perm_code) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`, [roleCode, target, pc])
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    if (e.code === FK) throw new HttpError(409, ERR.CONFLICT, '包含不存在的权限编码')
    throw e
  } finally {
    client.release()
  }
  return getRolePerms(scope, target)
}

// 按钮权限：仅维护非菜单权限位，按项目作用域隔离，不影响菜单授权
export async function getRoleButtonPerms(roleCode, project) {
  const target = normalizeProjectFilter(project)[0] || 'ALL'
  const { rows } = await pool.query(
    `SELECT rp.perm_code FROM role_permissions rp
     JOIN permissions p ON p.code = rp.perm_code
     WHERE rp.role_code=$1 AND rp.project_code=$2 AND p.is_menu=false
     ORDER BY rp.perm_code`, [roleCode, target])
  return rows.map((r) => r.perm_code)
}
async function assertRoleButtonEditable(roleCode, actor, scope, target) {
  const role = await pool.query('SELECT code, name, projects FROM roles WHERE code=$1', [roleCode])
  if (!role.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
  const own = role.rows[0].projects || []
  if (target !== 'ALL' && !own.includes('ALL') && !own.includes(target)) {
    throw new HttpError(403, ERR.FORBIDDEN, '角色不适用于该项目', [{ field: 'role_code' }])
  }
  if (target === 'ALL' && !isSystemAdminRole(actor?.role_code, actor?.role)) {
    throw new HttpError(403, ERR.FORBIDDEN, '无权维护全部项目角色权限')
  }
  if (scope !== null && scope !== undefined && target !== 'ALL' && !scope.includes(target)) {
    throw new HttpError(403, ERR.FORBIDDEN, `无权维护项目：${target}`)
  }
  const targetIsAdmin = isSystemAdminRole(role.rows[0].code, role.rows[0].name)
  if (targetIsAdmin && !isSystemAdminRole(actor?.role_code, actor?.role)) {
    throw new HttpError(403, ERR.FORBIDDEN, '管理员角色的权限仅系统管理员角色可修改', [{ field: 'role_code' }])
  }
  return targetIsAdmin
}
export async function putRoleButtonPerms(roleCode, permCodes, actor, scope, project) {
  const target = normalizeProjectFilter(project)[0] || 'ALL'
  const targetIsAdmin = await assertRoleButtonEditable(roleCode, actor, scope, target)
  const codes = [...new Set((permCodes || []).map(String).filter(Boolean))]
  const { rows: defs } = await pool.query(
    'SELECT code, is_menu, no_assign FROM permissions WHERE code = ANY($1::text[])', [codes])
  const map = new Map(defs.map((d) => [d.code, d]))
  const invalid = codes.filter((c) => !map.has(c))
  if (invalid.length) throw new HttpError(400, ERR.VALIDATION, '权限编码不存在：' + invalid.join('、'))
  const menu = codes.filter((c) => map.get(c).is_menu)
  if (menu.length) throw new HttpError(400, ERR.VALIDATION, '按钮权限接口不接受菜单权限：' + menu.join('、'))
  const blocked = codes.filter((c) => map.get(c).no_assign)
  if (blocked.length && !targetIsAdmin) {
    throw new HttpError(409, ERR.CONFLICT, '以下权限禁止分配：' + blocked.join('、'))
  }
  let finalCodes = codes
  if (targetIsAdmin) {
    const { rows: forced } = await pool.query(
      'SELECT code FROM permissions WHERE no_assign=true AND is_menu=false')
    finalCodes = [...new Set([...codes, ...forced.map((r) => r.code)])]
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `DELETE FROM role_permissions WHERE role_code=$1 AND project_code=$2 AND perm_code = ANY($3::text[])`,
      [roleCode, target, [...MANAGED_BUTTON_CODES]])
    for (const pc of finalCodes) {
      await client.query(
        `INSERT INTO role_permissions(role_code, project_code, perm_code) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`, [roleCode, target, pc])
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  return getRoleButtonPerms(roleCode, target)
}

const splitCodes = parseProjectFilter

// 角色 × 项目维度的按钮/字段权限配置，供“按钮权限”页批量读取与授权。
export async function getRoleActionPerms(scope, roleCodes = [], projectCodes = [], actor) {
  const admin = isSystemAdminRole(actor?.role_code, actor?.role)
  const { rows: allRoles } = await pool.query('SELECT code, name, projects FROM roles ORDER BY code')
  const roles = allRoles.filter((r) => !isSystemAdminRole(r.code, r.name)
    && (!roleCodes.length || roleCodes.includes(r.code))
    && (scope == null || (r.projects || []).includes('ALL') || (r.projects || []).some((p) => scope.includes(p))))
  const { rows: allProjects } = await pool.query('SELECT code FROM projects WHERE enabled=true ORDER BY code')
  // 显式指定的项目也要受可见范围约束：ALL 仅管理员可用；具体项目须在 scope 内（scope 为空=不受限）。
  const projects = projectCodes.length
    ? projectCodes.filter((p) => (p === 'ALL' ? admin : (scope === null || scope === undefined || scope.includes(p))))
    : (scope ? [...scope] : (admin ? ['ALL', ...allProjects.map((p) => p.code)] : allProjects.map((p) => p.code)))
  if (!roles.length || !projects.length) return { grants: [] }

  const roleParam = roles.map((r) => r.code)
  const [{ rows: buttonRows }, { rows: fieldRows }] = await Promise.all([
    pool.query(`SELECT role_code, project_code, perm_code FROM role_button_permissions
                WHERE role_code = ANY($1::text[]) AND project_code = ANY($2::text[])
                ORDER BY perm_code`, [roleParam, projects]),
    pool.query(`SELECT role_code, project_code, module, field_key, mode FROM role_field_permissions
                WHERE role_code = ANY($1::text[]) AND project_code = ANY($2::text[])
                ORDER BY module, field_key`, [roleParam, projects]),
  ])
  const keyOf = (role, project) => `${role}\u0000${project}`
  const buttons = new Map()
  for (const r of buttonRows) {
    const key = keyOf(r.role_code, r.project_code)
    if (!buttons.has(key)) buttons.set(key, [])
    buttons.get(key).push(r.perm_code)
  }
  const fields = new Map()
  for (const r of fieldRows) {
    const key = keyOf(r.role_code, r.project_code)
    if (!fields.has(key)) fields.set(key, [])
    fields.get(key).push({ module: r.module, field_key: r.field_key, mode: r.mode })
  }
  return {
    grants: roles.flatMap((r) => projects.map((p) => ({
      role_code: r.code,
      project_code: p,
      button_codes: buttons.get(keyOf(r.code, p)) || [],
      field_rules: fields.get(keyOf(r.code, p)) || [],
    }))),
  }
}

export async function putRoleActionPerms(payload, actor, scope) {
  const roleCodes = [...new Set((payload?.role_codes || []).map(String).filter(Boolean))]
  const projectCodes = [...new Set((payload?.project_codes || []).map(String).filter(Boolean))]
  const buttonCodes = [...new Set((payload?.button_codes || []).map(String).filter(Boolean))]
  const fieldRules = []
  for (const r of (payload?.field_rules || [])) {
    if (!r?.module || !r?.field_key || !['edit', 'readonly'].includes(r?.mode)) {
      throw new HttpError(400, ERR.VALIDATION, '字段权限配置非法')
    }
    if (!fieldRules.some((x) => x.module === r.module && x.field_key === r.field_key)) {
      fieldRules.push({ module: String(r.module), field_key: String(r.field_key), mode: r.mode })
    }
  }
  if (!isSystemAdminRole(actor?.role_code, actor?.role) && projectCodes.includes('ALL')) {
    throw new HttpError(403, ERR.SCOPE, '无权维护全部项目权限')
  }
  if (scope) {
    const bad = projectCodes.find((p) => p !== 'ALL' && !scope.includes(p))
    if (bad) throw new HttpError(403, ERR.SCOPE, `无权维护项目：${bad}`)
  }
  const { rows: roleRows } = await pool.query('SELECT code, name FROM roles WHERE code = ANY($1::text[])', [roleCodes])
  if (roleRows.length !== roleCodes.length) throw new HttpError(404, ERR.NOT_FOUND, '角色不存在')
  if (roleRows.some((r) => isSystemAdminRole(r.code, r.name))) {
    throw new HttpError(400, ERR.VALIDATION, '管理员角色无需配置按钮权限')
  }
  for (const code of roleCodes) {
    for (const project of projectCodes) {
      await assertRoleButtonEditable(code, actor, scope, project)
    }
  }

  const { rows: defs } = await pool.query(
    'SELECT code, is_menu, no_assign FROM permissions WHERE code = ANY($1::text[])', [buttonCodes])
  const defMap = new Map(defs.map((d) => [d.code, d]))
  const invalid = buttonCodes.filter((c) => !defMap.has(c))
  if (invalid.length) throw new HttpError(400, ERR.VALIDATION, '权限编码不存在：' + invalid.join('、'))
  const menu = buttonCodes.filter((c) => defMap.get(c).is_menu)
  if (menu.length) throw new HttpError(400, ERR.VALIDATION, '按钮权限不接受菜单权限：' + menu.join('、'))
  const hasNonAdmin = roleRows.some((r) => !isSystemAdminRole(r.code, r.name))
  const blocked = buttonCodes.filter((c) => defMap.get(c).no_assign)
  if (blocked.length && hasNonAdmin) {
    throw new HttpError(409, ERR.CONFLICT, '以下权限禁止分配：' + blocked.join('、'))
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const role of roleCodes) {
      for (const project of projectCodes) {
        await client.query('DELETE FROM role_button_permissions WHERE role_code=$1 AND project_code=$2', [role, project])
        await client.query('DELETE FROM role_field_permissions WHERE role_code=$1 AND project_code=$2', [role, project])
        for (const perm of buttonCodes) {
          await client.query(
            'INSERT INTO role_button_permissions(role_code, project_code, perm_code) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [role, project, perm])
        }
        for (const rule of fieldRules) {
          await client.query(
            `INSERT INTO role_field_permissions(role_code, project_code, module, field_key, mode)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT (role_code, project_code, module, field_key)
             DO UPDATE SET mode=EXCLUDED.mode`,
            [role, project, rule.module, rule.field_key, rule.mode])
        }
      }
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  // 兼容现有运行时鉴权：按角色 × 项目把按钮权限镜像到 role_permissions。
  for (const role of roleCodes) {
    for (const project of projectCodes) {
      await putRoleButtonPerms(role, buttonCodes, actor, scope, project)
    }
  }
  return getRoleActionPerms(scope, roleCodes, projectCodes, actor)
}

// ---------- 用户 ----------
const internalActor = { scope: null, profile: { role_code: SYSTEM_ADMIN_ROLE_CODE, role: SYSTEM_ADMIN_ROLE_NAME } }
const isActorSystemAdmin = (req) => isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)

export async function listUsers(scope, project, req) {
  const params = []
  let where = ''
  // 内置 admin 账号仅系统管理员可见；其他角色即使有用户管理页签权限也不展示该账号。
  if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
    where += " AND u.username <> 'admin'"
  }
  if (scope !== null && scope !== undefined) {
    if (!scope.length) where += ' AND FALSE'
    else { params.push(scope); where += ` AND (u.projects ? 'ALL' OR u.projects ?| $${params.length}::text[])` }
  }
  const codes = normalizeProjectFilter(project)
  if (codes.length) {
    params.push(codes)
    where += ` AND (u.projects ?| $${params.length}::text[] OR u.projects ? 'ALL')`
  }
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.person, u.personnel_code, u.company_name, u.status, u.projects,
            u.role_code, r.name AS role_name, u.preset
     FROM users u LEFT JOIN roles r ON r.code = u.role_code WHERE true${where} ORDER BY u.id`, params)
  return rows
}
export async function createUser(b, req, options = {}) {
  const actorIsAdmin = options.fromPersonnel || isActorSystemAdmin(req)
  const username = String(b.username ?? '').trim()
  const role = await pool.query('SELECT code, name FROM roles WHERE code=$1', [b.role_code])
  if (!role.rowCount) throw new HttpError(400, ERR.VALIDATION, '角色编码不存在', [{ field: 'role_code' }])
  // admin 是内置账号，禁止新建同名账号；管理员角色也不允许通过接口授予任何新账号。
  if (username.toLowerCase() === 'admin') {
    throw new HttpError(409, ERR.CONFLICT, '内置 admin 账号不允许新建', [{ field: 'username' }])
  }
  if (isSystemAdminRole(role.rows[0].code, role.rows[0].name)) {
    throw new HttpError(409, ERR.CONFLICT, '管理员角色不允许新建账号', [{ field: 'role_code' }])
  }
  if (b.preset && !actorIsAdmin) {
    throw new HttpError(403, ERR.FORBIDDEN, '仅系统管理员可创建预置账号', [{ field: 'preset' }])
  }
  // 前端可只传人员编码：从人员档案派生展示姓名（与公司），不改变注册接口的姓名判重规则。
  let personName = b.person
  let companyInput = b.company_name
  const personnelCode = text(b.personnel_code) || null
  if (personnelCode && !options.fromPersonnel) {
    const person = await assertPersonnelCode(personnelCode, { field: 'personnel_code', label: '人员' })
    personName = person.name
    if (!text(companyInput)) companyInput = person.company_name
  }
  if (!options.fromPersonnel) await assertPersonNameAvailable(personName, companyInput)
  const projects = await validateProjects(normalizeProjects(b.projects), !!options.fromPersonnel)
  assertProjectsRequired(req ?? internalActor, projects)
  assertCompanyRequired(req ?? internalActor, companyInput)
  const passwordHash = (options.fromPersonnel && b.password_hash)
    ? b.password_hash
    : (b.password ? bcrypt.hashSync(b.password, 10) : null)
  if (!passwordHash) throw new HttpError(400, ERR.VALIDATION, '密码必填', [{ field: 'password' }])
  const companyName = String(companyInput ?? '').trim() || null
  try {
    const { rows } = await pool.query(
      `INSERT INTO users(username, password_hash, person, personnel_code, role_code, status, projects, preset, company_name, must_change_password)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'启用'),$7,COALESCE($8,false),$9,true)
       RETURNING id, username, person, personnel_code, role_code, status, projects, preset, company_name`,
      [username, passwordHash, personName ?? null, personnelCode,
        b.role_code, b.status, JSON.stringify(projects), b.preset, companyName])
    return rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}
export async function updateUser(id, b, req, options = {}) {
  const existing = (await pool.query(
    'SELECT username, preset, person, personnel_code, company_name, role_code, projects FROM users WHERE id=$1', [id])).rows[0]
  if (!existing) throw new HttpError(404, ERR.NOT_FOUND, '用户不存在')
  // 目标账号必须属于当前用户可见项目，避免通过提交新的 projects 把其他项目账号“改”到自己的范围内。
  assertPersonnelVisible(req, existing)
  const actorIsAdmin = options.fromPersonnel || isActorSystemAdmin(req)
  const isBuiltinAdmin = String(existing.username).toLowerCase() === 'admin'
  const protectedUser = existing.preset === true || isBuiltinAdmin
  if (protectedUser && !actorIsAdmin) {
    throw new HttpError(403, ERR.FORBIDDEN, '仅系统管理员可维护预置账号', [{ field: 'id' }])
  }
  const finalRoleCode = b.role_code ?? existing.role_code
  const role = await pool.query('SELECT code, name FROM roles WHERE code=$1', [finalRoleCode])
  if (!role.rowCount) throw new HttpError(400, ERR.VALIDATION, '角色编码不存在', [{ field: 'role_code' }])
  const targetIsAdminRole = isSystemAdminRole(role.rows[0].code, role.rows[0].name)
  // 管理员角色仅内置 admin 账号可用；其他账号不得被授予，内置 admin 也不得被降级。
  if (!isBuiltinAdmin && targetIsAdminRole) {
    throw new HttpError(409, ERR.CONFLICT, '管理员角色仅系统预置 admin 账号可用', [{ field: 'role_code' }])
  }
  if (isBuiltinAdmin && !targetIsAdminRole) {
    throw new HttpError(409, ERR.CONFLICT, '内置 admin 账号不得变更管理员角色', [{ field: 'role_code' }])
  }
  if (b.preset !== undefined && !actorIsAdmin) {
    throw new HttpError(403, ERR.FORBIDDEN, '仅系统管理员可维护预置标记', [{ field: 'preset' }])
  }
  const projects = b.projects === undefined
    ? normalizeProjects(existing.projects)
    : await validateProjects(normalizeProjects(b.projects), !!options.fromPersonnel)
  // 与新增一致：传 personnel_code 时按人员档案派生展示姓名/公司。
  const requestedCode = text(b.personnel_code)
  let personInput = b.person
  let companyInput = b.company_name
  if (requestedCode && !options.fromPersonnel) {
    const person = await assertPersonnelCode(requestedCode, { field: 'personnel_code', label: '人员' })
    personInput = person.name
    if (!text(companyInput)) companyInput = person.company_name
  }
  const finalUsername = b.username ?? existing.username
  const finalPerson = personInput ?? existing.person
  const finalCompany = companyInput === undefined
    ? existing.company_name
    : (String(companyInput).trim() || null)
  if (isBuiltinAdmin && b.status !== undefined && b.status !== '启用') {
    throw new HttpError(409, ERR.CONFLICT, '内置 admin 账号不允许停用', [{ field: 'status' }])
  }
  if (existing.personnel_code && !options.fromPersonnel && !requestedCode) {
    const changed = finalUsername !== existing.username
      || String(finalPerson ?? '') !== String(existing.person ?? '')
      || String(finalCompany ?? '') !== String(existing.company_name ?? '')
      || !sameCodes(projects, normalizeProjects(existing.projects))
    if (changed) {
      throw new HttpError(409, ERR.CONFLICT,
        '该账号由人员档案下推，用户名/姓名/所属公司/所属项目须在人员档案中修改后同步', [{ field: 'personnel_code' }])
    }
  }
  // 仅在姓名或公司实际变化时校验组合唯一性；只重置密码/改状态不应被历史同名数据卡住。
  const personChanged = (b.person !== undefined || !!requestedCode)
    && String(finalPerson ?? '').trim().toLowerCase() !== String(existing.person ?? '').trim().toLowerCase()
  const companyChanged = (companyInput !== undefined)
    && String(finalCompany ?? '').trim() !== String(existing.company_name ?? '').trim()
  if (!options.fromPersonnel && (personChanged || companyChanged)) {
    await assertPersonNameAvailable(finalPerson, finalCompany, id)
  }
  assertProjectsRequired(req ?? internalActor, projects)
  assertCompanyRequired(req ?? internalActor, finalCompany)
  const hash = b.password ? bcrypt.hashSync(b.password, 10) : null
  try {
    const { rows } = await pool.query(
      `UPDATE users SET person=COALESCE($2,person), role_code=COALESCE($3,role_code), status=COALESCE($4,status),
         projects=COALESCE($5,projects), password_hash=COALESCE($6,password_hash), preset=COALESCE($7,preset),
         personnel_code=COALESCE($8,personnel_code), company_name=COALESCE($9,company_name),
         must_change_password=COALESCE($10::boolean, must_change_password)
       WHERE id=$1 RETURNING id, username, person, personnel_code, company_name, role_code, status, projects, preset`,
      [id, finalPerson, b.role_code, b.status, b.projects === undefined ? null : JSON.stringify(projects), hash, b.preset,
        requestedCode || (options.fromPersonnel ? (b.personnel_code ?? null) : null), finalCompany,
        b.password ? true : null])
    if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '用户不存在')
    return rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}
export async function removeUser(id, req) {
  const found = await pool.query('SELECT username, preset, projects FROM users WHERE id=$1', [id])
  if (!found.rows[0]) throw new HttpError(404, ERR.NOT_FOUND, '用户不存在')
  // 删除同样受项目范围约束：不能跨项目删除其它项目账号。
  assertPersonnelVisible(req, found.rows[0])
  const isBuiltinAdmin = String(found.rows[0].username).toLowerCase() === 'admin'
  if (isBuiltinAdmin) {
    throw new HttpError(409, ERR.CONFLICT, '内置 admin 账号不允许删除', [{ field: 'username' }])
  }
  if (found.rows[0].preset === true && !isActorSystemAdmin(req)) {
    throw new HttpError(403, ERR.FORBIDDEN, '仅系统管理员可删除预置账号', [{ field: 'id' }])
  }
  await pool.query('DELETE FROM users WHERE id=$1', [id])
}

// ---------- 自定义字段 / 必填字段 ----------
const CUSTOM_COLS = 'key, label, type, module, enabled, preset, projects'
export const listCustomFields = (scope) => {
  const s = scopeClause(scope, 1)
  return pool.query(`SELECT ${CUSTOM_COLS} FROM custom_fields WHERE true${s.clause} ORDER BY key`, s.params).then((r) => r.rows)
}
export async function createCustomField(b) {
  const max = await pool.query(`SELECT COALESCE(max(substring(key from '\\d+')::int),0) AS m FROM custom_fields WHERE key ~ '^cf_\\d+$'`)
  const key = `cf_${max.rows[0].m + 1}`
  const projects = await validateProjects(normalizeProjects(b.projects))
  const module = b.module === 'plan' ? 'plan' : 'issue'
  const { rows } = await pool.query(
    `INSERT INTO custom_fields(key, label, type, module, enabled, preset, projects)
     VALUES ($1,$2,$3,$4,COALESCE($5,true),COALESCE($6,false),$7::text[])
     RETURNING ${CUSTOM_COLS}`,
    [key, b.label, b.type, module, b.enabled, b.preset, projects])
  await pool.query(
    `INSERT INTO role_field_permissions(role_code, project_code, module, field_key, mode)
     SELECT r.code, p.code, $1::text, $2::text, 'edit'
     FROM roles r
     CROSS JOIN (SELECT 'ALL'::text AS code UNION SELECT code FROM projects WHERE enabled) p
     WHERE r.code <> $3 AND r.name <> '管理员'
     ON CONFLICT DO NOTHING`, [module, key, SYSTEM_ADMIN_ROLE_CODE])
  return rows[0]
}
export async function updateCustomField(key, b) {
  const projects = b.projects === undefined ? null : await validateProjects(normalizeProjects(b.projects))
  const module = b.module === undefined ? null : (b.module === 'plan' ? 'plan' : 'issue')
  const { rows } = await pool.query(
    `UPDATE custom_fields SET label=COALESCE($2,label), type=COALESCE($3,type), module=COALESCE($4,module),
       enabled=COALESCE($5,enabled), preset=COALESCE($6,preset), projects=COALESCE($7::text[],projects)
     WHERE key=$1 RETURNING ${CUSTOM_COLS}`,
    [key, b.label, b.type, module, b.enabled, b.preset, projects])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '自定义字段不存在')
  if (module) {
    await pool.query('UPDATE role_field_permissions SET module=$2 WHERE field_key=$1', [key, module])
  }
  return rows[0]
}
export async function removeCustomField(key) {
  const r = await pool.query('DELETE FROM custom_fields WHERE key=$1', [key])
  if (!r.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '自定义字段不存在')
}

// 必填规则：每条含 field_key + projects（空数组=全局必填），按 module 区分问题跟踪与项目计划
const normalizeFieldModule = (module) => (module === 'plan' ? 'plan' : 'issue')
export async function getRequiredFields(project, module = 'issue') {
  const m = normalizeFieldModule(module)
  const sql = project
    ? `SELECT field_key FROM required_fields WHERE module=$2
       AND (cardinality(projects)=0 OR projects && $1::text[]) ORDER BY field_key`
    : `SELECT field_key FROM required_fields WHERE module=$1 ORDER BY field_key`
  const { rows } = await pool.query(sql, project ? [[project], m] : [m])
  return rows.map((x) => x.field_key)
}
// 配置界面读取规则：受限用户仅看到自己可见的项目部分；全局规则保持空数组（只读）
export async function getRequiredFieldRules(scope, module = 'issue') {
  const m = normalizeFieldModule(module)
  const { rows } = await pool.query(
    'SELECT field_key, projects FROM required_fields WHERE module=$1 ORDER BY field_key', [m])
  if (scope === null || scope === undefined) return rows
  const result = []
  for (const r of rows) {
    const projects = r.projects || []
    if (!projects.length || projects.includes('ALL')) {
      result.push({ field_key: r.field_key, projects })
      continue
    }
    const visible = projects.filter((p) => scope.includes(p))
    if (visible.length) result.push({ field_key: r.field_key, projects: visible })
  }
  return result
}
export async function putRequiredFields(fields, req, project, module = 'issue') {
  // fields: [{ field_key }]；project 有值时只维护该项目的必填标记，其余规则保持原样
  const m = normalizeFieldModule(module)
  const scope = req?.scope ?? null
  if (project === 'ALL') throw new HttpError(400, ERR.VALIDATION, '项目过滤不支持 ALL，请使用全局配置')
  if (project) {
    await validateProjects([project])
    if (scope && !scope.includes(project)) throw new HttpError(403, ERR.SCOPE, `无权维护项目：${project}`)
  } else if (scope) {
    throw new HttpError(403, ERR.SCOPE, '受限用户请在项目过滤下维护必填字段')
  }

  const { rows: existingRows } = await pool.query(
    'SELECT field_key, projects FROM required_fields WHERE module=$1', [m])
  const existing = new Map(existingRows.map((r) => [r.field_key, r.projects || []]))
  const submitted = new Set((fields || []).map((f) => String(f.field_key)))

  if (project) {
    for (const key of submitted) {
      if (!existing.has(key)) {
        existing.set(key, [project])
        continue
      }
      const old = existing.get(key)
      if (!old.length || old.includes('ALL')) {
        throw new HttpError(403, ERR.SCOPE, '全局必填字段请到全局配置中修改')
      }
      existing.set(key, [...old.filter((p) => p !== project), project])
    }
    for (const [key, old] of existing) {
      if (!old.length || old.includes('ALL') || submitted.has(key)) continue
      const remaining = old.filter((p) => p !== project)
      if (remaining.length) existing.set(key, remaining)
      else existing.delete(key)
    }
  } else {
    // 全局配置：只调整全局规则，项目专属规则保持原样
    for (const key of submitted) existing.set(key, [])
    for (const [key, old] of existing) {
      if (!old.length && !submitted.has(key)) existing.delete(key)
    }
  }

  const final = [...existing.entries()]
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('DELETE FROM required_fields WHERE module=$1', [m])
    for (const [fieldKey, projects] of final) {
      await client.query(
        `INSERT INTO required_fields(module, field_key, projects) VALUES ($1,$2,$3::text[])
         ON CONFLICT (module, field_key) DO UPDATE SET projects=EXCLUDED.projects`,
        [m, fieldKey, projects])
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  return getRequiredFieldRules(scope, m)
}

// ---------- 通知类型 / 待办优先级 / 预警规则 ----------
const NOTICE_COLS = 'id, name, enabled, preset, projects'
export const listNoticeTypes = (scope) => {
  const s = scopeClause(scope, 1)
  return pool.query(`SELECT ${NOTICE_COLS} FROM notice_types WHERE true${s.clause} ORDER BY id`, s.params).then((r) => r.rows)
}
export const createNoticeType = async (b) => {
  const projects = await validateProjects(normalizeProjects(b.projects))
  return pool.query(`INSERT INTO notice_types(name, enabled, preset, projects) VALUES ($1,COALESCE($2,true),COALESCE($3,false),$4::text[]) RETURNING ${NOTICE_COLS}`,
    [b.name, b.enabled, b.preset, projects])
    .then((r) => r.rows[0]).catch((e) => wrap(e))
}
export async function updateNoticeType(id, b) {
  try {
    const projects = b.projects === undefined ? null : await validateProjects(normalizeProjects(b.projects))
    const { rows } = await pool.query(
      `UPDATE notice_types SET name=COALESCE($2,name), enabled=COALESCE($3,enabled), preset=COALESCE($4,preset),
         projects=COALESCE($5::text[],projects) WHERE id=$1 RETURNING ${NOTICE_COLS}`,
      [id, b.name, b.enabled, b.preset, projects])
    if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '通知类型不存在')
    return rows[0]
  } catch (e) { throw e.httpStatus ? e : wrap(e) }
}
export async function removeNoticeType(id) {
  const r = await pool.query('DELETE FROM notice_types WHERE id=$1', [id])
  if (!r.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '通知类型不存在') // FK: notices 引用
}

const TODO_COLS = 'code, label, enabled, preset, projects'
export const listTodoPrios = (scope) => {
  const s = scopeClause(scope, 1)
  return pool.query(`SELECT ${TODO_COLS} FROM todo_prios WHERE true${s.clause} ORDER BY code`, s.params).then((r) => r.rows)
}
export const createTodoPrio = async (b) => {
  const projects = await validateProjects(normalizeProjects(b.projects))
  return pool.query(`INSERT INTO todo_prios(code, label, enabled, preset, projects) VALUES ($1,$2,COALESCE($3,true),COALESCE($4,false),$5::text[]) RETURNING ${TODO_COLS}`,
    [b.code, b.label, b.enabled, b.preset, projects])
    .then((r) => r.rows[0]).catch((e) => wrap(e))
}
export async function updateTodoPrio(code, b) {
  const projects = b.projects === undefined ? null : await validateProjects(normalizeProjects(b.projects))
  const { rows } = await pool.query(
    `UPDATE todo_prios SET label=COALESCE($2,label), enabled=COALESCE($3,enabled), preset=COALESCE($4,preset),
       projects=COALESCE($5::text[],projects) WHERE code=$1 RETURNING ${TODO_COLS}`,
    [code, b.label, b.enabled, b.preset, projects])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '待办优先级不存在')
  return rows[0]
}
export async function removeTodoPrio(code) {
  const r = await pool.query('DELETE FROM todo_prios WHERE code=$1', [code])
  if (!r.rowCount) throw new HttpError(404, ERR.NOT_FOUND, '待办优先级不存在')
}

const ALERT_COLS = 'id, key, enabled, days, label, preset, projects'

// 所有常规预警均可选；已有全局 ALL 规则的键标记 globalConfigured，引导按项目追加覆盖规则。
export async function listAlertRuleOptions(module) {
  const source = ALERT_RULE_OPTIONS_BY_MODULE[module]
    || (module ? [] : ALERT_RULE_OPTIONS)
  if (!source.length) return []
  const { rows } = await pool.query("SELECT DISTINCT key FROM alert_rules WHERE projects && ARRAY['ALL']::text[]")
  const globalKeys = new Set(rows.map((r) => r.key))
  return source.map((o) => ({ ...o, globalConfigured: globalKeys.has(o.key) }))
}

export function listAlertRules(scope, project, module = null) {
  const s = projectScopeClause(scope, project, 1)
  const params = [...s.params]
  let clause = s.clause
  const keys = ALERT_RULE_OPTIONS_BY_MODULE[module]?.map((o) => o.key)
  if (keys) {
    params.push(keys)
    clause += ` AND key = ANY($${params.length}::text[])`
  }
  return pool.query(`SELECT ${ALERT_COLS} FROM alert_rules WHERE true${clause} ORDER BY key, id`, params)
    .then((r) => r.rows)
}

function assertAlertProjectScope(req, projects) {
  if (!isSystemAdminRole(req?.profile?.role_code, req?.profile?.role) && projects.includes('ALL')) {
    throw new HttpError(403, ERR.SCOPE, '非管理员不能维护全部项目（ALL）预警规则', [{ field: 'projects' }])
  }
  assertProjectsEditable(req, projects)
}

async function resolveAlertProjects(req, value) {
  const projects = normalizeProjects(value)
  if (!projects.length && isSystemAdminRole(req?.profile?.role_code, req?.profile?.role)) {
    projects.push('ALL')
  }
  assertProjectsRequired(req, projects)
  assertAlertProjectScope(req, projects)
  return validateProjects(projects)
}

async function assertAlertRuleUnique(key, projects, excludeId = null) {
  const { rows } = await pool.query(
    `SELECT id FROM alert_rules WHERE key=$1 AND projects=$2::text[] AND ($3::bigint IS NULL OR id<>$3)`,
    [key, projects, excludeId])
  if (rows.length) {
    throw new HttpError(409, ERR.CONFLICT, '该项目下已存在同类预警规则', [{ field: 'key' }])
  }
}

export async function createAlertRule(b, req) {
  const option = ALERT_RULE_OPTIONS.find((o) => o.key === b.key)
  if (!option) throw new HttpError(400, ERR.VALIDATION, '预警规则类型非法', [{ field: 'key' }])
  const projects = await resolveAlertProjects(req, b.projects)
  // 已有全局规则时不能再追加 ALL；应改用具体项目规则覆盖全局配置。
  if (projects.includes('ALL')) {
    const { rows: globalRows } = await pool.query(
      "SELECT id FROM alert_rules WHERE key=$1 AND projects && ARRAY['ALL']::text[]", [b.key])
    if (globalRows.length) {
      throw new HttpError(409, ERR.CONFLICT, '已存在全局规则，请改选具体项目追加覆盖规则', [{ field: 'projects' }])
    }
  }
  await assertAlertRuleUnique(b.key, projects)
  const label = String(b.label || '').trim() || option.label
  const days = option.days ? (b.days ?? option.defaultDays) : null
  const { rows } = await pool.query(
    `INSERT INTO alert_rules(key, enabled, days, label, preset, projects)
     VALUES ($1,$2,$3,$4,false,$5::text[]) RETURNING ${ALERT_COLS}`,
    [b.key, b.enabled, days, label, projects])
  return rows[0]
}

async function findAlertRule(id) {
  const { rows } = await pool.query(`SELECT ${ALERT_COLS} FROM alert_rules WHERE id=$1`, [id])
  if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '预警规则不存在')
  return rows[0]
}

function assertAlertRuleEditable(rule) {
  if (rule.preset) throw new HttpError(409, ERR.CONFLICT, '系统预置预警规则不允许修改', [{ field: 'preset' }])
}

export async function putAlertRule(b, req) {
  const existing = await findAlertRule(b.id)
  assertAlertRuleEditable(existing)
  assertAlertProjectScope(req, existing.projects)
  const key = b.key ?? existing.key
  const option = ALERT_RULE_OPTIONS.find((o) => o.key === key)
  if (!option) throw new HttpError(400, ERR.VALIDATION, '预警规则类型非法', [{ field: 'key' }])
  const projects = b.projects === undefined ? existing.projects : await resolveAlertProjects(req, b.projects)
  await assertAlertRuleUnique(key, projects, existing.id)
  const days = option.days ? (b.days ?? existing.days ?? option.defaultDays) : null
  const { rows } = await pool.query(
    `UPDATE alert_rules SET key=$2, enabled=$3, days=$4, label=COALESCE($5,label), projects=$6::text[]
     WHERE id=$1 RETURNING ${ALERT_COLS}`,
    [existing.id, key, b.enabled, days, b.label ?? null, projects])
  return rows[0]
}

export async function removeAlertRule(id, req) {
  const existing = await findAlertRule(id)
  assertAlertRuleEditable(existing)
  assertAlertProjectScope(req, existing.projects)
  await pool.query('DELETE FROM alert_rules WHERE id=$1', [id])
}
