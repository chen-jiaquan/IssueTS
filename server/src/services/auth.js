// 鉴权服务：用户查询 / 登录校验 / 用户档案（角色+权限位+可见项目）
import bcrypt from 'bcryptjs'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import { ACTION_FIELD_DEFS } from '../constants/actionFields.js'

const BASE_SELECT = `
  SELECT u.id, u.username, u.person, u.personnel_code, u.status, u.projects, u.role_code, u.password_hash,
         u.must_change_password, r.name AS role_name
  FROM users u LEFT JOIN roles r ON r.code = u.role_code`

// 登录账号支持用户编码（username）或人员姓名（person）；编码精确匹配优先。
// 姓名可能重复，返回全部候选由 verifyLogin 用密码消歧。
export async function findUsersByAccount(account) {
  const key = String(account ?? '').trim()
  if (!key) return []
  // 账号大小写容错：精确匹配优先，大小写不一致时仍可匹配；密码始终由 bcrypt 严格校验。
  const { rows } = await pool.query(
    `${BASE_SELECT} WHERE lower(u.username) = lower($1) OR lower(btrim(u.person)) = lower($1)
     ORDER BY (u.username = $1) DESC, (btrim(u.person) = $1) DESC, u.id`, [key])
  return rows
}

export async function findUserByUsername(username) {
  const users = await findUsersByAccount(username)
  return users[0] || null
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

// 当前用户的按钮权限：以 role_permissions 为运行时准绳，role_button_permissions 仅作为界面配置项。
// 非-admin 只返回“已配置且后端认可”的按钮权限，避免界面按钮出现但接口 403。
export async function buttonPermsOfUser(user, loginProject) {
  if (isSystemAdminRole(user?.role_code, user?.role_name)) {
    const { rows: adminDefaults } = await pool.query(
      'SELECT code FROM permissions WHERE is_menu=false AND no_assign=false ORDER BY code')
    return adminDefaults.map((r) => r.code)
  }
  const target = loginProject && loginProject !== 'ALL' ? loginProject : 'ALL'
  const [{ rows: configured }, effectivePerms, { rows: assignable }] = await Promise.all([
    pool.query(
      `SELECT perm_code FROM role_button_permissions
       WHERE role_code=$1 AND project_code=$2 ORDER BY perm_code`, [user.role_code, target]),
    permsOfRole(user.role_code, loginProject),
    pool.query('SELECT code FROM permissions WHERE is_menu=false AND no_assign=false ORDER BY code'),
  ])
  const effective = new Set(effectivePerms)
  const allowed = new Set(assignable.map((r) => r.code))
  const configuredCodes = configured.map((r) => r.perm_code)
    .filter((code) => effective.has(code) && allowed.has(code))
  if (configuredCodes.length) return configuredCodes
  return [...effective].filter((code) => allowed.has(code)).sort()
}

// 当前用户的字段权限：与按钮权限一致按登录项目解析（未选/ALL 走 ALL 模板）。
export async function fieldRulesOfUser(user, loginProject) {
  const target = loginProject && loginProject !== 'ALL' ? loginProject : 'ALL'
  const { rows } = await pool.query(
    `SELECT module, field_key, mode FROM role_field_permissions
     WHERE role_code=$1 AND project_code=$2
     ORDER BY module, field_key`, [user.role_code, target])
  let source = rows
  if (!source.length) {
    const { rows: custom } = await pool.query(
      "SELECT key, module FROM custom_fields WHERE enabled AND module IN ('plan','issue')")
    source = [...ACTION_FIELD_DEFS, ...custom.map((r) => ({ module: r.module, field_key: r.key }))]
      .map((r) => ({ ...r, mode: 'edit' }))
  }
  // 同一字段重复命中时 readonly 优先。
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
    fieldRulesOfUser(user, loginProject),
  ])
  return {
    id: user.id,
    username: user.username,
    person: user.person,
    personnel_code: user.personnel_code,
    role: user.role_name,
    role_code: user.role_code,
    perms,
    button_permissions: buttonPermissions,
    field_permissions: fieldPermissions,
    projects: user.projects, // ["ALL"] 或项目编码数组
    must_change_password: !!user.must_change_password,
  }
}

// 登录校验：账号可是用户编码或人员姓名；姓名重复时用密码消歧，仍唯一才允许登录。
// 失败统一 401（不区分账号不存在/密码错误，防枚举）。
export async function verifyLogin(account, password) {
  const candidates = await findUsersByAccount(account)
  const matched = []
  for (const user of candidates) {
    if (typeof user.password_hash !== 'string') continue
    try {
      if (await bcrypt.compare(password, user.password_hash)) matched.push(user)
    } catch { /* 无效哈希视为密码不匹配 */ }
  }
  if (!matched.length) throw new HttpError(401, ERR.UNAUTHORIZED, '用户名或密码错误')
  if (matched.length > 1) {
    throw new HttpError(400, ERR.VALIDATION, '存在多个同名账号，请使用用户编码登录', [{ field: 'username' }])
  }
  const user = matched[0]
  if (user.status !== '启用') {
    throw new HttpError(403, ERR.FORBIDDEN, '账号已停用，请联系管理员')
  }
  return user
}

// 登录可见项目口径：null=全部项目（仅系统管理员或显式授予 ALL）；否则为用户所属项目集合。
// PROJECT_ALL 仅用于跨项目统计范围，不再作为登录任意项目的兜底授权。
async function loginProjectCodes(user) {
  if (isSystemAdminRole(user.role_code, user.role_name)) return null
  const own = Array.isArray(user.projects) ? user.projects : []
  if (own.includes('ALL')) return null
  return new Set(own)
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

// 登录项目校验：管理员/显式 ALL 用户可不选项目；其余用户必须选择自己所属 projects 中的已生效项目。
// 注意：PROJECT_ALL 只放宽统计范围，不能放宽登录项目归属。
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
