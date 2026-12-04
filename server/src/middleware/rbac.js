// RBAC：权限位校验（当前 51 项权限位，见 seed.js 与 permissions 表）
import { fail, ERR } from '../utils/resp.js'
import { isSystemAdminRole } from './scope.js'

// 用法: router.post('/', authRequired, loadProfile, hasPerm('ISSUE_CREATE'), handler)
// 传入数组表示满足任一权限即可，如 hasPerm(['SECURITY_TAB_ROLES', 'SECURITY_TAB_USERS'])
export function hasPerm(code) {
  const codes = Array.isArray(code) ? code : [code]
  return (req, res, next) => {
    const perms = req.profile?.perms || []
    if (!codes.some((c) => perms.includes(c))) {
      return fail(res, 403, ERR.FORBIDDEN, `无权限：${codes.join(' 或 ')}`)
    }
    next()
  }
}

function canWriteByPermissionOrTabs(req, res, next, managePerm, tabA, tabB, label) {
  const perms = req.profile?.perms || []
  if (isSystemAdminRole(req.profile?.role_code, req.profile?.role)
    || perms.includes(managePerm)
    || (perms.includes(tabA) && perms.includes(tabB))) {
    return next()
  }
  return fail(res, 403, ERR.FORBIDDEN, `无权限：${managePerm} 或（${label}）`)
}

// 权限配置写操作：PERMISSION_MANAGE 是显式写权限；同时拥有按钮权限与角色权限页签也视为可管理权限数据。
export function canWritePermissionData(req, res, next) {
  return canWriteByPermissionOrTabs(req, res, next,
    'PERMISSION_MANAGE', 'SECURITY_TAB_BUTTON_DATA', 'SECURITY_TAB_MATRIX', '按钮权限页签 + 角色权限页签')
}

// 用户/角色写操作：显式管理权限优先；同时拥有用户管理页签与角色页签也可维护。
export function canWriteUsers(req, res, next) {
  return canWriteByPermissionOrTabs(req, res, next,
    'USER_MANAGE', 'SECURITY_TAB_USERS', 'SECURITY_TAB_ROLES', '用户管理页签 + 角色页签')
}

export function canWriteRoles(req, res, next) {
  return canWriteByPermissionOrTabs(req, res, next,
    'ROLE_MANAGE', 'SECURITY_TAB_USERS', 'SECURITY_TAB_ROLES', '用户管理页签 + 角色页签')
}

// 仅系统管理员角色（R01/管理员）可操作，用于权限位菜单等收敛场景。
export function systemAdminOnly(req, res, next) {
  const p = req.profile
  if (!isSystemAdminRole(p?.role_code, p?.role)) {
    return fail(res, 403, ERR.FORBIDDEN, '仅系统管理员角色可操作')
  }
  next()
}

// 注册审核人：项目经理（R02）或管理员（R01）。
export const isRegistrationReviewer = (profile) =>
  isSystemAdminRole(profile?.role_code, profile?.role)
  || profile?.role_code === 'R02' || profile?.role === '项目经理'

export function registrationReviewerOnly(req, res, next) {
  if (!isRegistrationReviewer(req.profile)) {
    return fail(res, 403, ERR.FORBIDDEN, '仅项目经理或管理员可审核注册申请')
  }
  next()
}

// 字段级只读：前端只用 field_permissions 控制界面，写接口必须同步校验。
// 仅检查请求体中实际出现的字段，兼容单条、批量（rows）与行内编辑（seqs + patch）。
export function denyReadonlyFields(module) {
  return (req, res, next) => {
    const readonly = new Set((req.profile?.field_permissions || [])
      .filter((r) => r.module === module && r.mode === 'readonly')
      .map((r) => r.field_key))
    if (!readonly.size) return next()
    const body = req.body ?? {}
    const payloads = Array.isArray(body.rows) ? body.rows
      : (Array.isArray(body.seqs) && body.patch ? [body.patch] : [body])
    const hit = []
    for (const payload of payloads) {
      if (!payload || typeof payload !== 'object') continue
      for (const key of Object.keys(payload)) {
        if (readonly.has(key)) hit.push(key)
        if (key === 'custom_fields' && payload[key] && typeof payload[key] === 'object') {
          for (const cf of Object.keys(payload[key])) if (readonly.has(cf)) hit.push(cf)
        }
      }
    }
    // 行内分配接口通过 field 指定目标字段。
    if (readonly.has(body.field)) hit.push(body.field)
    if (hit.length) {
      return fail(res, 403, ERR.FORBIDDEN, `字段为只读，不允许修改：${[...new Set(hit)].join('、')}`)
    }
    next()
  }
}
