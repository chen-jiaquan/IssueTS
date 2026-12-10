// 问题变更提醒：写入工作台 notices，按人员编码定向接收；姓名数组仅用于展示。
import { pool } from '../db/pool.js'
import { text, uniqueText, mergePersonRefs, resolvePersonRefs, namesByCodes } from './personnelRefs.js'

const unique = uniqueText

// 优先使用「提醒」类型；若该档案被停用则退回「通知」，保证消息仍能落库。
async function resolveNoticeType(client) {
  const { rows } = await client.query(
    `SELECT name FROM notice_types WHERE enabled=true AND name IN ('提醒','通知')
     ORDER BY CASE name WHEN '提醒' THEN 0 ELSE 1 END LIMIT 1`)
  return rows[0]?.name ?? null
}

// 与 home.js 的展示 ID 规则保持一致（n1、n2...）。
async function nextNoticeId(client) {
  const { rows } = await client.query('SELECT id FROM notices')
  let max = 0
  const re = /^n(\d+)$/
  for (const { id } of rows) {
    const m = re.exec(String(id ?? ''))
    if (m && Number(m[1]) > max) max = Number(m[1])
  }
  return `n${max + 1}`
}

const excerpt = (issue) => {
  const desc = text(issue?.desc).slice(0, 30)
  return desc ? `「${desc}」` : ''
}

export async function createIssueNotice({ issue, recipients, recipientCodes, title, content, actor, planId = null }, client = pool) {
  const names = unique(Array.isArray(recipients) ? recipients : [recipients])
  const codes = unique(Array.isArray(recipientCodes) ? recipientCodes : [recipientCodes])
  if (!names.length && !codes.length) return null
  let people = names
  let peopleCodes = codes
  if (codes.length && names.length) {
    const merged = mergePersonRefs(names, codes)
    peopleCodes = merged.codes
    people = merged.names.map((name, i) => name || peopleCodes[i] || '')
  } else if (codes.length) {
    const nameMap = await namesByCodes(codes, client)
    people = codes.map((code) => nameMap.get(code) || code)
  } else {
    const resolved = await resolvePersonRefs([], names, { project: issue?.project }, {}, client)
    peopleCodes = resolved.codes
    people = resolved.names
  }
  people = unique(people)
  peopleCodes = unique(peopleCodes)
  if (!people.length && !peopleCodes.length) return null
  const type = await resolveNoticeType(client)
  const id = await nextNoticeId(client)
  const body = [excerpt(issue), content].filter(Boolean).join(' ')
  const { rows } = await client.query(
    `INSERT INTO notices(id, type, title, content, date, pinned, created_by, projects, recipients, issue_seq,
                         recipient_codes, "groups", plan_id)
     VALUES ($1,$2,$3,$4,CURRENT_DATE,false,$5,$6::text[],$7::text[],$8,$9::text[],'{}'::text[],$10)
     RETURNING id`,
    [id, type, title, body, text(actor) || null, text(issue?.project) ? [text(issue.project)] : [],
      people, text(issue?.seq) || null, peopleCodes, text(planId) || null])
  return rows[0] ?? null
}

// 负责人/开发人员新增、移除或替换时提醒对应人员；同一人兼任多个角色按编码合并成一条。
const refKey = (row, field) => text(row?.[`${field}_code`]) || text(row?.[field])
const refName = (row, field) => text(row?.[field]) || text(row?.[`${field}_code`])

export async function notifyIssueAssignmentChanges({ oldIssue, issue, fields, labels = {}, actor }, client = pool) {
  const added = new Map()
  const removed = new Map()
  for (const field of fields) {
    const beforeKey = refKey(oldIssue, field)
    const afterKey = refKey(issue, field)
    if (beforeKey === afterKey) continue
    const label = labels[field] || field
    const before = refName(oldIssue, field)
    const after = refName(issue, field)
    if (afterKey) {
      if (!added.has(afterKey)) {
        added.set(afterKey, { labels: new Set(), before, after, code: text(issue?.[`${field}_code`]) })
      }
      added.get(afterKey).labels.add(label)
    }
    if (beforeKey) {
      if (!removed.has(beforeKey)) {
        removed.set(beforeKey, { labels: new Set(), before, after, code: text(oldIssue?.[`${field}_code`]) })
      }
      removed.get(beforeKey).labels.add(label)
    }
  }

  const notices = []
  for (const [, item] of added) {
    const labelText = [...item.labels].join('、')
    const notice = await createIssueNotice({
      issue,
      recipients: [item.after],
      recipientCodes: [item.code],
      title: `问题 #${issue.seq} 已分配${labelText}给你`,
      content: `${labelText}由 ${item.before || '空'} 调整为 ${item.after}（由 ${text(actor)} 操作）`,
      actor,
    }, client)
    if (notice) notices.push(notice)
  }
  for (const [, item] of removed) {
    const labelText = [...item.labels].join('、')
    const notice = await createIssueNotice({
      issue,
      recipients: [item.before],
      recipientCodes: [item.code],
      title: `问题 #${issue.seq} 的${labelText}已调整`,
      content: `你不再担任${labelText}，当前为 ${item.after || '空'}（由 ${text(actor)} 操作）`,
      actor,
    }, client)
    if (notice) notices.push(notice)
  }
  return notices
}

// 状态从非「已解决」变为「已解决」时提醒提交人（reporter）。
export async function notifyIssueResolved({ oldIssue, issue, actor }, client = pool) {
  if (text(oldIssue?.status) === '已解决' || text(issue?.status) !== '已解决') return null
  return createIssueNotice({
    issue,
    recipients: [refName(issue, 'reporter')],
    recipientCodes: [refKey(issue, 'reporter')],
    title: `问题 #${issue.seq} 已解决`,
    content: `你提交的问题状态已变更为已解决（由 ${text(actor)} 操作）`,
    actor,
  }, client)
}

// 项目计划新增/变更负责人：只通知新负责人，不通知旧负责人或配合人。
export async function notifyPlanOwnerChange({ oldPlan, plan, actor }, client = pool) {
  const afterKey = refKey(plan, 'owner')
  const beforeKey = refKey(oldPlan, 'owner')
  if (!afterKey || (oldPlan && beforeKey === afterKey)) return null
  const no = text(plan?.seq_no) || '无'
  return createIssueNotice({
    // 不传 issue seq；计划提醒用 plan_id 单独关联，避免误判为“查看问题”消息。
    issue: { project: plan?.project },
    planId: text(plan?.id),
    recipients: [refName(plan, 'owner')],
    recipientCodes: [text(plan?.owner_code) || afterKey],
    title: oldPlan ? `项目计划「${text(plan?.title)}」负责人已变更` : `项目计划「${text(plan?.title)}」已分配负责人给你`,
    content: oldPlan
      ? `负责人由 ${refName(oldPlan, 'owner') || '空'} 调整为 ${refName(plan, 'owner')}（项目 ${text(plan?.project)}，序号 ${no}，由 ${text(actor)} 操作）`
      : `你被指定为负责人（项目 ${text(plan?.project)}，序号 ${no}，由 ${text(actor)} 操作）`,
    actor,
  }, client)
}
