// 人员关联统一服务：业务写入以人员编码为准，姓名列仅用于展示。
// 只有人员档案本身的新增/修改、用户注册/账号判重、登录按姓名查找仍使用姓名规则。
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'

export const text = (v) => (v === null || v === undefined ? '' : String(v).trim())
export const uniqueText = (values) => {
  const list = Array.isArray(values) ? values : (values instanceof Set ? [...values] : [values])
  return [...new Set(list.map(text).filter(Boolean))]
}
const lower = (v) => text(v).toLowerCase()
const namesOf = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，、]/)).map(text).filter(Boolean)
const contextProjects = (context) => uniqueText([...(Array.isArray(context?.projects) ? context.projects : []), context?.project])

// ---------- 按编码读取 / 校验 ----------
export async function findPersonnelByCode(code, client = pool) {
  const key = text(code)
  if (!key) return null
  const { rows } = await client.query(
    `SELECT code, name, enabled, company_name, projects FROM personnel WHERE code=$1`, [key])
  return rows[0] || null
}

export async function assertPersonnelCode(code, options = {}, client = pool) {
  const key = text(code)
  if (!key) return null
  const person = await findPersonnelByCode(key, client)
  if (!person) {
    throw new HttpError(400, ERR.VALIDATION, `人员编码「${key}」不存在`, [{ field: options.field || 'personnel_code' }])
  }
  if (person.enabled === false && options.allowDisabled !== true) {
    throw new HttpError(400, ERR.VALIDATION, `${options.label || '人员'}档案已禁用，不能选择`,
      [{ field: options.field || 'personnel_code' }])
  }
  return person
}

export const assertPersonnelCodes = (codes, options = {}, client = pool) =>
  Promise.all(uniqueText(codes).map((code) => assertPersonnelCode(code, options, client)))

export async function personNameByCode(code, client = pool) {
  const person = await findPersonnelByCode(code, client)
  return person ? text(person.name) : ''
}

export async function namesByCodes(codes, client = pool) {
  const keys = uniqueText(codes)
  const map = new Map()
  if (!keys.length) return map
  const { rows } = await client.query(
    'SELECT code, name FROM personnel WHERE code = ANY($1::text[])', [keys])
  for (const row of rows) map.set(row.code, text(row.name))
  return map
}

// ---------- 历史姓名 → 编码（仅兼容旧数据/导入，不用于人员档案判重） ----------
export async function resolvePersonByName(name, context = {}, client = pool) {
  const key = text(name)
  if (!key) return { code: '', name: '', person: null }
  const projects = contextProjects(context)
  let company = text(context.company_name)
  if (!company && projects.length) {
    const { rows } = await client.query(
      'SELECT btrim(company_name) AS company_name FROM projects WHERE code=$1', [projects[0]])
    company = text(rows[0]?.company_name)
  }
  const byNameSql = `SELECT code, name, enabled, btrim(company_name) AS company_name
       FROM personnel
      WHERE lower(trim(name)) = lower($2)
        AND ($1::text = '' OR btrim(company_name) = $1)
      ORDER BY
        CASE WHEN cardinality($3::text[]) > 0 AND projects ?| $3::text[] THEN 0 ELSE 1 END,
        CASE WHEN enabled THEN 0 ELSE 1 END,
        code
      LIMIT 1`
  let { rows } = await client.query(byNameSql, [company, key, projects])
  // 公司不匹配时再按姓名全库兜底（仅历史数据/导入），由项目归属决定优先级。
  if (!rows.length && company) ({ rows } = await client.query(byNameSql, ['', key, projects]))
  const person = rows[0]
  return person
    ? { code: text(person.code), name: text(person.name) || key, person }
    : { code: '', name: key, person: null }
}

export const personCodeForName = async (name, context = {}, client = pool) =>
  (await resolvePersonByName(name, context, client)).code

// 单个人员引用：编码优先（编码存在时姓名按档案纠正）；无编码时按项目/公司+姓名兜底。
export async function resolvePersonRef(input, context = {}, options = {}, client = pool) {
  const name = text(typeof input === 'string' ? input : input?.name)
  const code = text(typeof input === 'string' ? '' : input?.code)
  if (!code && !name) return { code: '', name: '' }
  if (code) {
    const person = await assertPersonnelCode(code, options, client)
    return { code, name: text(person?.name) || name, person: person || null }
  }
  const byName = await resolvePersonByName(name, context, client)
  if (byName.code && byName.person?.enabled === false && options.allowDisabled !== true) {
    throw new HttpError(400, ERR.VALIDATION, `${options.label || '人员'}档案已禁用，不能选择`,
      [{ field: options.field }])
  }
  if (byName.code) return byName
  if (options.strict) {
    throw new HttpError(400, ERR.VALIDATION, `人员「${name}」在人员档案中不存在，请使用人员编码`,
      [{ field: options.field || 'personnel_code' }])
  }
  // 档案里查不到时保留原姓名（旧自由文本），不虚构编码。
  return { code: '', name }
}

// 多人员引用：codes 与 names 可同时传入，编码优先；按编码去重，姓名只作展示。
export async function resolvePersonRefs(codes, names, context = {}, options = {}, client = pool) {
  const refs = []
  const seenCodes = new Set()
  const seenNames = new Set()
  const push = (ref) => {
    if (!ref || (!ref.code && !ref.name)) return
    const key = lower(ref.code || ref.name)
    if (ref.code ? seenCodes.has(key) : seenNames.has(key)) return
    if (ref.code) seenCodes.add(key)
    else seenNames.add(key)
    refs.push({ code: ref.code || '', name: ref.name || '' })
  }
  for (const code of uniqueText(codes)) {
    const person = await assertPersonnelCode(code, options, client)
    push({ code, name: text(person?.name), person })
  }
  for (const name of uniqueText(names)) {
    if (refs.some((r) => r.code && lower(r.name) === lower(name))) continue
    const ref = await resolvePersonRef({ name }, context, { ...options, strict: false }, client)
    push(ref)
  }
  return { codes: refs.map((r) => r.code), names: refs.map((r) => r.name), refs }
}

// 纯合并（不查库）：已带编码的展示姓名与编码一一对应，避免同一人多角色按姓名合并出错。
export function mergePersonRefs(names, codes) {
  const codeList = uniqueText(codes)
  const nameList = uniqueText(names)
  const refs = []
  const seen = new Set()
  codeList.forEach((code, i) => {
    if (seen.has(code)) return
    seen.add(code)
    refs.push({ code, name: nameList[i] || '' })
  })
  nameList.forEach((name, i) => {
    if (codeList[i] && seen.has(codeList[i])) return
    const key = lower(name)
    if (seen.has(key)) return
    seen.add(key)
    refs.push({ code: '', name })
  })
  return { codes: refs.map((r) => r.code), names: refs.map((r) => r.name) }
}

// SQL 片段：编码列或姓名列任一命中（历史行只有姓名时仍可匹配）。params 由调用方传入。
export function personMatchSql(codeField, nameField, code, name, params) {
  const refs = uniqueText([code, name])
  if (!refs.length) return null
  params.push(refs)
  const idx = params.length
  return `(${codeField} = ANY($${idx}::text[]) OR ${nameField} = ANY($${idx}::text[]))`
}

// 数组编码列（text[]）或姓名列的任一命中。
export function personAnyMatchSql(codeArrayField, nameField, code, name, params) {
  const refs = uniqueText([code, name])
  if (!refs.length) return null
  params.push(refs)
  const idx = params.length
  return `($${idx}::text = ANY(COALESCE(${codeArrayField}, '{}'::text[])) OR ${nameField} = ANY($${idx}::text[]))`
}

export { namesOf }
