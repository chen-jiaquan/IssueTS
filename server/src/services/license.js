// 许可管理：仅公司许可配置存加密文件 server/license；版本与注册说明仍存数据库。
import { pool } from '../db/pool.js'
import { ERR, HttpError } from '../utils/resp.js'
import { getRegistrationTexts, setRegistrationTexts } from './settings.js'
import { toDateStr } from '../utils/date.js'
import { readLicenseFile, updateLicenseFile } from './licenseFile.js'

export { getRegistrationTexts }
export const saveRegistrationTexts = setRegistrationTexts

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const pad = (value) => String(value).padStart(2, '0')
const todayString = () => toDateStr(new Date(), '')
const stamp = () => new Date().toISOString()

export async function getLicenseAutoEnable() {
  const { auto_enable: autoEnable } = await readLicenseFile()
  return autoEnable !== false
}

export async function setLicenseAutoEnable(value) {
  const enabled = value !== false
  const data = await updateLicenseFile((current) => ({
    ...current,
    auto_enable: enabled,
    updated_at: stamp(),
  }))
  return data.auto_enable !== false
}
function parseDate(value) {
  if (value instanceof Date) return toDateStr(value, null)
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!DATE_PATTERN.test(raw)) return null
  const [year, month, day] = raw.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return raw
}
function addOneYear(value) {
  const [year, month, day] = value.split('-').map(Number)
  const next = new Date(Date.UTC(year + 1, month - 1, day))
  if (next.getUTCMonth() !== month - 1) next.setUTCDate(0)
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
}
function normalizeEditionRow(row) {
  return { ...row, price: Number(row.price || 0) }
}
function normalizeCompanyRow(row) {
  return {
    ...row,
    license_count: Number(row.license_count || 0),
    project_count: Number(row.project_count || 0),
    effective_date: row.effective_date ? parseDate(row.effective_date) : null,
    expiry_date: row.expiry_date ? parseDate(row.expiry_date) : null,
    enabled: row.enabled !== false,
  }
}
const sameName = (a, b) => String(a ?? '').trim() === String(b ?? '').trim()

export async function listEditions() {
  const { rows } = await pool.query(`
    SELECT code, name, description, default_license_count, max_projects, max_online_users,
           price, enabled, sort, preset
    FROM license_editions ORDER BY sort, code`)
  return rows.map(normalizeEditionRow)
}

export async function saveEdition(payload = {}) {
  const code = String(payload.code || '').trim().toUpperCase()
  const name = String(payload.name || '').trim()
  if (!code || !name) throw new HttpError(400, ERR.VALIDATION, '版本编码和名称必填')
  const description = String(payload.description || '').trim()
  const defaultLicenseCount = Number(payload.default_license_count ?? 0)
  if (!Number.isInteger(defaultLicenseCount) || defaultLicenseCount < 0) {
    throw new HttpError(400, ERR.VALIDATION, '默认许可数须为非负整数')
  }
  const price = Number(payload.price ?? 0)
  if (!Number.isFinite(price) || price < 0) {
    throw new HttpError(400, ERR.VALIDATION, '收费金额须为非负数字')
  }
  const maxProjects = Number(payload.max_projects ?? 0)
  const maxOnlineUsers = Number(payload.max_online_users ?? 0)
  if (!Number.isInteger(maxProjects) || maxProjects < 0) {
    throw new HttpError(400, ERR.VALIDATION, '项目上限须为非负整数')
  }
  if (!Number.isInteger(maxOnlineUsers) || maxOnlineUsers < 0) {
    throw new HttpError(400, ERR.VALIDATION, '在线用户上限须为非负整数')
  }
  const sort = Number(payload.sort ?? 0)
  if (!Number.isInteger(sort)) throw new HttpError(400, ERR.VALIDATION, '排序须为整数')
  const { rows } = await pool.query(
    `INSERT INTO license_editions(code, name, description, default_license_count, max_projects,
       max_online_users, price, enabled, sort)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
       default_license_count=EXCLUDED.default_license_count, max_projects=EXCLUDED.max_projects,
       max_online_users=EXCLUDED.max_online_users, price=EXCLUDED.price,
       enabled=EXCLUDED.enabled, sort=EXCLUDED.sort, updated_at=now()
     RETURNING code, name, description, default_license_count, max_projects, max_online_users,
       price, enabled, sort, preset`,
    [code, name, description, defaultLicenseCount, maxProjects, maxOnlineUsers,
      Math.round(price * 100) / 100, payload.enabled !== false, sort],
  )
  return normalizeEditionRow(rows[0])
}

export async function deleteEdition(code) {
  const { rowCount } = await pool.query(
    'DELETE FROM license_editions WHERE code=$1 AND preset=false', [code],
  )
  if (!rowCount) throw new HttpError(400, ERR.VALIDATION, '系统预置版本不可删除，或版本不存在')
  return { code }
}

export async function listCompanies() {
  const [{ companies }, editions] = await Promise.all([readLicenseFile(), listEditions()])
  const editionMap = new Map(editions.map((row) => [row.code, row]))
  return companies.map((row) => normalizeCompanyRow({
    ...row,
    edition_name: editionMap.get(row.edition_code)?.name ?? null,
    edition_description: editionMap.get(row.edition_code)?.description ?? '',
  })).sort((a, b) => Number(b.enabled) - Number(a.enabled)
    || String(a.company_name).localeCompare(String(b.company_name)))
}

export async function saveCompany(payload = {}) {
  const companyName = String(payload.company_name || '').trim()
  if (!companyName) throw new HttpError(400, ERR.VALIDATION, '公司名称必填')
  const has = (key) => Object.prototype.hasOwnProperty.call(payload, key)
  const editionCode = has('edition_code') && payload.edition_code
    ? String(payload.edition_code).trim() : null
  if (editionCode) {
    const editions = await listEditions()
    if (!editions.some((row) => row.code === editionCode)) {
      throw new HttpError(400, ERR.VALIDATION, '收费版本不存在')
    }
  }
  let effectiveDate = parseDate(payload.effective_date)
  let expiryDate = parseDate(payload.expiry_date)

  let saved
  await updateLicenseFile((current) => {
    const byId = payload.id
      ? current.companies.find((row) => String(row.id) === String(payload.id))
      : null
    if (payload.id && !byId) throw new HttpError(404, ERR.NOT_FOUND, '公司许可记录不存在')
    const byName = current.companies.find((row) => sameName(row.company_name, companyName))
    if (byName && byId && String(byName.id) !== String(byId.id)) {
      throw new HttpError(409, ERR.CONFLICT, '公司名称已存在')
    }
    const existing = byId || byName
    const isNew = !existing
    const licenseCount = has('license_count') && payload.license_count !== null
      ? Number(payload.license_count) : Number(existing?.license_count ?? 0)
    if (!Number.isInteger(licenseCount) || licenseCount < 0) {
      throw new HttpError(400, ERR.VALIDATION, '许可数须为非负整数')
    }
    const projectCount = has('project_count') && payload.project_count !== null
      ? Number(payload.project_count) : Number(existing?.project_count ?? 0)
    if (!Number.isInteger(projectCount) || projectCount < 0) {
      throw new HttpError(400, ERR.VALIDATION, '关联项目数须为非负整数')
    }
    // 新增公司按“自动启动许可”开关决定初始状态；编辑已有记录仍按提交值或原值处理。
    const enabled = isNew
      ? current.auto_enable !== false
      : (has('enabled') && payload.enabled !== null
        ? payload.enabled !== false : existing?.enabled !== false)
    const note = has('note') && payload.note !== null
      ? String(payload.note).trim() : String(existing?.note || '')
    if (!effectiveDate && existing) effectiveDate = parseDate(existing.effective_date)
    if (!effectiveDate) effectiveDate = todayString()
    if (!expiryDate) expiryDate = addOneYear(effectiveDate)
    if (expiryDate < effectiveDate) {
      throw new HttpError(400, ERR.VALIDATION, '到期日不能早于生效时间')
    }
    const nextId = existing?.id
      || Math.max(0, ...current.companies.map((row) => Number(row.id) || 0)) + 1
    saved = {
      ...existing,
      id: nextId,
      company_name: companyName,
      edition_code: has('edition_code') ? editionCode : (existing?.edition_code ?? null),
      license_count: licenseCount,
      project_count: projectCount,
      effective_date: effectiveDate,
      expiry_date: expiryDate,
      enabled,
      note,
      created_at: existing?.created_at || stamp(),
      updated_at: stamp(),
    }
    const companies = existing
      ? current.companies.map((row) => (String(row.id) === String(existing.id) ? saved : row))
      : [...current.companies, saved]
    return { ...current, companies, updated_at: stamp() }
  })
  return normalizeCompanyRow(saved)
}

export async function deleteCompany(id) {
  const normalizedId = String(id || '')
  const exists = (await readLicenseFile()).companies.some((row) => String(row.id) === normalizedId)
  if (!exists) throw new HttpError(404, ERR.NOT_FOUND, '公司许可记录不存在')
  await updateLicenseFile((current) => ({
    ...current,
    companies: current.companies.filter((row) => String(row.id) !== normalizedId),
    updated_at: stamp(),
  }))
  return { id: Number(id) }
}

export async function syncCompaniesFromProjects() {
  const { rows } = await pool.query(`
    SELECT btrim(company_name) AS company_name, count(*)::int AS project_count
    FROM projects
    WHERE company_name IS NOT NULL AND btrim(company_name) <> ''
    GROUP BY btrim(company_name)`)
  const counts = new Map(rows.map((row) => [String(row.company_name).trim(), Number(row.project_count || 0)]))
  let created = 0
  await updateLicenseFile((current) => {
    const autoEnable = current.auto_enable !== false
    const companies = current.companies.map((row) => ({
      ...row,
      project_count: counts.get(String(row.company_name).trim()) || 0,
      updated_at: stamp(),
    }))
    for (const [name, count] of counts) {
      if (companies.some((row) => sameName(row.company_name, name))) continue
      created += 1
      const now = stamp()
      companies.push({
        id: Math.max(0, ...companies.map((row) => Number(row.id) || 0)) + 1,
        company_name: name,
        edition_code: null,
        license_count: 0,
        project_count: count,
        effective_date: todayString(),
        expiry_date: addOneYear(todayString()),
        enabled: autoEnable,
        note: autoEnable ? '从项目档案同步生成，自动启用许可' : '从项目档案同步生成，需管理员确认后启用',
        created_at: now,
        updated_at: now,
      })
    }
    return { ...current, companies, updated_at: stamp() }
  })
  return { created }
}

// 登录页项目申请可匿名读取的启用版本（版本名称/许可数/费用）。
export async function listPublicEditions() {
  const { rows } = await pool.query(`
    SELECT code, name, default_license_count, price
    FROM license_editions WHERE enabled = true ORDER BY sort, code`)
  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    default_license_count: Number(row.default_license_count),
    price: Number(row.price),
  }))
}

// 项目申请提交时按公司自动建立停用许可记录，默认免费版；已有记录不覆盖管理员配置。
export async function upsertCompanyLicense(companyName) {
  const name = String(companyName || '').trim()
  if (!name) return null
  const { rows: editions } = await pool.query(
    "SELECT code, max_online_users, default_license_count FROM license_editions WHERE code='FREE' AND enabled=true")
  const free = editions[0]
  let saved
  await updateLicenseFile((current) => {
    const autoEnable = current.auto_enable !== false
    const existing = current.companies.find((row) => sameName(row.company_name, name))
    if (existing) {
      saved = existing
      return {
        ...current,
        companies: current.companies.map((row) =>
          String(row.id) === String(existing.id) ? { ...row, updated_at: stamp() } : row),
        updated_at: stamp(),
      }
    }
    const now = stamp()
    saved = {
      id: Math.max(0, ...current.companies.map((row) => Number(row.id) || 0)) + 1,
      company_name: name,
      edition_code: free?.code || null,
      license_count: Number(free?.max_online_users ?? free?.default_license_count ?? 0),
      project_count: 0,
      effective_date: todayString(),
      expiry_date: addOneYear(todayString()),
      enabled: autoEnable,
      note: autoEnable ? '项目申请自动建立，自动启用许可' : '项目申请自动建立，需管理员确认后启用',
      created_at: now,
      updated_at: now,
    }
    return { ...current, companies: [...current.companies, saved], updated_at: stamp() }
  })
  return normalizeCompanyRow(saved)
}

// 从加密许可文件读取拦截上限；无公司主体时不拦截，已指定公司但无许可记录时按无许可拒绝。
async function companyLimit(companyName, column) {
  const name = String(companyName || '').trim()
  if (!name || !['project_count', 'license_count'].includes(column)) return 0
  const { companies } = await readLicenseFile()
  const row = companies.find((item) => sameName(item.company_name, name))
  if (!row) {
    throw new HttpError(409, ERR.CONFLICT,
      `公司「${name}」未配置许可，请先在许可管理中维护公司许可`, [{ field: 'company_name' }])
  }
  const today = todayString()
  const effectiveDate = parseDate(row.effective_date)
  const expiryDate = parseDate(row.expiry_date)
  if (row.enabled === false || (effectiveDate && effectiveDate > today) || (expiryDate && expiryDate < today)) {
    throw new HttpError(409, ERR.CONFLICT,
      `公司「${name}」的许可未启用、未生效或已到期，请先维护公司许可`, [{ field: 'company_name' }])
  }
  return Number(row[column] || 0)
}

export async function getProjectCompanyName(code) {
  if (!code) return null
  const { rows } = await pool.query(
    'SELECT btrim(company_name) AS company_name FROM projects WHERE code=$1', [code])
  return rows[0]?.company_name || null
}

// 登录时按加密许可文件的 license_count 校验同时在线许可用户数（0 表示不限）。
export async function assertOnlineUserLimit(companyName) {
  const max = await companyLimit(companyName, 'license_count')
  if (!max) return
  const { rows } = await pool.query(
    `SELECT count(DISTINCT s.user_id)::int AS n
     FROM user_sessions s JOIN projects p ON p.code=s.login_project
     WHERE s.ended_at IS NULL AND s.expires_at > now() AND btrim(p.company_name)=btrim($1)`,
    [companyName],
  )
  if (rows[0].n >= max) {
    throw new HttpError(409, ERR.CONFLICT,
      `同一公司最多允许 ${max} 个同时在线许可用户，请调整公司许可或等待其他用户下线`, [{ field: 'project' }])
  }
}
