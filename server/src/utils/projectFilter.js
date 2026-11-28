// 项目过滤条件：兼容逗号串、数组与空值；空值表示不过滤。
export const parseProjectFilter = (value) => {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',')
  return [...new Set(list.map((v) => String(v).trim()).filter(Boolean))]
}
