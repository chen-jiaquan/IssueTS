// 鉴权服务：用户查询 / 登录校验 / 用户档案（角色+权限位+可见项目）
import bcrypt from 'bcryptjs'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import { ACTION_FIELD_DEFS } from '../constants/actionFields.js'

const BASE_SELECT = `
  SELECT u.id, u.username, u.person, u.status, u.projects, u.role_code, u.password_hash,
         r.name AS role_name
  FROM users u LEFT JOIN roles r ON r.code = u.role_code`

export async function findUserByUsername(username) {
  const { rows } = await pool.query(`${BASE_SELECT} WHERE u.username = $1`, [username])
  return rows[0] || null
}

export async function findUserById(id) {
  const { rows } = await pool.query(`${BASE_SELECT} WHERE u.id = $1`, [id])
  return rows[0] || null
}

// 角色的权限位集合：按登录项目读取独立授权，未选项目时使用 ALL 默认模板。
export async function permsOfRole(roleCode, loginProject) {
  const target = loginProject && loginProject !== 'ALL' ? loginProject : 'ALL'
  const { rows } = await pool.query(
    `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.code = rp.perm_code
     WHERE rp.role_code = $1 AND rp.project_code = $2`, [roleCode, target])
  return rows.map((r) => r.code)
}

// 当前用户的按钮权限：按登录项目读取配置；未配置时默认拥有全部可配置按钮权限。
export async function buttonPermsOfUser(user, loginProject) {
  const target = loginProject && loginProject !== 'ALL' ? loginProject : 'ALL'
  const { rows } = await pool.query(
    `SELECT perm_code FROM role_button_permissions
     WHERE role_code=$1 AND project_code=$2 ORDER BY perm_code`, [user.role_code, target])
  if (rows.length) return rows.map((r) => r.perm_code)
  const { rows: defaults } = await pool.query(
    'SELECT code FROM permissions WHERE is_menu=false AND no_assign=false ORDER BY code')
  return defaults.map((r) => r.code)
}

// 当前用户的字段权限（同一字段多项目命中时 readonly 优先）。
export async function fieldRulesOfUser(user) {
  const projects = Array.isArray(user.projects) ? user.projects : []
  const { rows } = await pool.query(
    `SELECT module, field_key, mode FROM role_field_permissions
     WHERE role_code=$1 AND (project_code='ALL' OR project_code = ANY($2::text[]))
     ORDER BY module, field_key`, [user.role_code, projects])
  let source = rows
  if (!source.length) {
    const { rows: custom } = await pool.query(
      "SELECT key, module FROM custom_fields WHERE enabled AND module IN ('plan','issue')")
    source = [...ACTION_FIELD_DEFS, ...custom.map((r) => ({ module: r.module, field_key: r.key }))]
      .map((r) => ({ ...r, mode: 'edit' }))
  }
  const map = new Map()
  for (const r of source) {
    const key = `${r.module}:${r.field_key}`
    const prev = map.get(key)
    if (!prev || (prev.mode === 'edit' && r.mode === 'readonly')) map.set(key, r)
  }
  return [...map.values()].map((r) => ({ module: r.module, field_key: r.field_key, mode: r.mode }))
}

// 组装前端档案：{ username, person, role, perms, field_permissions, projects }
export async function profileOf(user, loginProject) {
  const [perms, buttonPermissions, fieldPermissions] = await Promise.all([
    permsOfRole(user.role_code, loginProject),
    buttonPermsOfUser(user, loginProject),
    fieldRulesOfUser(user),
  ])
  return {
    id: user.id,
    username: user.username,
    person: user.person,
    role: user.role_name,
    role_code: user.role_code,
    perms,
    button_permissions: buttonPermissions,
    field_permissions: fieldPermissions,
    projects: user.projects, // ["ALL"] 或项目编码数组
  }
}

// 登录校验：失败统一 40101（不区分账号不存在/密码错误，防枚举）
export async function verifyLogin(username, password) {
  const user = await findUserByUsername(username)
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    throw new HttpError(401, ERR.UNAUTHORIZED, '用户名或密码错误')
  }
  if (user.status !== '启用') {
    throw new HttpError(403, ERR.FORBIDDEN, '账号已停用，请联系管理员')
  }
  return user
}

// 登录可见项目口径：null=全部项目；否则为显式项目编码集合。
// 与数据范围口径一致：['ALL']、显式项目数组、空数组 + PROJECT_ALL 权限位；管理员始终全部。
async function loginProjectCodes(user) {
  if (isSystemAdminRole(user.role_code, user.role_name)) return null
  const own = Array.isArray(user.projects) ? user.projects : []
  if (own.includes('ALL')) return null
  if (own.length) return new Set(own)
  if ((await permsOfRole(user.role_code, 'ALL')).includes('PROJECT_ALL')) return null
  return new Set()
}

// 登录页可见的已生效项目（含所属公司，供公司下拉与项目过滤共用）。
async function visibleLoginProjects(user) {
  const { rows } = await pool.query(
    "SELECT code, name, btrim(company_name) AS company_name FROM projects WHERE status='已生效' AND enabled=true ORDER BY code")
  const codes = await loginProjectCodes(user)
  return codes === null ? rows : rows.filter((p) => codes.has(p.code))
}

export async function listLoginProjects(user) {
  return visibleLoginProjects(user)
}

// 登录公司校验：管理员可不选；其余用户必须选择可见项目所属公司，且项目须属于该公司。
export async function assertLoginCompany(user, company, project) {
  const name = String(company ?? '').trim()
  if (!name) {
    if (isSystemAdminRole(user.role_code, user.role_name)) return
    throw new HttpError(400, ERR.VALIDATION, '请选择登录公司', [{ field: 'company' }])
  }
  const projects = await visibleLoginProjects(user)
  if (!projects.some((p) => p.company_name === name)) {
    throw new HttpError(403, ERR.FORBIDDEN, `所选公司不存在或无权访问：${name}`, [{ field: 'company' }])
  }
  const code = String(project ?? '').trim()
  if (code) {
    const selected = projects.find((p) => p.code === code)
    if (selected && selected.company_name !== name) {
      throw new HttpError(400, ERR.VALIDATION, '所选项目不属于该公司', [{ field: 'company' }])
    }
  }
}

// 登录项目校验：管理员可不选项目；其余用户必须选择有权限的已生效项目。
export async function assertLoginProject(user, project) {
  if (isSystemAdminRole(user.role_code, user.role_name)) return
  const code = String(project ?? '').trim()
  if (!code) throw new HttpError(400, ERR.VALIDATION, '请选择登录项目', [{ field: 'project' }])

  const { rows } = await pool.query(
    "SELECT code FROM projects WHERE code=$1 AND status='已生效' AND enabled=true", [code])
  if (!rows.length) {
    throw new HttpError(400, ERR.VALIDATION, '所选项目不存在或已停用', [{ field: 'project' }])
  }

  const codes = await loginProjectCodes(user)
  if (codes !== null && !codes.has(code)) {
    throw new HttpError(403, ERR.FORBIDDEN, `无权访问项目：${code}`, [{ field: 'project' }])
  }
}
