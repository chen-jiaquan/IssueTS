<script setup>
// 首页工作台：KPI / 状态分布 / 预警事项 / 通知公告 / 我的待办
import { ref, reactive, computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAuthStore } from '@/store/auth'
import { ARCHIVE_ENTRY_PERMS, SECURITY_ENTRY_PERMS } from '@/permissionMenus'
import { PRIORITY_TAGS, PRIORITY_LABELS, PLAN_STATUS_ORDER, PLAN_DONE_STATUSES } from '@/constants/issueMeta'
import http from '@/api/http'
import { listNoticeTypes } from '@/api/archives'
import {
  listPlans, updatePlan, listPlanVersions, refreshPlanVersion, savePlanVersion,
} from '@/api/projectPlans'
import { listIssues, updateIssue } from '@/api/issues'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import MultiCheckboxSelect from '@/components/MultiCheckboxSelect.vue'
import CollapsibleList from '@/components/CollapsibleList.vue'
import {
  getSummary, getAlerts, listNotices, createNotice, updateNotice, deleteNotice,
  listTodos, listAggregatedTodos, createTodo, updateTodo, deleteTodo,
} from '@/api/home'
import {
  mergePersonnel, mergeProjects, personnelCodeOf, personnelCodes, personnelCodesOf,
  personnelNameOf, personnelNamesOf, personnelOptionsWith,
} from '@/utils/personnelLinks'

const router = useRouter()
const auth = useAuthStore()
const canArchives = computed(() => auth.has(ARCHIVE_ENTRY_PERMS))
const canSecurityEntry = computed(() => auth.has(SECURITY_ENTRY_PERMS))
const canViewMeeting = computed(() => auth.has('ISSUE_VIEW') || auth.has('PLAN_VIEW') || auth.has('DASH_VIEW'))
const canViewMeetingTodo = computed(() => auth.has('DASH_VIEW'))

const summary = ref(null)
const statTab = ref(canViewMeeting.value ? '会议看板' : '问题跟踪')
const planRows = ref([])
const alerts = ref([])
const notices = ref([])
const todos = ref([])

// 统计过滤：项目
const filter = reactive({ project: [...auth.defaultProjects] })
watch(filter.project, (codes) => {
  if (!auth.isSystemAdmin && !codes.length && auth.defaultProjects.length) filter.project = [...auth.defaultProjects]
})
const cfgProjects = ref([])
const cfgPersonnel = ref([])
const cfgMeta = ref({})
const noticeTypes = ref([])
const statsLoading = ref(false)
const projectOptions = computed(() => cfgProjects.value.filter(
  (p) => !auth.scope || auth.scope.includes(p.code)))
const projectSelectOptions = computed(() => projectOptions.value.map((p) => ({ value: p.code, label: p.name || p.code })))
const scopedPerson = computed(() => auth.scope !== null && !auth.has('PROJECT_ALL') && !!(auth.user?.personnel_code || auth.user?.person))
const groupOptions = computed(() => [...new Set(cfgPersonnel.value.map((p) => p.group).filter(Boolean))])
const myPersonnelCode = (project) => auth.user?.personnel_code
  || personnelCodeOf(auth.user?.person, project, cfgPersonnel.value, cfgProjects.value)

const filterParams = () => ({ project: filter.project.join(',') })
const drillQuery = (extra = {}) => {
  const q = { ...extra }
  if (filter.project.length) q.project = filter.project.join(',')
  if (scopedPerson.value) {
    const code = myPersonnelCode(filter.project[0])
    if (code) q.personnel_code = code
    if (auth.user?.person) q.person = auth.user.person
  }
  return q
}
function onStatFilterChange() {
  loadStats()
  if (statTab.value === '会议看板') loadMeetingBoard()
}
function resetFilter() {
  filter.project = [...auth.defaultProjects]
  onStatFilterChange()
}
async function loadMeta() {
  try {
    const [cfg, personnelArchive, projectArchive] = await Promise.all([
      http.get('/config/fields', { params: { scope: 1 } }),
      http.get('/archives/personnel').catch(() => []),
      http.get('/archives/projects').catch(() => []),
    ])
    cfgMeta.value = cfg
    // 档案明细补充 company_name，供旧数据按姓名+项目公司解析编码
    cfgProjects.value = mergeProjects(cfg.projects, projectArchive)
    cfgPersonnel.value = mergePersonnel(cfg.personnel, (personnelArchive || []).filter((p) => p.enabled !== false))
  } catch { /* 过滤选项加载失败不影响看板 */ }
  try {
    noticeTypes.value = (await listNoticeTypes()).filter((t) => t.enabled !== false)
  } catch { /* 通知类型加载失败不影响看板 */ }
}

const resolvedRate = computed(() => {
  if (!summary.value?.issueTotal) return 0
  const s = summary.value.byStatus
  return Math.round((((s['已解决'] || 0) + (s['关闭'] || 0)) / summary.value.issueTotal) * 100)
})

const planPersonList = (v) => String(v ?? '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
const planHasMe = (r) => {
  const meCode = myPersonnelCode(r.project)
  const codes = [
    r.owner_code,
    ...(Array.isArray(r.assistant1_codes) ? r.assistant1_codes : []),
    ...(Array.isArray(r.assistant2_codes) ? r.assistant2_codes : []),
  ].filter(Boolean).map(String)
  if (meCode && codes.includes(String(meCode))) return true
  const me = auth.user?.person
  return planPersonList(r.owner).includes(me)
    || planPersonList(r.assistant1).includes(me) || planPersonList(r.assistant2).includes(me)
}
const planFilteredRows = computed(() => {
  let rows = planRows.value || []
  if (filter.project.length) rows = rows.filter((r) => filter.project.includes(r.project))
  if (scopedPerson.value) rows = rows.filter(planHasMe)
  return rows
})
const planSummary = computed(() => {
  // 父级任务由下级汇总，计数与状态分布只取末级任务，避免重复统计。
  const rows = planFilteredRows.value.filter((r) => !r.has_children)
  const byStatus = Object.fromEntries(PLAN_STATUS_ORDER.map((k) => [k, 0]))
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  let overdue = 0
  let rateSum = 0
  for (const r of rows) {
    const status = PLAN_STATUS_ORDER.includes(r.status) ? r.status : '未开始'
    byStatus[status] += 1
    if (r.end_date && r.end_date < today && !PLAN_DONE_STATUSES.includes(status)) overdue += 1
    rateSum += Number(r.completion_rate || 0)
  }
  return {
    total: rows.length,
    byStatus,
    overdue,
    rate: rows.length ? Math.round(rateSum / rows.length) : 0,
  }
})

// ---------- 会议看板：计划、问题、手工待办中共用“会议看板=是”的记录 ----------
const meetingPlans = ref([])
const meetingIssues = ref([])
const meetingTodos = ref([])
const meetingLoading = ref(false)
const meetingSaving = ref(false)
const meetingSubTab = ref(canViewMeetingTodo.value ? '手工待办'
  : (auth.has('PLAN_VIEW') ? '项目计划' : '问题跟踪'))
const meetingPlanRows = computed(() => meetingPlans.value.filter(
  (r) => !filter.project.length || filter.project.includes(r.project)))
const meetingIssueRows = computed(() => meetingIssues.value.filter(
  (r) => !filter.project.length || filter.project.includes(r.project)))
const meetingTodoRows = computed(() => meetingTodos.value.filter(
  (r) => !filter.project.length || !(r.projects || []).length
    || r.projects.some((p) => filter.project.includes(p))))
const meetingCount = computed(() => meetingPlanRows.value.length + meetingIssueRows.value.length + meetingTodoRows.value.length)

async function loadMeetingBoard() {
  if (!canViewMeeting.value) return
  meetingLoading.value = true
  try {
    const [plans, issues, manualTodos] = await Promise.all([
      auth.has('PLAN_VIEW') ? listPlans().catch(() => []) : Promise.resolve([]),
      auth.has('ISSUE_VIEW')
        ? listIssues({ meeting_board: 'true', pageSize: 2000 }).catch(() => ({ list: [] }))
        : Promise.resolve({ list: [] }),
      auth.has('DASH_VIEW')
        ? listTodos({ meeting_board: 'true' }).catch(() => []) : Promise.resolve([]),
    ])
    meetingPlans.value = (plans || []).filter((r) => !!r.meeting_board)
    meetingIssues.value = (issues?.list || []).filter((r) => !!r.meeting_board)
    meetingTodos.value = (manualTodos || []).filter((r) => !!r.meeting_board)
  } finally {
    meetingLoading.value = false
  }
}
watch(statTab, (tab) => { if (tab === '会议看板') loadMeetingBoard() })

const LEVEL = { high: { type: 'danger', text: '高' }, mid: { type: 'warning', text: '中' }, low: { type: 'info', text: '低' } }
const PRIO = PRIORITY_TAGS
const PRIO_LABEL = PRIORITY_LABELS
const ALERT_CATEGORIES = [
  { key: 'overdue', label: '逾期未关闭' },
  { key: 'unresolvedHigh', label: '高优先级未解决' },
  { key: 'noOwner', label: '无负责人问题' },
  { key: 'highPause', label: '高优先级暂停' },
  { key: 'custTest', label: '客户测试超时' },
  { key: 'planOverdue', label: '计划逾期未完成' },
  { key: 'planNoOwner', label: '计划无负责人' },
  { key: 'planNotStarted', label: '计划到时未开始' },
  { key: 'planStalled', label: '计划进展缓慢' },
]
const alertGroups = computed(() => {
  const grouped = new Map(ALERT_CATEGORIES.map((c) => [c.key, []]))
  for (const a of alerts.value) {
    const key = grouped.has(a.type) ? a.type : 'other'
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push(a)
  }
  return [...grouped.entries()]
    .filter(([, items]) => items.length)
    .map(([key, items]) => ({ key, items, label: ALERT_CATEGORIES.find((c) => c.key === key)?.label || '其他预警' }))
})
const alertTab = ref('')
watch(alertGroups, (groups) => {
  if (!groups.some((g) => g.key === alertTab.value)) alertTab.value = groups[0]?.key || ''
}, { immediate: true })

const aggTodos = ref([])
const aggTab = ref('问题')
// 通知和待办同样跟随统计口径（所选项目）过滤；全员记录在任何口径下都可见
const inStatScope = (row) => {
  if (!filter.project.length) return true
  const projects = Array.isArray(row.projects) ? row.projects : (row.project ? [row.project] : [])
  return projects.length === 0 || projects.some((p) => filter.project.includes(p))
}
const scopedNotices = computed(() => notices.value.filter(inStatScope))

// 通知公告按类型分页签：类型来自启用的通知类型字典，同时兼容历史数据中已不在字典里的类型。
const noticeTypeTab = ref('全部')
const noticeTypeOf = (n) => n.type || '未分类'
const noticeTabTypes = computed(() => {
  const names = new Set(['全部'])
  for (const t of noticeTypes.value) if (t?.name) names.add(t.name)
  for (const n of scopedNotices.value) names.add(noticeTypeOf(n))
  return [...names]
})
const noticeCounts = computed(() => {
  const c = { 全部: scopedNotices.value.length }
  for (const t of noticeTabTypes.value) if (t !== '全部') c[t] = 0
  for (const n of scopedNotices.value) c[noticeTypeOf(n)] = (c[noticeTypeOf(n)] || 0) + 1
  return c
})
watch(noticeTabTypes, (types) => {
  if (!types.includes(noticeTypeTab.value)) noticeTypeTab.value = '全部'
}, { immediate: true })
const tabNotices = computed(() => noticeTypeTab.value === '全部'
  ? scopedNotices.value
  : scopedNotices.value.filter((n) => noticeTypeOf(n) === noticeTypeTab.value))

// 通知公告展示口径：主区只放一个月内和置顶提醒，更早的进入历史列表。
function noticeDateValue(n) {
  const raw = n.date || n.created_at
  if (!raw) return new Date(0)
  const s = String(raw).slice(0, 10)
  const [y, m, d] = s.split('-').map(Number)
  if (y && m && d) return new Date(y, m - 1, d)
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed
}
const recentNoticeCutoff = computed(() => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setMonth(d.getMonth() - 1)
  return d
})
const isRecentNotice = (n) => !!n.pinned || noticeDateValue(n) >= recentNoticeCutoff.value
const featuredNotices = computed(() => tabNotices.value.filter(isRecentNotice))
const historyNotices = computed(() => tabNotices.value.filter((n) => !isRecentNotice(n)))

const scopedTodos = computed(() => todos.value.filter(inStatScope))
const scopedAggTodos = computed(() => aggTodos.value.filter(inStatScope))
const aggGroups = computed(() => {
  const g = { 问题: [], 计划: [], 手工: [] }
  for (const r of scopedAggTodos.value) {
    // 手工页签改用完整待办数据，跳过原本会落入手工页签的受限待办记录
    if (r.source === 'todo' && r.type !== '问题' && r.type !== '计划') continue
    const bucket = g[r.type] ?? g.手工
    bucket.push(r)
  }
  // 首页手工页签不设截止日期/状态限制，展示全部手工待办；列表页仍使用聚合口径
  g.手工 = scopedTodos.value
    .filter((t) => t.type !== '问题' && t.type !== '计划')
    .map((t) => ({
      source: 'todo',
      type: t.type,
      ref: t.id,
      ref_no: t.id,
      title: t.text,
      owner: t.owner,
      start_date: t.start_date,
      due_date: t.due || t.start_date,
      status: t.done ? '关闭' : '未开始',
      projects: t.projects || [],
      prio: t.prio,
      meeting_board: !!t.meeting_board,
    }))
  return g
})
const activeAggCount = (type) => aggGroups.value[type]
  .filter((a) => !(a.source === 'todo' && a.status === '关闭')).length

let statsSeq = 0
async function loadStats() {
  const seq = ++statsSeq
  statsLoading.value = true
  try {
    const params = filterParams()
    const canDash = auth.has('DASH_VIEW')
    const [s, a, plans] = await Promise.all([
      canDash ? getSummary(params) : Promise.resolve(null),
      canDash ? getAlerts(params) : Promise.resolve([]),
      auth.has('PLAN_VIEW') ? listPlans().catch(() => []) : Promise.resolve([]),
    ])
    if (seq !== statsSeq) return
    if (canDash) {
      summary.value = s
      alerts.value = a
    }
    planRows.value = plans || []
  } catch (e) {
    if (seq === statsSeq) ElMessage.error(e.message)
  } finally {
    if (seq === statsSeq) statsLoading.value = false
  }
}
async function loadAll() {
  if (!auth.has('DASH_VIEW')) return
  await loadStats()
  try {
    const [n, t, a] = await Promise.all([listNotices(), listTodos(), listAggregatedTodos()])
    notices.value = n
    todos.value = t
    aggTodos.value = a
  } catch (e) {
    ElMessage.error(e.message)
  }
}

// ---------- 通知 ----------
const noticeDialog = ref(false)
const editingNotice = ref(null)
const noticeForm = reactive({
  title: '', projects: [], recipient_codes: [], recipients: [], groups: [],
  content: '', date: '', pinned: false, type: '',
})
const recipientOptions = computed(() => personnelOptionsWith(
  noticeForm.recipient_codes, undefined, cfgPersonnel.value, cfgProjects.value, noticeForm.recipients))
function syncNoticeRecipients(codes) {
  noticeForm.recipient_codes = personnelCodes(codes)
  noticeForm.recipients = personnelNamesOf(noticeForm.recipient_codes, cfgPersonnel.value, noticeForm.recipients)
}
function openNotice(row = null) {
  editingNotice.value = row
  const codes = row
    ? (personnelCodes(row.recipient_codes).length
      ? personnelCodes(row.recipient_codes)
      : personnelCodesOf(row.recipients, row.projects?.[0], cfgPersonnel.value, cfgProjects.value))
    : []
  Object.assign(noticeForm, row
    ? {
      title: row.title, projects: row.projects || [], recipient_codes: codes,
      recipients: personnelNamesOf(codes, cfgPersonnel.value, row.recipients || []),
      groups: row.groups || [],
      content: row.content || '', date: row.date ? String(row.date).slice(0, 10) : '', pinned: row.pinned, type: row.type || '',
    }
    : {
      title: '', projects: [...filter.project], recipient_codes: [], recipients: [], groups: [],
      content: '', date: new Date().toISOString().slice(0, 10), pinned: false, type: '',
    })
  noticeDialog.value = true
}
const noticeAudience = (n) => {
  const parts = []
  if (n.recipients?.length) parts.push(`接收人：${n.recipients.join('、')}`)
  if (n.groups?.length) parts.push(`组：${n.groups.join('、')}`)
  return parts.join('；')
}
async function saveNotice() {
  if (!noticeForm.title.trim()) return ElMessage.warning('标题必填')
  syncNoticeRecipients(noticeForm.recipient_codes)
  const payload = { ...noticeForm, date: noticeForm.date || null, type: noticeForm.type || null }
  if (editingNotice.value) await updateNotice(editingNotice.value.id, payload)
  else await createNotice(payload)
  ElMessage.success('已保存')
  noticeDialog.value = false
  loadAll()
}
async function removeNotice(row) {
  await ElMessageBox.confirm(`确认删除通知「${row.title}」？`, '删除', { type: 'warning' })
  await deleteNotice(row.id)
  loadAll()
}

// ---------- 待办 ----------
const todoDialog = ref(false)
const editingTodo = ref(null)
const todoForm = reactive({
  text: '', projects: [], owner_code: '', owner: '', start_date: '', due: '', completed_at: '',
  prio: 'M', type: '手工', done: false, meeting_board: false,
})
const TODO_TYPE_FALLBACK = ['问题', '计划', '手工']
const todoTypes = ref([...TODO_TYPE_FALLBACK])
const todoOwnerOptions = computed(() => personnelOptionsWith(
  todoForm.owner_code, todoForm.projects?.[0], cfgPersonnel.value, cfgProjects.value, todoForm.owner))
function syncTodoOwner(code) {
  todoForm.owner_code = String(code || '')
  todoForm.owner = code ? personnelNameOf(code, cfgPersonnel.value, '') : ''
}
function openTodo(row = null) {
  editingTodo.value = row
  const code = row
    ? (row.owner_code || personnelCodeOf(row.owner, row.projects?.[0], cfgPersonnel.value, cfgProjects.value))
    : myPersonnelCode(filter.project[0])
  const fallbackName = row?.owner || auth.user?.person || ''
  Object.assign(todoForm, row
    ? {
      text: row.text, projects: row.projects || [],
      owner_code: code || '', owner: row.owner || (code ? personnelNameOf(code, cfgPersonnel.value, fallbackName) : ''),
      start_date: fmtDate(row.start_date),
      due: fmtDate(row.due), completed_at: fmtDate(row.completed_at), prio: row.prio || 'M',
      type: row.type || '手工', done: row.done, meeting_board: !!row.meeting_board,
    }
    : {
      text: '', projects: [...filter.project],
      owner_code: code || '', owner: fallbackName || (code ? personnelNameOf(code, cfgPersonnel.value, '') : ''),
      start_date: '', due: '', completed_at: '', prio: 'M', type: '手工', done: false, meeting_board: false,
    })
  todoDialog.value = true
}
async function saveTodo() {
  if (!todoForm.text.trim()) return ElMessage.warning('内容必填')
  if (!editingTodo.value && !todoForm.projects.length) return ElMessage.warning('项目必填')
  syncTodoOwner(todoForm.owner_code)
  const payload = { ...todoForm, start_date: todoForm.start_date || null, due: todoForm.due || null }
  if (editingTodo.value) await updateTodo(editingTodo.value.id, payload)
  else await createTodo(payload)
  ElMessage.success('已保存')
  todoDialog.value = false
  loadAll()
}
async function toggleTodo(row) {
  await updateTodo(row.id, {
    text: row.text, projects: row.projects || [],
    owner_code: row.owner_code || personnelCodeOf(row.owner, row.projects?.[0], cfgPersonnel.value, cfgProjects.value) || '',
    owner: row.owner,
    start_date: fmtDate(row.start_date) || null, due: fmtDate(row.due) || null, prio: row.prio,
    type: row.type || '手工', done: row.done, meeting_board: !!row.meeting_board,
  })
  loadAll()
}
async function removeTodo(row) {
  await ElMessageBox.confirm(`删除待办「${row.text}」？`, '删除', { type: 'warning' })
  await deleteTodo(row.id)
  loadAll()
}
const findTodo = (ref) => scopedTodos.value.find((t) => t.id === ref)
function toggleAggregateTodo(row, done) {
  const t = findTodo(row.ref)
  if (t) { t.done = !!done; toggleTodo(t) }
}
function editAggregateTodo(row) {
  const t = findTodo(row.ref)
  if (t) openTodo(t)
}
function removeAggregateTodo(row) {
  const t = findTodo(row.ref)
  if (t) removeTodo(t)
}

// ---------- 跳转 ----------
const goIssues = (query = {}) => router.push({ path: '/issues', query })
const goPlans = (extra = {}) => {
  const q = { ...extra }
  if (filter.project.length) q.project = filter.project[0]
  router.push({ path: '/plan', query: q })
}
const openAlert = (item) => {
  const project = item.project || ''
  if (item.module === 'plan' || item.planId) {
    return router.push({ path: '/plan', query: { project, id: item.planId } })
  }
  return router.push({ path: '/issues', query: { seq: item.issueSeq, project, locate: '1' } })
}
const goTodoList = () => router.push({
  path: '/todo-list',
  query: filter.project.length ? { project: filter.project.join(',') } : {},
})

// ---------- 会议看板编辑 ----------
const meetingDialog = ref(false)
const meetingKind = ref('plan')
const meetingForm = reactive({
  id: '', seq: null, version: 0, project: '', projects: [], title: '', desc: '', text: '',
  status: '', priority: 'M', owner: '', owner_code: '', end_date: '',
  start_date: '', due: '', type: '手工', done: false,
  meeting_board: false, has_children: false,
})
const meetingPriorityOptions = Object.entries(PRIO_LABEL)
  .map(([value, label]) => ({ value, label: `${value} ${label}` }))
const meetingStatusOptions = computed(() => {
  if (meetingKind.value === 'plan') return PLAN_STATUS_ORDER.map((v) => ({ value: v, label: v }))
  return (cfgMeta.value.dicts?.status || []).map((d) => ({ value: d.value, label: d.label ?? d.value }))
})
const meetingOwnerOptions = computed(() => personnelOptionsWith(
  meetingForm.owner_code, meetingForm.project, cfgPersonnel.value, cfgProjects.value, meetingForm.owner))
function syncMeetingOwner(code) {
  meetingForm.owner_code = String(code || '')
  meetingForm.owner = code ? personnelNameOf(code, cfgPersonnel.value, '') : ''
}
function meetingTodoPayload(row) {
  return {
    text: row.text || '', projects: row.projects || [],
    owner: row.owner || '', owner_code: row.owner_code || '',
    start_date: fmtDate(row.start_date) || null, due: fmtDate(row.due) || null,
    prio: row.prio || row.priority || 'M', type: row.type || '手工', done: !!row.done,
    meeting_board: !!row.meeting_board,
  }
}
function canEditMeeting(kind, row) {
  if (kind === 'plan') return auth.has('PLAN_SAVE') && auth.canEditField('plan', 'meeting_board')
  if (kind === 'issue') return auth.has('ISSUE_EDIT') && auth.canEditField('issue', 'meeting_board')
  return auth.hasButton('DASH_TODO')
}
function openMeetingEdit(kind, row) {
  meetingKind.value = kind
  Object.assign(meetingForm, {
    id: row.id || '', seq: row.seq || null, version: row.version || 0,
    project: kind === 'todo' ? (row.projects?.[0] || '') : (row.project || ''),
    projects: [...(row.projects || [])],
    title: row.title || '', desc: row.desc || '', text: row.text || '',
    status: row.status || '', priority: row.prio || row.priority || 'M',
    owner: row.owner || '', owner_code: row.owner_code || '',
    end_date: fmtDate(row.end_date), start_date: fmtDate(row.start_date), due: fmtDate(row.due),
    type: row.type || '手工', done: !!row.done,
    meeting_board: !!row.meeting_board, has_children: !!row.has_children,
  })
  meetingDialog.value = true
}
async function syncPlanVersion(project) {
  if (!project) return
  try {
    const data = await listPlanVersions(project)
    const current = data?.current
    if (!current) return
    if (current.status === 'draft') await savePlanVersion(current.id)
    else await refreshPlanVersion(current.id)
  } catch { /* 版本快照刷新失败不阻断看板标记保存 */ }
}
async function toggleMeetingFlag(kind, row, value) {
  if (!canEditMeeting(kind, row) || meetingSaving.value) return
  meetingSaving.value = true
  try {
    if (kind === 'plan') {
      await updatePlan(row.id, { project: row.project, title: row.title, meeting_board: !!value })
      await syncPlanVersion(row.project)
    } else if (kind === 'issue') {
      await updateIssue(row.seq, { meeting_board: !!value, version: row.version })
    } else {
      await updateTodo(row.id, { ...meetingTodoPayload(row), meeting_board: !!value })
    }
    ElMessage.success('会议看板标记已更新')
    await loadMeetingBoard()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    meetingSaving.value = false
  }
}
async function saveMeetingEdit() {
  if (meetingKind.value !== 'todo' && !meetingForm.project) return ElMessage.warning('项目不能为空')
  if (meetingKind.value === 'plan' && !meetingForm.has_children && !String(meetingForm.title || '').trim()) {
    return ElMessage.warning('任务名称必填')
  }
  if (meetingKind.value === 'issue' && !String(meetingForm.desc || '').trim()) {
    return ElMessage.warning('需求描述必填')
  }
  if (meetingKind.value === 'todo' && !String(meetingForm.text || '').trim()) {
    return ElMessage.warning('待办内容必填')
  }
  meetingSaving.value = true
  try {
    if (meetingKind.value === 'plan') {
      const payload = {
        project: meetingForm.project, title: meetingForm.title,
        meeting_board: !!meetingForm.meeting_board,
      }
      if (!meetingForm.has_children) {
        Object.assign(payload, {
          status: meetingForm.status || '未开始',
          owner: meetingForm.owner || '', owner_code: meetingForm.owner_code || '',
          end_date: meetingForm.end_date || null,
        })
      }
      await updatePlan(meetingForm.id, payload)
      await syncPlanVersion(meetingForm.project)
    } else if (meetingKind.value === 'issue') {
      await updateIssue(meetingForm.seq, {
        project: meetingForm.project, desc: meetingForm.desc,
        priority: meetingForm.priority, status: meetingForm.status,
        owner: meetingForm.owner, owner_code: meetingForm.owner_code,
        meeting_board: !!meetingForm.meeting_board, version: meetingForm.version,
      })
    } else {
      await updateTodo(meetingForm.id, {
        text: meetingForm.text, projects: [...meetingForm.projects],
        owner: meetingForm.owner, owner_code: meetingForm.owner_code,
        start_date: meetingForm.start_date || null, due: meetingForm.due || null,
        prio: meetingForm.priority, type: meetingForm.type, done: !!meetingForm.done,
        meeting_board: !!meetingForm.meeting_board,
      })
    }
    ElMessage.success('已保存')
    meetingDialog.value = false
    await loadMeetingBoard()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    meetingSaving.value = false
  }
}
// 与待办清单页一致：带编号跳转，目标页加载后定位并高亮对应行
function locateAggregate(row) {
  if (row.source === 'issue') {
    router.push({ path: '/issues', query: { seq: row.ref_no, project: row.projects?.[0] || '', locate: '1' } })
  } else if (row.source === 'plan') {
    router.push({ path: '/plan', query: { project: row.projects?.[0] || '', wbs: row.ref_no, id: row.ref } })
  }
}
function openLinkedNotice(n) {
  if (n.issue_seq) {
    router.push({ path: '/issues', query: { seq: n.issue_seq, project: n.projects?.[0] || '', locate: '1' } })
  } else if (n.plan_id) {
    router.push({ path: '/plan', query: { project: n.projects?.[0] || '', id: n.plan_id } })
  }
}
const canViewAlert = (a) => (a.module === 'plan' || a.planId ? auth.has('PLAN_VIEW') : auth.has('ISSUE_VIEW'))

async function doLogout() {
  await auth.logout()
  ElMessage.success('已登出')
  router.push('/login')
}

function fmtDate(v) {
  if (!v) return ''
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

onMounted(async () => {
  if (!canViewMeeting.value) statTab.value = auth.has('PLAN_VIEW') ? '项目计划' : '问题跟踪'
  if (!canViewMeetingTodo.value) meetingSubTab.value = auth.has('PLAN_VIEW') ? '项目计划' : '问题跟踪'
  await loadMeta()
  loadAll()
  if (statTab.value === '会议看板') loadMeetingBoard()
})
</script>

<template>
  <div class="home">
    <div class="topbar">
      <span class="brand">问题跟踪系统</span>
      <div class="nav">
        <el-button v-if="auth.has('PLAN_VIEW')" size="small" @click="router.push('/plan')">项目计划</el-button>
        <el-button v-if="auth.has('ISSUE_VIEW')" size="small" @click="goIssues()">问题跟踪</el-button>
        <el-button v-if="auth.has('ISSUE_VIEW')" size="small" @click="router.push('/stats')">统计报表</el-button>
        <el-button v-if="canArchives" size="small" @click="router.push('/archives')">基础档案设置</el-button>
        <el-button v-if="canSecurityEntry" size="small" @click="router.push('/security')">用户与权限</el-button>
        <ThemeSwitcher />
        <el-dropdown>
          <el-button size="small">
            {{ auth.user?.person || auth.user?.username }}（{{ auth.user?.role }}）
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item @click="doLogout">退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <!-- 统计过滤：项目 -->
    <el-card shadow="never" class="block filter-bar">
      <div class="filters">
        <span class="filter-lbl">统计口径</span>
        <MultiCheckboxSelect v-model="filter.project" :options="projectSelectOptions" width="220px"
          placeholder="全部项目" filterable :allow-clear="auth.isSystemAdmin" :min-count="auth.isSystemAdmin ? 0 : 1"
          @change="onStatFilterChange" />
        <el-button link type="primary" @click="resetFilter">重置</el-button>
        <span class="filter-hint">按本人负责/开发/提交的问题统计，随项目筛选自动刷新</span>
      </div>
    </el-card>

    <!-- 统计分组：会议看板 / 问题跟踪 / 项目计划 -->
    <el-tabs v-model="statTab" class="stat-tabs">
      <el-tab-pane v-if="canViewMeeting" name="会议看板">
        <template #label>会议看板（{{ meetingCount }}）</template>
        <el-card shadow="never" class="block" v-loading="meetingLoading">
          <template #header>
            <div class="hd">
              <span>标记为“是”的项目计划、问题与手工待办</span>
              <span class="filter-hint">关闭开关即移出会议看板；数据范围随统计口径过滤</span>
            </div>
          </template>
          <el-tabs v-model="meetingSubTab" class="meeting-tabs">
            <el-tab-pane v-if="auth.has('DASH_VIEW')" name="手工待办">
              <template #label>手工待办（{{ meetingTodoRows.length }}）</template>
              <el-table :data="meetingTodoRows" size="small" border stripe max-height="360"
                empty-text="暂无标记为会议看板的手工待办">
                <el-table-column prop="text" label="待办内容" min-width="220" show-overflow-tooltip />
                <el-table-column label="项目" width="130">
                  <template #default="{ row }">{{ (row.projects || []).join('、') || '全员' }}</template>
                </el-table-column>
                <el-table-column prop="owner" label="负责人" width="120" />
                <el-table-column label="优先级" width="90">
                  <template #default="{ row }">
                    <el-tag size="small" :type="PRIO[row.prio] || 'info'">{{ row.prio }} {{ PRIO_LABEL[row.prio] }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="截止" width="120">
                  <template #default="{ row }">{{ fmtDate(row.due || row.start_date) || '—' }}</template>
                </el-table-column>
                <el-table-column label="状态" width="90">
                  <template #default="{ row }">{{ row.done ? '关闭' : '未开始' }}</template>
                </el-table-column>
                <el-table-column label="会议看板" width="105">
                  <template #default="{ row }">
                    <el-switch :model-value="!!row.meeting_board" :disabled="!canEditMeeting('todo', row) || meetingSaving"
                      @change="(v) => toggleMeetingFlag('todo', row, v)" />
                  </template>
                </el-table-column>
                <el-table-column label="操作" width="80" fixed="right">
                  <template #default="{ row }">
                    <el-button v-if="canEditMeeting('todo', row)" link size="small" type="primary"
                      @click="openMeetingEdit('todo', row)">编辑</el-button>
                    <span v-else>—</span>
                  </template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
            <el-tab-pane v-if="auth.has('PLAN_VIEW')" name="项目计划">
              <template #label>项目计划（{{ meetingPlanRows.length }}）</template>
              <el-table :data="meetingPlanRows" size="small" border stripe max-height="360"
                empty-text="暂无标记为会议看板的项目计划">
                <el-table-column prop="project" label="项目" width="110" />
                <el-table-column prop="seq_no" label="序号" width="90" />
                <el-table-column prop="title" label="任务名称" min-width="180" />
                <el-table-column prop="owner" label="负责人" width="120" />
                <el-table-column prop="status" label="状态" width="100" />
                <el-table-column prop="end_date" label="完成时间" width="120">
                  <template #default="{ row }">{{ fmtDate(row.end_date) }}</template>
                </el-table-column>
                <el-table-column label="会议看板" width="105">
                  <template #default="{ row }">
                    <el-switch :model-value="!!row.meeting_board" :disabled="!canEditMeeting('plan', row) || meetingSaving"
                      @change="(v) => toggleMeetingFlag('plan', row, v)" />
                  </template>
                </el-table-column>
                <el-table-column label="操作" width="80" fixed="right">
                  <template #default="{ row }">
                    <el-button v-if="canEditMeeting('plan', row)" link size="small" type="primary"
                      @click="openMeetingEdit('plan', row)">编辑</el-button>
                    <el-button v-else link size="small" @click="goPlans({ id: row.id, project: row.project })">查看</el-button>
                  </template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
            <el-tab-pane v-if="auth.has('ISSUE_VIEW')" name="问题跟踪">
              <template #label>问题跟踪（{{ meetingIssueRows.length }}）</template>
              <el-table :data="meetingIssueRows" size="small" border stripe max-height="360"
                empty-text="暂无标记为会议看板的问题">
                <el-table-column prop="code" label="编码" width="160" />
                <el-table-column prop="project" label="项目" width="110" />
                <el-table-column prop="desc" label="需求描述" min-width="200" />
                <el-table-column prop="priority" label="优先级" width="90">
                  <template #default="{ row }">
                    <el-tag size="small" :type="PRIO[row.priority] || 'info'">{{ row.priority }} {{ PRIO_LABEL[row.priority] }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column prop="status" label="状态" width="100" />
                <el-table-column prop="owner" label="负责人" width="120" />
                <el-table-column label="会议看板" width="105">
                  <template #default="{ row }">
                    <el-switch :model-value="!!row.meeting_board" :disabled="!canEditMeeting('issue', row) || meetingSaving"
                      @change="(v) => toggleMeetingFlag('issue', row, v)" />
                  </template>
                </el-table-column>
                <el-table-column label="操作" width="80" fixed="right">
                  <template #default="{ row }">
                    <el-button v-if="canEditMeeting('issue', row)" link size="small" type="primary"
                      @click="openMeetingEdit('issue', row)">编辑</el-button>
                    <el-button v-else link size="small"
                      @click="goIssues({ seq: row.seq, project: row.project, locate: '1' })">查看</el-button>
                  </template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
          </el-tabs>
        </el-card>
      </el-tab-pane>

      <el-tab-pane name="问题跟踪">
        <template #label>问题跟踪</template>
        <div class="stat-section">
          <div class="kpis" v-loading="statsLoading">
            <div class="kpi">
              <div class="num">{{ summary?.projectCount ?? '-' }}</div>
              <div class="lbl">{{ filter.project.length || scopedPerson ? '统计项目' : '可见项目' }}</div>
            </div>
            <div class="kpi clickable" @click="goIssues(drillQuery())">
              <div class="num">{{ summary?.issueTotal ?? '-' }}</div>
              <div class="lbl">问题总数</div>
            </div>
            <div class="kpi danger clickable" @click="goIssues(drillQuery({ overdue: 1 }))">
              <div class="num">{{ summary?.overdueCount ?? '-' }}</div>
              <div class="lbl">逾期未关闭</div>
            </div>
            <div class="kpi">
              <div class="num">{{ resolvedRate }}%</div>
              <div class="lbl">已解决占比</div>
            </div>
          </div>

          <el-card shadow="never" class="block" v-loading="statsLoading">
            <div class="dist">
              <div class="dist-row">
                <span class="tag-lbl">状态</span>
                <el-tag v-for="(v, k) in (summary?.byStatus || {})" :key="k" size="small" class="chip"
                  :type="k === '已解决' ? 'success' : k === '暂停' ? 'warning' : k === '关闭' ? 'info' : ''"
                  @click="goIssues(drillQuery({ status: k }))">{{ k }} {{ v }}</el-tag>
              </div>
              <div class="dist-row">
                <span class="tag-lbl">优先级</span>
                <el-tag v-for="(v, k) in (summary?.byPriority || {})" :key="k" size="small" class="chip"
                  :type="PRIO[k]" @click="goIssues(drillQuery({ priority: k }))">{{ k }} {{ PRIO_LABEL[k] }} {{ v }}</el-tag>
              </div>
            </div>
          </el-card>
        </div>
      </el-tab-pane>

      <el-tab-pane v-if="auth.has('PLAN_VIEW')" name="项目计划">
        <template #label>项目计划</template>
        <div class="stat-section">
          <div class="kpis" v-loading="statsLoading">
            <div class="kpi clickable" @click="goPlans()">
              <div class="num">{{ planSummary.total }}</div>
              <div class="lbl">计划总数（末级）</div>
            </div>
            <div class="kpi clickable" @click="goPlans({ status: '进行中' })">
              <div class="num">{{ planSummary.byStatus['进行中'] }}</div>
              <div class="lbl">进行中</div>
            </div>
            <div class="kpi danger clickable" @click="goPlans({ overdue: 1 })">
              <div class="num">{{ planSummary.overdue }}</div>
              <div class="lbl">逾期未完成</div>
            </div>
            <div class="kpi">
              <div class="num">{{ planSummary.rate }}%</div>
              <div class="lbl">平均完成率</div>
            </div>
          </div>
          <el-card shadow="never" class="block" v-loading="statsLoading">
            <div class="dist">
              <div class="dist-row">
                <span class="tag-lbl">状态</span>
                <el-tag v-for="k in PLAN_STATUS_ORDER" :key="k" size="small" class="chip"
                  :type="k === '已解决' ? 'success' : k === '进行中' ? 'warning' : 'info'"
                  @click="goPlans({ status: k })">{{ k }} {{ planSummary.byStatus[k] }}</el-tag>
              </div>
            </div>
          </el-card>
        </div>
      </el-tab-pane>
    </el-tabs>

    <div class="grid">
      <!-- 预警事项 -->
      <el-card shadow="never" class="block" v-loading="statsLoading">
        <template #header>
          <div class="hd"><span>预警事项</span><el-tag size="small" type="danger" effect="plain">{{ alerts.length }}</el-tag></div>
        </template>
        <div v-if="!alerts.length" class="empty">暂无预警</div>
        <el-tabs v-else v-model="alertTab" class="alert-tabs">
          <el-tab-pane v-for="g in alertGroups" :key="g.key" :name="g.key">
            <template #label>{{ g.label }}（{{ g.items.length }}）</template>
            <CollapsibleList :items="g.items" :limit="6" empty-text="暂无该分类预警">
              <template #item="{ item }">
                <div class="alert-item">
                  <el-tag size="small" :type="LEVEL[item.level]?.type || 'info'">{{ LEVEL[item.level]?.text || item.level }}</el-tag>
                  <span class="alert-text">{{ item.text }}</span>
                  <el-button v-if="canViewAlert(item)" link size="small" type="primary" class="alert-view" @click.stop="openAlert(item)">查看</el-button>
                </div>
              </template>
            </CollapsibleList>
          </el-tab-pane>
        </el-tabs>
      </el-card>

      <!-- 通知公告 -->
      <el-card shadow="never" class="block">
        <template #header>
          <div class="hd">
            <span>通知公告</span>
            <el-button v-if="auth.hasButton('DASH_NOTICE')" size="small" type="primary" plain @click="openNotice()">新增</el-button>
          </div>
        </template>
        <el-tabs v-model="noticeTypeTab" class="notice-tabs">
          <el-tab-pane v-for="t in noticeTabTypes" :key="t" :name="t">
            <template #label>{{ t }}（{{ noticeCounts[t] || 0 }}）</template>
          </el-tab-pane>
        </el-tabs>
        <CollapsibleList :items="featuredNotices" :limit="6" empty-text="暂无该类型通知">
          <template #item="{ item: n }">
            <div :key="n.id" class="notice-item">
              <div class="notice-main">
                <div class="notice-title">
                  <el-tag v-if="n.pinned" size="small" type="danger" effect="dark" style="margin-right:6px">置顶</el-tag>
                  <el-tag v-for="p in (n.projects || [])" :key="p" size="small" effect="plain" style="margin-right:6px">{{ p }}</el-tag>
                  <el-tag v-if="n.type" size="small" effect="plain" style="margin-right:6px">{{ n.type }}</el-tag>
                  {{ n.title }}
                </div>
                <div class="notice-meta">
                  {{ fmtDate(n.date) }} · {{ n.created_by || '系统' }}<template v-if="noticeAudience(n)"> · {{ noticeAudience(n) }}</template>
                </div>
                <div v-if="n.content" class="notice-content">{{ n.content }}</div>
              </div>
              <div class="notice-ops">
                <el-button v-if="n.issue_seq" link size="small" type="primary" @click="openLinkedNotice(n)">查看问题</el-button>
                <el-button v-else-if="n.plan_id" link size="small" type="primary" @click="openLinkedNotice(n)">查看计划</el-button>
                <template v-if="auth.hasButton('DASH_NOTICE')">
                  <el-button link size="small" @click="openNotice(n)">编辑</el-button>
                  <el-button link size="small" type="danger" @click="removeNotice(n)">删除</el-button>
                </template>
              </div>
            </div>
          </template>
        </CollapsibleList>
        <el-collapse v-if="historyNotices.length" class="notice-history">
          <el-collapse-item name="history" :title="`历史公告（一个月以前，${historyNotices.length} 条）`">
            <CollapsibleList :items="historyNotices" :limit="10" empty-text="暂无历史公告">
              <template #item="{ item: n }">
                <div :key="n.id" class="notice-item">
                  <div class="notice-main">
                    <div class="notice-title">
                      <el-tag v-if="n.pinned" size="small" type="danger" effect="dark" style="margin-right:6px">置顶</el-tag>
                      <el-tag v-for="p in (n.projects || [])" :key="p" size="small" effect="plain" style="margin-right:6px">{{ p }}</el-tag>
                      <el-tag v-if="n.type" size="small" effect="plain" style="margin-right:6px">{{ n.type }}</el-tag>
                      {{ n.title }}
                    </div>
                    <div class="notice-meta">
                      {{ fmtDate(n.date) }} · {{ n.created_by || '系统' }}<template v-if="noticeAudience(n)"> · {{ noticeAudience(n) }}</template>
                    </div>
                    <div v-if="n.content" class="notice-content">{{ n.content }}</div>
                  </div>
                  <div class="notice-ops">
                    <el-button v-if="n.issue_seq" link size="small" type="primary" @click="openLinkedNotice(n)">查看问题</el-button>
                    <el-button v-else-if="n.plan_id" link size="small" type="primary" @click="openLinkedNotice(n)">查看计划</el-button>
                    <template v-if="auth.hasButton('DASH_NOTICE')">
                      <el-button link size="small" @click="openNotice(n)">编辑</el-button>
                      <el-button link size="small" type="danger" @click="removeNotice(n)">删除</el-button>
                    </template>
                  </div>
                </div>
              </template>
            </CollapsibleList>
          </el-collapse-item>
        </el-collapse>
      </el-card>

      <!-- 待办事项：问题 / 计划 / 手工分类聚合 -->
      <el-card shadow="never" class="block">
        <template #header>
          <div class="hd">
            <span>待办事项</span>
            <div>
              <el-button v-if="auth.hasButton('DASH_TODO')" size="small" plain @click="goTodoList">列表</el-button>
              <el-button v-if="auth.hasButton('DASH_TODO')" size="small" type="primary" plain @click="openTodo()">新增</el-button>
            </div>
          </div>
        </template>
        <el-tabs v-model="aggTab" class="todo-tabs">
          <el-tab-pane v-for="t in ['问题', '计划', '手工']" :key="t" :name="t">
            <template #label>{{ t }}（{{ activeAggCount(t) }}）</template>
            <CollapsibleList :items="aggGroups[t]" :limit="6" empty-text="暂无待办">
              <template #item="{ item: a }">
                <div class="todo-item">
                  <el-checkbox v-if="a.source === 'todo'" :model-value="a.status !== '关闭'" :disabled="!auth.hasButton('DASH_TODO')" @change="toggleAggregateTodo(a, $event)" />
                  <span v-else class="todo-source-dot" />
                  <div class="todo-main">
                    <div class="todo-text" :class="{ done: a.source === 'todo' && a.status === '关闭' }">{{ a.title }}</div>
                    <div class="todo-meta">
                      <el-tag v-if="a.ref_code || a.ref_no" size="small" type="info" effect="plain">编号 {{ a.ref_code || a.ref_no }}</el-tag>
                      <el-tag v-if="a.prio" size="small" :type="PRIO[a.prio] || 'info'" effect="plain">{{ PRIO_LABEL[a.prio] || a.prio }}</el-tag>
                      <el-tag v-if="a.source === 'todo' && a.meeting_board" size="small" type="success" effect="plain">会议看板</el-tag>
                      <el-tag v-if="a.source !== 'todo'" size="small" effect="plain">{{ a.status }}</el-tag>
                      <el-tag v-for="p in (a.projects || [])" :key="p" size="small" effect="plain">{{ p }}</el-tag>
                      <span v-if="a.owner"> · {{ a.owner }}</span>
                      <span v-if="a.due_date"> · 截止 {{ fmtDate(a.due_date) }}</span>
                      <span v-if="a.source === 'todo' && findTodo(a.ref)?.completed_at"> · 完成 {{ fmtDate(findTodo(a.ref).completed_at) }}</span>
                    </div>
                  </div>
                  <div class="todo-ops">
                    <template v-if="a.source === 'todo' && auth.hasButton('DASH_TODO')">
                      <el-button link size="small" @click="editAggregateTodo(a)">编辑</el-button>
                      <el-button link size="small" type="danger" @click="removeAggregateTodo(a)">删除</el-button>
                    </template>
                    <el-button v-else-if="a.source !== 'todo' && auth.has('ISSUE_VIEW')" link size="small" @click="locateAggregate(a)">查看</el-button>
                  </div>
                </div>
              </template>
            </CollapsibleList>
          </el-tab-pane>
        </el-tabs>
      </el-card>
    </div>

    <!-- 通知编辑 -->
    <el-dialog v-model="noticeDialog" :title="editingNotice ? '编辑通知' : '新增通知'" width="560px" top="5vh">
      <el-form :model="noticeForm" label-width="80px">
        <el-form-item label="标题" required><el-input v-model="noticeForm.title" maxlength="255" /></el-form-item>
        <el-form-item label="项目">
          <MultiCheckboxSelect v-model="noticeForm.projects" :options="projectSelectOptions" placeholder="可多选，留空则全员可见" filterable />
        </el-form-item>
        <el-form-item label="接收人">
          <MultiCheckboxSelect v-model="noticeForm.recipient_codes" :options="recipientOptions" placeholder="选择人员（可空，默认通知项目全员）" filterable
            @change="syncNoticeRecipients" />
        </el-form-item>
        <el-form-item label="所属组">
          <MultiCheckboxSelect v-model="noticeForm.groups" :options="groupOptions" placeholder="选择人员所属组（可多选）" />
          <div class="form-hint">选择所属组后，该组人员均可收到通知</div>
        </el-form-item>
        <el-form-item label="类型">
          <el-select v-model="noticeForm.type" clearable placeholder="请选择通知类型" style="width:100%">
            <el-option v-for="t in noticeTypes" :key="t.id" :value="t.name" :label="t.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="日期"><el-date-picker v-model="noticeForm.date" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="内容"><el-input v-model="noticeForm.content" type="textarea" :rows="3" /></el-form-item>
        <el-form-item label="置顶"><el-switch v-model="noticeForm.pinned" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="noticeDialog = false">取消</el-button>
        <el-button type="primary" @click="saveNotice">保存</el-button>
      </template>
    </el-dialog>

    <!-- 待办编辑 -->
    <el-dialog v-model="todoDialog" :title="editingTodo ? '编辑待办' : '新增待办'" width="480px">
      <el-form :model="todoForm" label-width="70px">
        <el-form-item label="内容" required><el-input v-model="todoForm.text" maxlength="512" /></el-form-item>
        <el-form-item label="项目" :required="!editingTodo">
          <MultiCheckboxSelect v-model="todoForm.projects" :options="projectSelectOptions"
            :placeholder="editingTodo ? '选择项目（可空，默认全员可见）' : '请选择项目（必填）'" filterable />
        </el-form-item>
        <el-form-item label="负责人">
          <el-select :model-value="todoForm.owner_code" filterable clearable style="width:100%"
            placeholder="请选择人员" @change="syncTodoOwner">
            <el-option v-for="o in todoOwnerOptions" :key="o.value" :value="o.value" :label="o.label" />
          </el-select>
        </el-form-item>
        <el-form-item label="开始日期"><el-date-picker v-model="todoForm.start_date" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="待办类型">
          <el-select v-model="todoForm.type" style="width:100%">
            <el-option v-for="t in todoTypes" :key="t" :value="t" :label="t" />
          </el-select>
        </el-form-item>
        <el-form-item label="截止"><el-date-picker v-model="todoForm.due" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="todoForm.prio" style="width:100%">
            <el-option v-for="(lbl, k) in PRIO_LABEL" :key="k" :value="k" :label="`${k} ${lbl}`" />
          </el-select>
        </el-form-item>
        <el-form-item label="已完成"><el-switch v-model="todoForm.done" /></el-form-item>
        <el-form-item label="会议看板">
          <el-switch v-model="todoForm.meeting_board" active-text="是" inactive-text="否" />
          <span class="tip" style="margin-left:8px">标记为“是”后将显示在工作台会议看板</span>
        </el-form-item>
        <el-form-item label="实际完成">
          <el-date-picker v-model="todoForm.completed_at" type="date" value-format="YYYY-MM-DD"
            style="width:100%" disabled placeholder="勾选完成后自动填写当天日期" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="todoDialog = false">取消</el-button>
        <el-button type="primary" @click="saveTodo">保存</el-button>
      </template>
    </el-dialog>

    <!-- 会议看板编辑 -->
    <el-dialog v-model="meetingDialog"
      :title="`编辑会议看板${meetingKind === 'plan' ? '项目计划' : meetingKind === 'issue' ? '问题' : '手工待办'}`"
      width="560px" top="5vh" destroy-on-close>
      <el-form :model="meetingForm" label-width="90px">
        <el-form-item label="项目">
          <el-input :model-value="meetingKind === 'todo'
            ? (meetingForm.projects.join('、') || '全员') : meetingForm.project" disabled />
        </el-form-item>
        <template v-if="meetingKind === 'plan'">
          <el-form-item label="任务名称">
            <el-input v-model="meetingForm.title" :disabled="meetingForm.has_children" />
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="meetingForm.status" :disabled="meetingForm.has_children" style="width:100%">
              <el-option v-for="o in meetingStatusOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="负责人">
            <el-select :model-value="meetingForm.owner_code" :disabled="meetingForm.has_children" filterable clearable
              style="width:100%" placeholder="请选择人员" @change="syncMeetingOwner">
              <el-option v-for="o in meetingOwnerOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="完成时间">
            <el-date-picker v-model="meetingForm.end_date" type="date" value-format="YYYY-MM-DD"
              :disabled="meetingForm.has_children" style="width:100%" />
          </el-form-item>
        </template>
        <template v-else-if="meetingKind === 'issue'">
          <el-form-item label="需求描述"><el-input v-model="meetingForm.desc" type="textarea" :rows="3" /></el-form-item>
          <el-form-item label="优先级">
            <el-select v-model="meetingForm.priority" style="width:100%">
              <el-option v-for="o in meetingPriorityOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="meetingForm.status" filterable allow-create style="width:100%">
              <el-option v-for="o in meetingStatusOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="负责人">
            <el-select :model-value="meetingForm.owner_code" filterable clearable style="width:100%"
              placeholder="请选择人员" @change="syncMeetingOwner">
              <el-option v-for="o in meetingOwnerOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item label="待办内容"><el-input v-model="meetingForm.text" type="textarea" :rows="3" /></el-form-item>
          <el-form-item label="优先级">
            <el-select v-model="meetingForm.priority" style="width:100%">
              <el-option v-for="o in meetingPriorityOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="截止">
            <el-date-picker v-model="meetingForm.due" type="date" value-format="YYYY-MM-DD" style="width:100%" />
          </el-form-item>
          <el-form-item label="负责人">
            <el-select :model-value="meetingForm.owner_code" filterable clearable style="width:100%"
              placeholder="请选择人员" @change="syncMeetingOwner">
              <el-option v-for="o in meetingOwnerOptions" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="已完成"><el-switch v-model="meetingForm.done" /></el-form-item>
        </template>
        <el-form-item label="会议看板">
          <el-switch v-model="meetingForm.meeting_board" active-text="是" inactive-text="否" />
        </el-form-item>
        <div v-if="meetingKind === 'plan' && meetingForm.has_children" class="form-hint">
          有下级的任务由下级汇总，此处仅可调整会议看板标记。
        </div>
      </el-form>
      <template #footer>
        <el-button @click="meetingDialog = false">取消</el-button>
        <el-button type="primary" :loading="meetingSaving" @click="saveMeetingEdit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.home { padding: 0 20px 30px; }
.topbar { display: flex; justify-content: space-between; align-items: center; padding: 16px 0; }
.brand { font-size: 18px; font-weight: 600; }
.nav { display: flex; gap: 8px; align-items: center; }
.stat-tabs { margin-bottom: 16px; }
.stat-section { margin-bottom: 0; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 12px; }
.kpi { background: var(--el-bg-color); border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 14px 16px; transition: box-shadow .2s; }
.kpi.clickable { cursor: pointer; }
.kpi.clickable:hover { box-shadow: var(--el-box-shadow-light); }
.kpi .num { font-size: 26px; font-weight: 700; color: var(--el-color-primary); }
.kpi.danger .num { color: var(--el-color-danger); }
.kpi .lbl { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.block { margin-bottom: 12px; }
.filter-bar .filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.filter-lbl { font-size: 13px; color: var(--el-text-color-regular); }
.filter-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.form-hint { font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.4; }
.dist-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 4px 0; }
.tag-lbl { font-size: 12px; color: var(--el-text-color-secondary); width: 44px; }
.chip { cursor: pointer; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 12px; }
.hd { display: flex; justify-content: space-between; align-items: center; }
.empty { color: var(--el-text-color-disabled); font-size: 13px; padding: 12px 0; }
.alert-tabs :deep(.el-tabs__header) { margin-bottom: 6px; }
.alert-item { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.alert-text { flex: 1; font-size: 13px; line-height: 1.5; }
.alert-view { flex: none; margin-left: auto; }
.notice-tabs :deep(.el-tabs__header) { margin-bottom: 6px; }
.notice-item { display: flex; justify-content: space-between; gap: 8px; padding: 8px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.notice-title { font-size: 14px; font-weight: 500; }
.notice-meta { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; }
.notice-content { font-size: 13px; margin-top: 4px; color: var(--el-text-color-regular); }
.notice-ops { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
.notice-history { margin-top: 8px; border-top: 1px solid var(--el-border-color-lighter); }
.todo-item { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px dashed var(--el-border-color-lighter); }
.todo-item.done .todo-text, .todo-text.done { text-decoration: line-through; color: var(--el-text-color-disabled); }
.todo-main { flex: 1; }
.todo-text { font-size: 13px; }
.todo-meta { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; }
.todo-meta .el-tag { margin-right: 4px; }
.todo-ops { white-space: nowrap; }
.todo-source-dot { width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: var(--el-color-primary); flex: none; }
.todo-tabs :deep(.el-tabs__header) { margin-bottom: 6px; }
.meeting-tabs :deep(.el-tabs__header) { margin-bottom: 6px; }
</style>
