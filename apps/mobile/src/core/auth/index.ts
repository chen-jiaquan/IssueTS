// 错误码与权限：来源 docs/API契约.md、server/src/middleware/auth.js。
// 409 SESSION_CONFLICT 必须提供“强制下线并登录”；首次登录未改密为 40301。

export const ERROR_CODES = {
  SESSION_CONFLICT: 'SESSION_CONFLICT',
  MUST_CHANGE_PASSWORD: 40301,
  UNAUTHORIZED: 'UNAUTHORIZED',
} as const

export const PERMISSIONS = {
  ISSUE_CREATE: 'ISSUE_CREATE',
  ISSUE_EDIT: 'ISSUE_EDIT',
  ISSUE_IMPORT: 'ISSUE_IMPORT',
  PLAN_SAVE: 'PLAN_SAVE',
  DATA_EXPORT: 'DATA_EXPORT',
  DASH_VIEW: 'DASH_VIEW',
} as const

export function hasPermission(user: { perms?: string[] } | null, code: string): boolean {
  return !!user?.perms?.includes(code)
}

export function isSessionConflict(code: unknown): boolean {
  return code === ERROR_CODES.SESSION_CONFLICT
}
