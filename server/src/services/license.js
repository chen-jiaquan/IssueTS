// 许可管理：注册说明、收费版本、公司许可数。
import { pool } from '../db/pool.js'
import { ERR, HttpError } from '../utils/resp.js'
import { getRegistrationTexts, setRegistrationTexts } from './settings.js'
import { toDateStr } from '../utils/date.js'

export { getRegistrationTexts }
export const saveRegistrationTexts = setRegistrationTexts

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const pad = (value) => String(value).padStart(2, '0')
const todayString = () => toDateStr(new Date(), '')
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
function normalizeCompanyRow(row) {
  return {
    ...row,
    license_count: Number(row.license_count),
    effective_date: row.effective_date ? parseDate(row.effective_date) : null,
    expiry_date: row.expiry_date ? parseDate(row.expiry_date) : null,
  }
}

export async function listEditions() {
  const { rows } = await pool.query(`
    SELECT code, name, description, default_license_count, max_projects, max_online_users,
           price, enabled, sort, preset
    FROM license_editions ORDER BY sort, code`)
  return rows.map((row) => ({ ...row, price: Number(row.price) }))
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
  const roundedPrice = Math.round(price * 100) / 100
  const enabled = payload.enabled !== false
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
    [code, name, description, defaultLicenseCount, maxProjects, maxOnlineUsers, roundedPrice, enabled, sort],
  )
  return { ...rows[0], price: Number(rows[0].price) }
}

export async function deleteEdition(code) {
  const { rowCount } = await pool.query(
    'DELETE FROM license_editions WHERE code=$1 AND preset=false', [code],
  )
  if (!rowCount) throw new HttpError(400, ERR.VALIDATION, '系统预置版本不可删除，或版本不存在')
  return { code }
}

export async function listCompanies() {
  const { rows } = await pool.query(`
    SELECT c.id, c.company_name, c.edition_code, c.license_count,
           c.effective_date, c.expiry_date, c.enabled, c.note,
           e.name AS edition_name, e.description AS edition_description,
           (SELECT count(*)::int FROM projects p WHERE p.company_name = c.company_name) AS project_count,
           c.created_at, c.updated_at
    FROM license_companies c
    LEFT JOIN license_editions e ON e.code = c.edition_code
    ORDER BY c.enabled DESC, c.company_name`)
  return rows.map(normalizeCompanyRow)
}

export async function saveCompany(payload = {}) {
  const companyName = String(payload.company_name || '').trim()
  if (!companyName) throw new HttpError(400, ERR.VALIDATION, '公司名称必填')
  const editionCode = payload.edition_code ? String(payload.edition_code).trim() : null
  const licenseCount = Number(payload.license_count ?? 0)
  if (!Number.isInteger(licenseCount) || licenseCount < 0) {
    throw new HttpError(400, ERR.VALIDATION, '许可数须为非负整数')
  }
  if (editionCode) {
    const { rows } = await pool.query('SELECT code FROM license_editions WHERE code=$1', [editionCode])
    if (!rows.length) throw new HttpError(400, ERR.VALIDATION, '收费版本不存在')
  }
  let effectiveDate = parseDate(payload.effective_date)
  if (!effectiveDate && payload.id) {
    const { rows } = await pool.query(
      'SELECT effective_date FROM license_companies WHERE id=$1', [payload.id],
    )
    effectiveDate = rows[0]?.effective_date ? parseDate(rows[0].effective_date) : null
  }
  if (!effectiveDate) effectiveDate = todayString()
  let expiryDate = parseDate(payload.expiry_date)
  if (!expiryDate) expiryDate = addOneYear(effectiveDate)
  if (expiryDate < effectiveDate) {
    throw new HttpError(400, ERR.VALIDATION, '到期日不能早于生效时间')
  }

  const enabled = payload.enabled !== false
  const note = String(payload.note || '').trim()
  const columns = 'company_name, edition_code, license_count, effective_date, expiry_date, enabled, note'
  const values = [companyName, editionCode, licenseCount, effectiveDate, expiryDate, enabled, note]
  if (payload.id) {
    const duplicate = await pool.query(
      'SELECT id FROM license_companies WHERE company_name=$1 AND id <> $2', [companyName, payload.id],
    )
    if (duplicate.rows.length) throw new HttpError(409, ERR.CONFLICT, '公司名称已存在')
    const { rows } = await pool.query(
      `UPDATE license_companies SET company_name=$1, edition_code=$2, license_count=$3,
         effective_date=$4, expiry_date=$5, enabled=$6, note=$7, updated_at=now() WHERE id=$8
       RETURNING id, ${columns}`,
      [...values, payload.id],
    )
    if (!rows.length) throw new HttpError(404, ERR.NOT_FOUND, '公司许可记录不存在')
    return normalizeCompanyRow(rows[0])
  }
  const { rows } = await pool.query(
    `INSERT INTO license_companies(${columns}) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (company_name) DO UPDATE SET edition_code=EXCLUDED.edition_code,
       license_count=EXCLUDED.license_count, effective_date=EXCLUDED.effective_date,
       expiry_date=EXCLUDED.expiry_date, enabled=EXCLUDED.enabled,
       note=EXCLUDED.note, updated_at=now()
     RETURNING id, ${columns}`,
    values,
  )
  return normalizeCompanyRow(rows[0])
}

export async function deleteCompany(id) {
  const { rowCount } = await pool.query('DELETE FROM license_companies WHERE id=$1', [id])
  if (!rowCount) throw new HttpError(404, ERR.NOT_FOUND, '公司许可记录不存在')
  return { id }
}

export async function syncCompaniesFromProjects() {
  const { rowCount } = await pool.query(`
    INSERT INTO license_companies(company_name, edition_code, license_count, effective_date, expiry_date)
    SELECT DISTINCT btrim(p.company_name), NULL, 0, CURRENT_DATE, (CURRENT_DATE + interval '1 year')::date
    FROM projects p
    WHERE p.company_name IS NOT NULL AND btrim(p.company_name) <> ''
    ON CONFLICT (company_name) DO NOTHING`)
  return { created: rowCount }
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

// 项目申请提交时按公司自动建立许可记录，默认免费版；已有记录不覆盖管理员配置。
export async function upsertCompanyLicense(companyName) {
  const name = String(companyName || '').trim()
  if (!name) return null
  const { rows: editions } = await pool.query(
    "SELECT code, max_online_users, default_license_count FROM license_editions WHERE code='FREE' AND enabled=true")
  const free = editions[0]
  const effectiveDate = todayString()
  const { rows } = await pool.query(
    `INSERT INTO license_companies(company_name, edition_code, license_count, effective_date, expiry_date, enabled, note)
     VALUES ($1,$2,$3,$4,$5,true,NULL)
     ON CONFLICT (company_name) DO UPDATE SET updated_at=now()
     RETURNING id, company_name, edition_code, license_count, effective_date, expiry_date, enabled`,
    [name, free?.code || null, Number(free?.max_online_users ?? free?.default_license_count ?? 0),
      effectiveDate, addOneYear(effectiveDate)],
  )
  return rows[0]
}

async function companyLimit(companyName, column) {
  const name = String(companyName || '').trim()
  if (!name || !['max_projects', 'max_online_users'].includes(column)) return 0
  const { rows } = await pool.query(
    `SELECT e.${column}::int AS limit_value
     FROM license_companies c JOIN license_editions e ON e.code=c.edition_code
     WHERE btrim(c.company_name)=btrim($1) AND c.enabled=true AND e.${column} > 0
     ORDER BY c.id LIMIT 1`, [name])
  return Number(rows[0]?.limit_value || 0)
}

// 项目注册/档案新增编辑时校验同一公司在该版本下可管理的项目数（0 表示不限）。
// excludeCode 用于编辑场景排除当前项目，避免项目数已满时无法维护自身字段。
export async function assertProjectLimit(companyName, excludeCode = null) {
  const max = await companyLimit(companyName, 'max_projects')
  if (!max) return
  const params = [companyName]
  let excludeSql = ''
  const exclude = String(excludeCode ?? '').trim()
  if (exclude) {
    excludeSql = ' AND code <> $2'
    params.push(exclude)
  }
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM projects WHERE btrim(company_name)=btrim($1) AND status<>'已拒绝'${excludeSql}`,
    params,
  )
  if (rows[0].n >= max) {
    throw new HttpError(409, ERR.CONFLICT,
      `免费版同一公司最多管理 ${max} 个项目，请升级版本后再注册`, [{ field: 'company_name' }])
  }
}

export async function getProjectCompanyName(code) {
  if (!code) return null
  const { rows } = await pool.query(
    'SELECT btrim(company_name) AS company_name FROM projects WHERE code=$1', [code])
  return rows[0]?.company_name || null
}

// 登录时校验同一公司在该版本下同时在线的许可用户数（0 表示不限）。
export async function assertOnlineUserLimit(companyName) {
  const max = await companyLimit(companyName, 'max_online_users')
  if (!max) return
  const { rows } = await pool.query(
    `SELECT count(DISTINCT s.user_id)::int AS n
     FROM user_sessions s JOIN projects p ON p.code=s.login_project
     WHERE s.ended_at IS NULL AND s.expires_at > now() AND btrim(p.company_name)=btrim($1)`,
    [companyName],
  )
  if (rows[0].n >= max) {
    throw new HttpError(409, ERR.CONFLICT,
      `免费版同一公司最多允许 ${max} 个同时在线许可用户，请升级版本或等待其他用户下线`, [{ field: 'project' }])
  }
}
