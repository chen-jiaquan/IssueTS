// 从 license_companies 初始化加密许可文件 server/license（仅首次生成/恢复）。
import { pool } from './pool.js'
import { writeLicenseFile } from '../services/licenseFile.js'

const { rows } = await pool.query(`
  SELECT id, company_name, edition_code, license_count, project_count,
         effective_date, expiry_date, enabled, note, created_at, updated_at
  FROM license_companies ORDER BY id`)

await writeLicenseFile({
  version: 1,
  updated_at: new Date().toISOString(),
  companies: rows.map((row) => ({
    ...row,
    license_count: Number(row.license_count),
    project_count: Number(row.project_count || 0),
    effective_date: row.effective_date ? String(row.effective_date).slice(0, 10) : null,
    expiry_date: row.expiry_date ? String(row.expiry_date).slice(0, 10) : null,
  })),
})
console.log(`[license] 已生成加密许可文件：${process.env.LICENSE_FILE_PATH || 'server/license'}`)
await pool.end()
