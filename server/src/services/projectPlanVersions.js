// 项目计划版本：快照保存 / 变更副本 / 多版本对比。
// 现有 project_plans 仍作为唯一可编辑清单，版本表只保存历史快照和当前副本元信息。
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { listPlans, statusWithActual } from './projectPlans.js'

const VERSION_COLS = `id, project, version_no, title, source_version_id, status, is_current,
  snapshot, row_count, origin_snapshot, origin_version_id, remark, created_by, created_at, saved_at`

const arrayOf = (v) => {
  if (Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v)
      return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
  }
  return []
}
const objectOf = (v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { return {} }
  }
  return {}
}
const textArray = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，、]/))
  .map((s) => String(s ?? '').trim()).filter(Boolean)
const num = (v) => Number(v ?? 0) || 0
const dateOrNull = (v) => (v ? String(v).slice(0, 10) : null)
const strOrNull = (v) => (v == null || v === '' ? null : String(v))

// 旧快照可能没有 status；按实际日期推导，与项目计划状态规则保持一致。
export const snapshotStatus = (row) => strOrNull(row?.status)
  || statusWithActual('', dateOrNull(row?.actual_start_date), dateOrNull(row?.actual_end_date))

function versionOut(r) {
  if (!r) return null
  return {
    id: Number(r.id),
    project: r.project,
    version_no: r.version_no || '',
    title: r.title || '',
    source_version_id: r.source_version_id == null ? null : Number(r.source_version_id),
    status: r.status,
    is_current: !!r.is_current,
    row_count: num(r.row_count),
    remark: r.remark || '',
    created_by: r.created_by || '',
    created_at: r.created_at,
    saved_at: r.saved_at,
  }
}

function assertVisible(scope, project) {
  if (scope && !scope.includes(project)) throw new HttpError(403, ERR.SCOPE, `无权访问项目：${project}`)
}

// 版本号按项目独立递增，草稿（version_no 为空）不占号。
export function nextPlanVersionNo(versionNos, exclude = null) {
  let max = 0
  for (const value of versionNos || []) {
    if (exclude != null && String(value?.id ?? '') === String(exclude)) continue
    const match = /^V(\d+)$/.exec(String(value?.version_no ?? value ?? '').trim())
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `V${max + 1}`
}

export function planCompareKey(row, index = 0) {
  return String(row?.seq_no || row?.title || `行${index + 1}`).trim()
}

// 复制快照时计划编号必须重新分配；父子与前置引用按旧编号映射到新编号。
export function mapPlanLinks(row, idMap) {
  const oldParent = row?.parent_id == null ? null : String(row.parent_id)
  const parentId = oldParent ? (idMap.get(oldParent) || null) : null
  const predecessors = (Array.isArray(row?.predecessor) ? row.predecessor : String(row?.predecessor ?? '').split(','))
    .map((v) => String(v ?? '').trim())
    .map((v) => idMap.get(v) || null)
    .filter(Boolean)
  return { parentId, predecessor: predecessors.join(',') || null }
}

// 页面 KPI 按“末级计划条目”统计，版本下拉也必须使用同一口径。
export function planLeafCount(rows) {
  const list = Array.isArray(rows) ? rows : []
  const parentIds = new Set(list.map((row) =>
    (row?.parent_id == null ? '' : String(row.parent_id))).filter(Boolean))
  return list.filter((row) => {
    if (typeof row?.has_children === 'boolean') return !row.has_children
    return !parentIds.has(String(row?.id ?? ''))
  }).length
}

// 当前版本承载可编辑清单；删除它会导致项目失去版本归属，因此只允许删除历史版本。
export function planVersionDeleteError(versions) {
  const list = versions || []
  if (!list.length) return '版本不存在或已删除'
  const current = list.find((v) => v.is_current || v.status === 'draft')
  if (current) return `版本 ${current.version_no || '草稿'} 是当前版本，不能删除`
  return null
}

async function getVersion(client, id) {
  const { rows } = await client.query(
    `SELECT ${VERSION_COLS} FROM project_plan_versions WHERE id=$1`, [id])
  if (!rows[0]) throw new HttpError(404, ERR.NOT_FOUND, `计划版本 ${id} 不存在`)
  return rows[0]
}

async function nextVersionNo(client, project, exclude = null) {
  const { rows } = await client.query(
    'SELECT id, version_no FROM project_plan_versions WHERE project=$1 AND version_no IS NOT NULL', [project])
  return nextPlanVersionNo(rows, exclude)
}

async function nextPlanIds(client, count) {
  const { rows } = await client.query('SELECT id FROM project_plans')
  let max = 0
  for (const row of rows) {
    const match = /^p(\d{1,5})$/.exec(String(row.id))
    if (match) max = Math.max(max, Number(match[1]))
  }
  return Array.from({ length: count }, (_, i) => `p${max + 1 + i}`)
}

// 将快照写回项目清单；preserveIds 用于取消变更时原样恢复变更前的编号。
async function insertSnapshotRows(client, project, snapshot, user, preserveIds = false) {
  const generated = await nextPlanIds(client, snapshot.length)
  const ids = snapshot.map((row, i) => (preserveIds && row?.id ? String(row.id) : generated[i]))
  const idMap = new Map(snapshot.map((row, i) => [String(row?.id ?? `__idx_${i}`), ids[i]]))
  for (let i = 0; i < snapshot.length; i += 1) {
    const row = snapshot[i]
    await client.query(
      `INSERT INTO project_plans(id, project, seq_no, title, category, owner, owner_code,
         assistant1, assistant1_codes, assistant2, assistant2_codes, status,
         start_date, end_date, actual_start_date, actual_end_date, completion_rate, adjusted_hours,
         hours, man_days, day_rate, amount, actual_amount, sort, note, predecessor, track, meeting_board, custom_fields, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
      [ids[i], project, strOrNull(row.seq_no), String(row.title || '版本计划'), strOrNull(row.category),
        strOrNull(row.owner), strOrNull(row.owner_code),
        strOrNull(row.assistant1), textArray(row.assistant1_codes),
        strOrNull(row.assistant2), textArray(row.assistant2_codes),
        snapshotStatus(row), dateOrNull(row.start_date), dateOrNull(row.end_date),
        dateOrNull(row.actual_start_date), dateOrNull(row.actual_end_date), num(row.completion_rate),
        num(row.adjusted_hours), num(row.hours), num(row.man_days), num(row.day_rate), num(row.amount),
        num(row.actual_amount), num(row.sort), strOrNull(row.note), null,
        JSON.stringify(trackOf(row.track)), !!row.meeting_board,
        JSON.stringify(objectOf(row.custom_fields)), user?.username || null])
  }
  for (let i = 0; i < snapshot.length; i += 1) {
    const { parentId, predecessor } = mapPlanLinks(snapshot[i], idMap)
    if (!parentId && !predecessor) continue
    await client.query('UPDATE project_plans SET parent_id=$2, predecessor=$3 WHERE id=$1',
      [ids[i], parentId, predecessor])
  }
  return ids
}

// 存量数据首次进入版本界面时自动生成基线版本，避免要求用户先手工初始化。
export async function ensureBaselineVersion(project, scope, user) {
  await assertVisible(scope, project)
  const { rows: active } = await pool.query(
    `SELECT ${VERSION_COLS} FROM project_plan_versions
      WHERE project=$1 AND status='active' ORDER BY saved_at DESC, id DESC LIMIT 1`, [project])
  if (active[0]) return versionOut(active[0])

  const snapshot = await listPlans(scope, project)
  if (!snapshot.length) return null

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: existing } = await client.query(
      `SELECT ${VERSION_COLS} FROM project_plan_versions
        WHERE project=$1 AND status='active' ORDER BY saved_at DESC, id DESC LIMIT 1`, [project])
    if (existing[0]) {
      await client.query('COMMIT')
      return versionOut(existing[0])
    }
    const versionNo = await nextVersionNo(client, project)
    const { rows } = await client.query(
      `INSERT INTO project_plan_versions
         (project, version_no, title, status, is_current, snapshot, row_count, created_by, saved_at)
       VALUES ($1,$2,$3,'active',true,$4,$5,$6,now())
       RETURNING ${VERSION_COLS}`,
      [project, versionNo, '初始计划快照', JSON.stringify(snapshot), planLeafCount(snapshot), user?.username || null])
    await client.query('COMMIT')
    return versionOut(rows[0])
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

export async function listPlanVersions(project, scope, user) {
  if (!project) throw new HttpError(400, ERR.VALIDATION, '请先选择项目')
  await ensureBaselineVersion(project, scope, user)
  const { rows } = await pool.query(
    `SELECT ${VERSION_COLS} FROM project_plan_versions
      WHERE project=$1 ORDER BY saved_at DESC NULLS LAST, id DESC`, [project])
  const versions = rows.map(versionOut)
  return {
    versions,
    current: versions.find((v) => v.is_current) || null,
  }
}

// 选择已有版本后：清空当前项目清单，按新编号复制一份快照，生成未编号草稿供编辑。
export async function changePlanVersion(project, versionId, user, scope) {
  await assertVisible(scope, project)
  const source = await getVersion(pool, versionId)
  await assertVisible(scope, source.project)
  if (source.project !== project) throw new HttpError(400, ERR.VALIDATION, '所选版本不属于当前项目')
  if (source.status !== 'active') throw new HttpError(400, ERR.VALIDATION, '只能基于已保存版本变更')
  const snapshot = arrayOf(source.snapshot)
  const originSnapshot = await listPlans(scope, project)
  const { rows: currentRows } = await pool.query(
    'SELECT id FROM project_plan_versions WHERE project=$1 AND is_current', [project])
  const originVersionId = currentRows[0]?.id ?? null

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('DELETE FROM project_plans WHERE project=$1', [project])
    await insertSnapshotRows(client, project, snapshot, user)
    await client.query('UPDATE project_plan_versions SET is_current=false WHERE project=$1', [project])
    const { rows } = await client.query(
      `INSERT INTO project_plan_versions
         (project, title, source_version_id, status, is_current, snapshot, row_count,
          origin_snapshot, origin_version_id, remark, created_by)
       VALUES ($1,$2,$3,'draft',true,$4,$5,$6,$7,$8,$9)
       RETURNING ${VERSION_COLS}`,
      [project, `基于 ${source.version_no} 变更`, source.id,
        JSON.stringify(snapshot), planLeafCount(snapshot),
        JSON.stringify(originSnapshot), originVersionId, '保存后生成新版本，未保存可取消变更', user?.username || null])
    await client.query('COMMIT')
    return { ...versionOut(rows[0]), source: versionOut(source) }
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

const trackOf = (v) => (Array.isArray(v) ? v : (objectOf(v).track || []))

// 草稿保存：把当前 project_plans 固化为新版本快照并分配正式版本号。
export async function savePlanVersion(versionId, scope, user) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const version = await getVersion(client, versionId)
    await assertVisible(scope, version.project)
    if (version.status !== 'draft') throw new HttpError(400, ERR.VALIDATION, '该版本已保存')
    const snapshot = await listPlans(scope, version.project)
    const versionNo = await nextVersionNo(client, version.project, version.id)
    await client.query('UPDATE project_plan_versions SET is_current=false WHERE project=$1', [version.project])
    const { rows } = await client.query(
      `UPDATE project_plan_versions SET version_no=$2, status='active', is_current=true,
         snapshot=$3, row_count=$4, saved_at=now()
       WHERE id=$1 RETURNING ${VERSION_COLS}`,
      [version.id, versionNo, JSON.stringify(snapshot), planLeafCount(snapshot)])
    await client.query(
      'DELETE FROM project_plan_versions WHERE project=$1 AND status=$2 AND id<>$3',
      [version.project, 'draft', version.id])
    await client.query('COMMIT')
    return versionOut(rows[0])
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

// 正式版本状态下继续编辑保存时，只刷新当前版本快照，不生成新版本号。
export async function refreshPlanVersion(versionId, scope, user) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const version = await getVersion(client, versionId)
    await assertVisible(scope, version.project)
    if (version.status !== 'active' || !version.is_current) {
      throw new HttpError(400, ERR.VALIDATION, '只有当前正式版本可以同步保存')
    }
    const snapshot = await listPlans(scope, version.project)
    const { rows } = await client.query(
      `UPDATE project_plan_versions SET snapshot=$2, row_count=$3, saved_at=now()
       WHERE id=$1 RETURNING ${VERSION_COLS}`,
      [version.id, JSON.stringify(snapshot), planLeafCount(snapshot)])
    await client.query('COMMIT')
    return versionOut(rows[0])
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

// 取消变更：丢弃未保存的草稿，恢复点击“变更计划版本”之前的清单与版本归属。
export async function cancelPlanVersion(versionId, user, scope) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const version = await getVersion(client, versionId)
    await assertVisible(scope, version.project)
    if (version.status !== 'draft' || !version.is_current) {
      throw new HttpError(400, ERR.VALIDATION, '只有当前未保存的变更副本可以取消')
    }
    const origin = arrayOf(version.origin_snapshot)
    await client.query('DELETE FROM project_plans WHERE project=$1', [version.project])
    if (origin.length) await insertSnapshotRows(client, version.project, origin, user, true)
    await client.query('DELETE FROM project_plan_versions WHERE id=$1', [version.id])
    if (version.origin_version_id) {
      await client.query(
        'UPDATE project_plan_versions SET is_current=true WHERE id=$1 AND project=$2',
        [version.origin_version_id, version.project])
    }
    await client.query('COMMIT')
    return { cancelled: true, restored: origin.length }
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

export async function comparePlanVersions(project, versionIds, scope, user) {
  if (!project) throw new HttpError(400, ERR.VALIDATION, '请先选择项目')
  await assertVisible(scope, project)
  await ensureBaselineVersion(project, scope, user)
  const ids = String(versionIds ?? '').split(',').map((v) => Number(v.trim())).filter(Number.isInteger)
  if (!ids.length) return { versions: [] }
  const { rows } = await pool.query(
    `SELECT ${VERSION_COLS} FROM project_plan_versions
      WHERE project=$1 AND id = ANY($2::bigint[]) AND status='active'
      ORDER BY saved_at DESC, id DESC`, [project, ids.map(String)])
  const versions = rows.map((v) => ({
    ...versionOut(v),
    rows: arrayOf(v.snapshot).map((row, i) => ({
      ...row,
      compare_key: planCompareKey(row, i),
    })),
  }))
  return { versions }
}

// 删除选中的历史版本；当前版本和草稿由 planVersionDeleteError 拦截。
export async function deletePlanVersions(project, versionIds, scope) {
  if (!project) throw new HttpError(400, ERR.VALIDATION, '请先选择项目')
  await assertVisible(scope, project)
  const ids = [...new Set(String(versionIds ?? '').split(',')
    .map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0))]
  if (!ids.length) throw new HttpError(400, ERR.VALIDATION, '请先选择要删除的版本')
  const { rows } = await pool.query(
    `SELECT ${VERSION_COLS} FROM project_plan_versions
      WHERE project=$1 AND id = ANY($2::bigint[])`, [project, ids.map(String)])
  if (rows.length !== ids.length) {
    throw new HttpError(400, ERR.VALIDATION, '所选版本不属于当前项目或已删除')
  }
  const message = planVersionDeleteError(rows)
  if (message) throw new HttpError(400, ERR.VALIDATION, message)
  await pool.query('DELETE FROM project_plan_versions WHERE project=$1 AND id = ANY($2::bigint[])',
    [project, ids.map(String)])
  return { deleted: rows.length, ids: rows.map((v) => Number(v.id)) }
}
