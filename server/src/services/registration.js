// 用户注册：公开填写名称/岗位/所属公司/所属组/所属项目，人员编码由系统生成，先写入人员档案（申请中）。
// 项目经理或管理员审核通过后，才生成/同步用户账号并置为已生效。
import bcrypt from 'bcryptjs'
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { isSystemAdminRole } from '../middleware/scope.js'
import {
  createPersonnel, activatePersonnel, PERSONNEL_COLS, assertRegistrationPassword,
  generatePersonnelCode, findPersonnelByCompanyName,
} from './archives.js'

export async function registrationOptions() {
  const [roles, projects] = await Promise.all([
    pool.query('SELECT code, name FROM roles ORDER BY code'),
    pool.query("SELECT code, name, company_name FROM projects WHERE status = '已生效' AND enabled = true ORDER BY code"),
  ])
  return {
    roles: roles.rows.filter((r) => !isSystemAdminRole(r.code, r.name)),
    projects: projects.rows,
  }
}

// 项目注册提交前供前端判断"公司+姓名"是否已存在，用于询问是否使用已有人员做项目经理。
export async function checkPersonnelDuplicate(companyName, name) {
  const person = await findPersonnelByCompanyName(companyName, name)
  return {
    exists: !!person,
    code: person?.code || null,
    name: person?.name || null,
    company_name: person?.company_name || null,
  }
}

export async function registerUser(b) {
  const { rows: roleRows } = await pool.query(
    'SELECT code, name FROM roles WHERE code = $1 OR name = $1 ORDER BY (code = $1) DESC, code LIMIT 1',
    [b.role],
  )
  const role = roleRows[0]
  if (!role) throw new HttpError(400, ERR.VALIDATION, '岗位不存在', [{ field: 'role' }])
  if (isSystemAdminRole(role.code, role.name)) {
    throw new HttpError(403, ERR.FORBIDDEN, '管理员角色不允许注册', [{ field: 'role' }])
  }

  const projects = [...new Set(b.projects.map((p) => String(p).trim()).filter(Boolean))]
  if (projects.length !== 1) throw new HttpError(400, ERR.VALIDATION, '所属项目只能选择一个', [{ field: 'projects' }])
  const companyName = String(b.company_name || '').trim()
  const name = String(b.name || '').trim()
  const password = assertRegistrationPassword(b.password)
  const existing = await findPersonnelByCompanyName(companyName, name)
  if (existing) {
    throw new HttpError(409, ERR.CONFLICT,
      `姓名「${name}」在人员档案中已存在，不允许重复注册，请修改姓名后继续`, [{ field: 'name' }])
  }

  let code = null
  let username = null
  for (let i = 0; i < 20; i += 1) {
    const candidate = await generatePersonnelCode(projects, b)
    const candidateUsername = candidate.toLowerCase()
    const { rowCount } = await pool.query('SELECT 1 FROM users WHERE username=$1', [candidateUsername])
    if (!rowCount) {
      code = candidate
      username = candidateUsername
      break
    }
  }
  if (!code) throw new HttpError(409, ERR.CONFLICT, '登录账号生成失败，请重试')

  const person = await createPersonnel({
    code,
    name: b.name,
    role: role.code,
    group: b.group || null,
    company_name: b.company_name,
    phone: b.phone,
    email: b.email,
    projects,
    enabled: false,
    preset: false,
    status: '申请中',
    applied_at: new Date(),
  }, null, { skipUserSync: true, passwordHash: bcrypt.hashSync(password, 10) })

  return {
    code: person.code,
    username,
    name: person.name,
    role: role.name,
    group: person.group,
    company_name: person.company_name,
    phone: person.phone,
    email: person.email,
    projects: person.projects,
    status: person.status,
    applied_at: person.applied_at,
  }
}

// 仅项目经理/管理员可调用（路由层校验）：通过→生成用户并生效，拒绝→保持禁用。
export async function reviewRegistration(code, b, actor) {
  const found = (await pool.query('SELECT status FROM personnel WHERE code=$1', [code])).rows[0]
  if (!found) throw new HttpError(404, ERR.NOT_FOUND, '注册申请不存在')
  if (found.status !== '申请中') {
    throw new HttpError(409, ERR.CONFLICT, '该注册申请已处理，不能重复审核', [{ field: 'code' }])
  }
  const approve = b.approve === true || b.approve === 'true'
  if (approve) {
    // 审核间隔可能有同名账号产生，此时不能覆盖已有账号。
    const linked = await pool.query('SELECT id FROM users WHERE personnel_code=$1', [code])
    if (!linked.rowCount) {
      const taken = await pool.query('SELECT 1 FROM users WHERE username=$1', [code.toLowerCase()])
      if (taken.rowCount) {
        throw new HttpError(409, ERR.CONFLICT, '登录账号已存在，无法审核通过', [{ field: 'code' }])
      }
    }
    await activatePersonnel(code)
  }
  const { rows } = await pool.query(
    `UPDATE personnel SET status=$2, enabled=$3, reviewed_by=$4, reviewed_at=now(), review_note=$5
     WHERE code=$1 RETURNING ${PERSONNEL_COLS}`,
    [code, approve ? '已生效' : '已拒绝', approve, actor?.username || actor?.person || '', b.note || null],
  )
  return rows[0]
}
