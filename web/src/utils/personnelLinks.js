// 人员编码关联工具：表单/提交以 personnel.code 为准，姓名列仅用于展示与旧数据兼容。
const trim = (v) => String(v ?? '').trim()
const lower = (v) => trim(v).toLowerCase()
const splitValues = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，、]/))
  .map((s) => trim(s))
  .filter(Boolean)
const firstProject = (v) => (Array.isArray(v) ? v[0] : v)

export function mergePersonnel(...lists) {
  const map = new Map()
  for (const list of lists) {
    for (const p of list || []) {
      const code = trim(p?.code)
      if (!code) continue
      const key = lower(code)
      const prev = map.get(key) || {}
      map.set(key, {
        ...prev,
        ...p,
        code: prev.code || code,
        name: trim(p.name) || trim(prev.name),
        company_name: trim(p.company_name) || trim(prev.company_name),
      })
    }
  }
  return [...map.values()]
}

export function mergeProjects(...lists) {
  const map = new Map()
  for (const list of lists) {
    for (const p of list || []) {
      const code = trim(p?.code)
      if (!code) continue
      const key = lower(code)
      const prev = map.get(key) || {}
      map.set(key, {
        ...prev,
        ...p,
        code: prev.code || code,
        company_name: trim(p.company_name) || trim(prev.company_name),
      })
    }
  }
  return [...map.values()]
}

export function projectCompanyOf(projects, project) {
  const code = firstProject(project)
  if (!code) return ''
  return trim((projects || []).find((p) => String(p.code ?? '') === String(code))?.company_name)
}

export function allPersonnelOptions(personnel = []) {
  const map = new Map()
  for (const p of personnel || []) {
    const code = trim(p?.code)
    const name = trim(p?.name)
    if (!code || !name || map.has(lower(code))) continue
    map.set(lower(code), { value: code, label: name })
  }
  return [...map.values()]
}

// 沿用原有「项目成员/ALL」口径；档案明细带公司时，同公司人员也纳入候选。
export function personnelOptionsFor(project, personnel = [], projects = []) {
  const code = firstProject(project)
  const company = projectCompanyOf(projects, code)
  const allowed = (personnel || []).filter((p) => {
    if (!code) return true
    const codes = Array.isArray(p?.projects) ? p.projects : []
    return codes.includes('ALL') || codes.includes(code) || (!!company && trim(p.company_name) === company)
  })
  return allPersonnelOptions(allowed)
}

// 旧数据只有姓名时按姓名解析编码：项目公司优先，其次项目成员，重名无法判定时返回空。
export function personnelCodeOf(name, project, personnel = [], projects = []) {
  const target = trim(name)
  if (!target) return ''
  const company = projectCompanyOf(projects, project)
  const projectCodes = (Array.isArray(project) ? project : [project]).filter(Boolean).map(String)
  const candidates = (personnel || []).filter((p) => trim(p?.name) === target && trim(p?.code))
  if (!candidates.length) return ''
  const score = (p) => {
    const own = Array.isArray(p.projects) ? p.projects : []
    let s = 0
    if (company && trim(p.company_name) === company) s += 2
    if (projectCodes.some((c) => own.includes(c))) s += 1
    if (own.includes('ALL')) s += 1
    return s
  }
  const sorted = [...candidates].sort((a, b) => score(b) - score(a) || lower(a.code).localeCompare(lower(b.code)))
  const best = sorted[0]
  const second = sorted[1]
  if (second && score(best) === score(second)) return ''
  return trim(best.code)
}

export const personnelCodes = (value) => [...new Set(splitValues(value))]

export function personnelCodesOf(value, project, personnel = [], projects = []) {
  return [...new Set(splitValues(value)
    .map((name) => personnelCodeOf(name, project, personnel, projects))
    .filter(Boolean))]
}

export function personnelNameOf(code, personnel = [], fallback = '') {
  const key = lower(code)
  const found = key && (personnel || []).find((p) => lower(p?.code) === key)
  return trim(found?.name) || trim(fallback) || (key ? trim(code) : '')
}

export function personnelNamesOf(codes, personnel = [], fallback = []) {
  const names = personnelCodes(codes)
    .map((code) => personnelNameOf(code, personnel, ''))
    .filter(Boolean)
  return names.length ? names : [...new Set(splitValues(fallback))]
}

// 让历史值（姓名或编码）在当前项目下拉中仍可选，并显示为姓名。
export function personnelOptionsWith(value, project, personnel = [], projects = [], fallback = []) {
  const map = new Map()
  for (const o of personnelOptionsFor(project, personnel, projects)) map.set(lower(o.value), o)
  const extraCodes = [
    ...personnelCodes(value),
    ...personnelCodesOf(fallback, project, personnel, projects),
  ]
  for (const code of extraCodes) {
    if (map.has(lower(code))) continue
    map.set(lower(code), { value: code, label: personnelNameOf(code, personnel, '') || code })
  }
  return [...map.values()]
}
