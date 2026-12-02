// 项目过滤条件：兼容逗号串、数组与空值；空值表示不过滤。
export const parseProjectFilter = (value) => {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',')
  return [...new Set(list.map((v) => String(v).trim()).filter(Boolean))]
}

// 可见项目 SQL 片段：null/ALL 不过滤，空数组不匹配任何项目，其余按 ANY 匹配。
// 返回不含 AND 的 clause，调用方按需拼接；paramIndex 为下一个占位符序号。
export function scopeWhere(scope, column = 'project', paramIndex = 1) {
  if (scope === null || scope === undefined || (Array.isArray(scope) && scope.includes('ALL'))) {
    return { clause: '', params: [] }
  }
  if (Array.isArray(scope) && scope.length === 0) return { clause: 'FALSE', params: [] }
  return { clause: `${column} = ANY($${paramIndex}::text[])`, params: [scope] }
}
