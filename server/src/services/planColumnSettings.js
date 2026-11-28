import { pool } from '../db/pool.js'

const normalize = (keys) => [...new Set((Array.isArray(keys) ? keys : []).map(String).filter(Boolean))]

export async function getColumnSettings(userId, project) {
  if (!project) return null
  const { rows } = await pool.query(
    'SELECT visible_keys FROM project_plan_column_settings WHERE user_id = $1 AND project_code = $2',
    [userId, project])
  return rows[0] ? { project, visible_keys: normalize(rows[0].visible_keys) } : null
}

export async function saveColumnSettings(userId, project, visibleKeys) {
  const keys = normalize(visibleKeys)
  await pool.query(
    `INSERT INTO project_plan_column_settings (user_id, project_code, visible_keys, updated_at)
     VALUES ($1, $2, $3::text[], now())
     ON CONFLICT (user_id, project_code) DO UPDATE
       SET visible_keys = EXCLUDED.visible_keys, updated_at = now()`,
    [userId, project, keys])
  return { project, visible_keys: keys }
}
