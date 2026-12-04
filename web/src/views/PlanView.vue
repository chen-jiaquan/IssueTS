<script setup>
// 项目计划：Excel 式清单（批量新增 / 行内编辑 / 双击卡片编辑）+ 甘特条 + 工作日历
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Warning, WarningFilled } from '@element-plus/icons-vue'
import BackHome from '@/components/BackHome.vue'
import TrackRecords from '@/components/TrackRecords.vue'
import { useAuthStore } from '@/store/auth'
import http, { saveBlob } from '@/api/http'
import {
  listPlans, deletePlan, batchSavePlans, planLogs,
  importPlans, planImportFields as fetchPlanImportFields, readPlanImportHeaders, exportPlans,
  listCalendars,
  getPlanColumnSettings, savePlanColumnSettings,
  listPlanVersions, comparePlanVersions, changePlanVersion, savePlanVersion, refreshPlanVersion, cancelPlanVersion, deletePlanVersions,
} from '@/api/projectPlans'
import {
  buildCalendarMaps, calendarFor, calendarDateKey, hoursPerDayFor, calcCalendarMetrics,
} from '@/utils/workCalendar'
import {
  mergePersonnel, mergeProjects, personnelCodeOf, personnelCodes,
  personnelCodesOf, personnelNameOf, personnelNamesOf, personnelOptionsFor, personnelOptionsWith,
} from '@/utils/personnelLinks'

const auth = useAuthStore()
const canPlan = (code) => auth.has(code) && auth.hasButton(code)
const route = useRoute()
const router = useRouter()
const filter = reactive({ projects: [], project: '' })
watch(filter.projects, (codes) => {
  if (!auth.isSystemAdmin && !codes.length && auth.defaultProjects.length) filter.projects = [...auth.defaultProjects]
})
// filter.projects 为多选过滤条件；filter.project 保留首选项目，供新增行等单项目语义使用。
watch(() => filter.projects, (codes) => { filter.project = codes[0] || '' })
const projectMeta = ref([])
const statusOptions = ref([])
const personnelMeta = ref([])
const personKeys = ['owner', 'assistant1', 'assistant2']
const multiPersonKeys = ['assistant1', 'assistant2']
const codeFieldOf = (key) => (multiPersonKeys.includes(key) ? `${key}_codes` : `${key}_code`)
const personOptionsFor = (project) => personnelOptionsFor(project, personnelMeta.value, projectMeta.value)
const personCodeOf = (name, project) => personnelCodeOf(name, project, personnelMeta.value, projectMeta.value)
const personNameOf = (code, fallback = '') => personnelNameOf(code, personnelMeta.value, fallback)
const personList = (v) => [...new Set(
  (Array.isArray(v) ? v : String(v || '').split(/[,，、]/)).map((s) => String(s || '').trim()).filter(Boolean),
)]
const codeList = (v) => personnelCodes(v)
const planCodeKeys = ['owner_code', 'assistant1_codes', 'assistant2_codes']
const planCodeLabel = (row, key) => codeList(row?.[key]).join('、') || '—'
const personLabel = (v) => personList(v).join('、') || '—'
const namesFromCodes = (codes, fallback = []) => personnelNamesOf(codes, personnelMeta.value, fallback)
function personOptionsWith(value, project, fallback = []) {
  return personnelOptionsWith(value, project, personnelMeta.value, projectMeta.value, fallback)
}
// 行内编辑：优先用编码字段，旧数据按姓名+项目公司解析
function personCodesOf(row, key) {
  if (key === 'owner') {
    const code = row.owner_code || personCodeOf(row.owner, row.project)
    return code ? [code] : []
  }
  const codes = codeList(row[`${key}_codes`])
  return codes.length ? codes : personnelCodesOf(row[key], row.project, personnelMeta.value, projectMeta.value)
}
const rowPersonOptions = (row, key) => personOptionsWith(personCodesOf(row, key), row.project, row[key])
const plans = ref([])
const rows = ref([])
const selection = ref([])
const leftTable = ref(null)
const locateWbs = ref('')
const locateId = ref('')
const ganttScroll = ref(null)
const planGrid = ref(null)
const gridHeight = ref(520)
const leftPaneWidth = ref(760)
const ganttVisible = ref(false)
const tableVisible = ref(true)
watch([ganttVisible, tableVisible], () => nextTick(relayoutTable))
function toggleGantt() {
  ganttVisible.value = !ganttVisible.value
  if (!ganttVisible.value && !tableVisible.value) tableVisible.value = true
}
function toggleTable() {
  tableVisible.value = !tableVisible.value
  if (!tableVisible.value) ganttVisible.value = true
}
// 参考问题跟踪：'' 不锁定 / 'header' 仅锁定表头 / 'both' 表头+前 3 个数据列固定（偏好存本地）
const lockMode = ref(localStorage.getItem('plan_lock_mode') ?? 'both')
const leftFixed = computed(() => (lockMode.value === 'both' ? 'left' : undefined))
const FIXED_DATA_COLS = 3
const colFixed = (i) => (lockMode.value === 'both' && i < FIXED_DATA_COLS ? 'left' : undefined)
function setPlanLockMode(val) {
  localStorage.setItem('plan_lock_mode', val ?? '')
  nextTick(() => { bindColumnDrag(); relayoutTable() })
}
const dragging = ref(false)
const loading = ref(false)
const saving = ref(false)
const planCustomFields = ref([]) // 所属类型为“项目计划”的自定义字段
const planRequired = ref([]) // 项目计划必填字段（问题跟踪/项目计划分别配置）
// 列配置：顺序/显隐/筛选/排序统一由此驱动
const COL_DEFS = [
  { key: 'project_name', label: '项目名称', width: 130, field: 'project_name' },
  { key: 'wbs', label: 'WBS', width: 86, field: 'wbs', sortable: true },
  { key: 'category', label: '分类', width: 132, field: 'category' },
  { key: 'is_leaf', label: '是否末级任务', width: 120, field: 'is_leaf' },
  { key: 'parent_id', label: '上级任务', width: 170, field: 'parent_id' },
  { key: 'title', label: '任务名称', minWidth: 250, field: 'title' },
  { key: 'owner', label: '负责人', width: 116, field: 'owner' },
  { key: 'owner_code', label: '负责人编码', width: 126, field: 'owner_code' },
  { key: 'assistant1', label: '配合人1', width: 116, field: 'assistant1' },
  { key: 'assistant1_codes', label: '配合人1编码', width: 140, field: 'assistant1_codes' },
  { key: 'assistant2', label: '配合人2', width: 116, field: 'assistant2' },
  { key: 'assistant2_codes', label: '配合人2编码', width: 140, field: 'assistant2_codes' },
  { key: 'start_date', label: '开始时间', width: 130, field: 'start_date' },
  { key: 'end_date', label: '完成时间', width: 130, field: 'end_date' },
  { key: 'predecessor', label: '前置任务', width: 180, field: 'predecessor' },
  { key: 'actual_start_date', label: '实际开始', width: 130, field: 'actual_start_date' },
  { key: 'actual_end_date', label: '实际完成', width: 130, field: 'actual_end_date' },
  { key: 'actual_hours', label: '实际工时', width: 100, field: 'actual_hours' },
  { key: 'adjusted_hours', label: '调整工时', width: 100, field: 'adjusted_hours' },
  { key: 'completion_rate', label: '完成比例', width: 120, field: 'completion_rate' },
  { key: 'status', label: '状态', width: 106, field: 'status' },
  { key: 'meeting_board', label: '会议看板', width: 110, field: 'meeting_board' },
  { key: 'note', label: '备注', minWidth: 160, field: 'note' },
  { key: 'track', label: '跟踪记录', width: 180, field: 'track' },
  { key: 'seq_no', label: '序号', width: 96, field: 'seq_no' },
  { key: 'logs', label: '修改日志', width: 96, field: 'logs' },
  { key: 'project', label: '项目', width: 130, field: 'project' },
  { key: 'hours', label: '工时', width: 90, field: 'hours' },
  { key: 'man_days', label: '人天', width: 90, field: 'man_days' },
  { key: 'day_rate', label: '人天单价', width: 110, field: 'day_rate' },
  { key: 'planned_amount', label: '计划金额', width: 120, field: 'planned_amount' },
  { key: 'actual_amount', label: '实际金额', width: 120, field: 'actual_amount' },
]
const HIDDEN_COLUMNS = ['project', 'hours', 'day_rate', 'planned_amount', 'actual_amount']
const allColumnDefs = () => [
  ...COL_DEFS.filter((c) => c.key !== 'logs'),
  ...planCustomFields.value.map((f) => ({
    key: f.key, label: f.label, width: 140, field: f.key, custom: true,
  })),
  ...COL_DEFS.filter((c) => c.key === 'logs'),
]
const columns = ref(allColumnDefs().map((c) => ({ ...c, visible: !HIDDEN_COLUMNS.includes(c.key) })))
// 列顺序按用户隔离存本地：拖拽只影响本人，换账号不会串顺序；“恢复默认排序”回到系统预置顺序
const columnOrderKey = computed(() => `plan_column_order:${auth.user?.id || 'anon'}`)
const columnOrder = ref([])
function readColumnOrder() {
  try { return JSON.parse(localStorage.getItem(columnOrderKey.value) || '[]') } catch { return [] }
}
function saveColumnOrder(order) {
  columnOrder.value = order
  localStorage.setItem(columnOrderKey.value, JSON.stringify(order))
}
function applyColumnOrder() {
  const order = columnOrder.value
  if (!order.length) return
  const rank = (k) => { const i = order.indexOf(k); return i < 0 ? order.length : i }
  columns.value.sort((a, b) => rank(a.key) - rank(b.key))
}
function loadUserColumnOrder() {
  columnOrder.value = readColumnOrder()
  const visible = new Map(columns.value.map((c) => [c.key, c.visible]))
  columns.value = allColumnDefs().map((c) => ({ ...c, visible: visible.get(c.key) ?? c.visible }))
  applyColumnOrder()
  nextTick(bindColumnDrag)
}
function resetColumnOrder() {
  const visible = new Map(columns.value.map((c) => [c.key, c.visible]))
  columns.value = allColumnDefs().map((c) => ({ ...c, visible: visible.get(c.key) ?? c.visible }))
  saveColumnOrder([])
  localStorage.removeItem(columnOrderKey.value)
  nextTick(bindColumnDrag)
  ElMessage.success('列顺序已恢复默认')
}
function applyPlanCustomFields(list) {
  planCustomFields.value = list || []
  const visible = new Map(columns.value.map((c) => [c.key, c.visible]))
  columns.value = allColumnDefs().map((c) => ({
    ...c, visible: visible.get(c.key) ?? (c.custom ? true : !HIDDEN_COLUMNS.includes(c.key)),
  }))
  applyColumnOrder()
  nextTick(bindColumnDrag)
}
loadUserColumnOrder()
watch(() => auth.user?.id, loadUserColumnOrder)
const visibleColumns = computed(() => columns.value.filter((c) => c.visible))
const columnSettingDialog = ref(false)
const shownColumnKeys = computed({
  get: () => columns.value.filter((c) => c.visible).map((c) => c.key),
  set: (keys) => columns.value.forEach((c) => { c.visible = keys.includes(c.key) }),
})
const columnSettingSaving = ref(false)
const columnSettingsProject = computed(() => filter.projects.length === 1 ? filter.projects[0] : '__ALL__')
function applyColumnVisibility(keys) {
  const visible = new Set(keys || [])
  // 新增的会议看板列对已有列设置用户也默认可见
  visible.add('meeting_board')
  columns.value.forEach((c) => { c.visible = visible.has(c.key) })
}
async function loadColumnSettings() {
  try {
    const settings = await getPlanColumnSettings(columnSettingsProject.value)
    if (settings) applyColumnVisibility(settings.visible_keys)
  } catch { /* 读取失败时保留当前列设置 */ }
}
async function saveColumnSettingsNow() {
  columnSettingSaving.value = true
  try {
    await savePlanColumnSettings(columnSettingsProject.value, shownColumnKeys.value)
    ElMessage.success('列设置已保存，下次打开该项目自动生效')
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    columnSettingSaving.value = false
  }
}
const dragColKey = ref('')
function projectName(code) {
  const meta = projectMeta.value.find((p) => p.code === code)
  return meta?.name || code || ''
}
function fieldValue(row, key) {
  switch (key) {
    case 'project_name': return projectName(row.project)
    case 'title': return shortTaskTitle(row.title)
    case 'parent_id': return parentLabel(row)
    case 'is_leaf': return row.has_children ? '否' : '是'
    case 'predecessor': return predecessorLabel(row)
    case 'status': return statusLabel(row.status)
    case 'meeting_board': return row.meeting_board ? '是' : '否'
    case 'track': return lastTrack(row)?.date || ''
    case 'logs': return `日志${row.logs_count || 0}`
    default: {
      const custom = row.custom_fields
      if (custom && Object.prototype.hasOwnProperty.call(custom, key)) return custom[key]
      return row[key] ?? ''
    }
  }
}
const customFieldDef = (key) => planCustomFields.value.find((f) => f.key === key)
const customValue = (row, key) => (row?.custom_fields && Object.prototype.hasOwnProperty.call(row.custom_fields, key)
  ? row.custom_fields[key] : '')
function ensureCustomFields(row) {
  if (!row.custom_fields || typeof row.custom_fields !== 'object' || Array.isArray(row.custom_fields)) {
    row.custom_fields = { ...(row.custom_fields || {}) }
  }
}
const planFieldLabel = (key) => columns.value.find((c) => c.key === key)?.label
  || customFieldDef(key)?.label || key
const EMPTY_FILTER_VALUE = '__EMPTY__'
const isBlankFilterValue = (v) => v === null || v === undefined || v === '' || v === '—'
const columnFilters = computed(() => {
  const out = {}
  for (const col of columns.value) {
    const set = new Set()
    let hasBlank = false
    for (const row of rows.value) {
      const v = fieldValue(row, col.field)
      if (isBlankFilterValue(v)) hasBlank = true
      else set.add(String(v))
    }
    const items = [...set].slice(0, 200).sort().map((v) => ({ text: v, value: v }))
    if (hasBlank) items.push({ text: '（空）', value: EMPTY_FILTER_VALUE })
    out[col.key] = items
  }
  return out
})
const activeFilters = reactive({})
const overdueOnly = ref(false)
const titleKeyword = ref('')
// 0 表示全部展开；N 表示只显示到第 N 级 WBS
const expandLevel = ref(0)
const maxDepth = computed(() => Math.max(1, ...rows.value.map((r) => Number(r.depth || 0) + 1)))
function isLevelHidden(row) { return expandLevel.value > 0 && Number(row.depth || 0) + 1 > expandLevel.value }
function isCollapsedParent(row) {
  return expandLevel.value > 0 && !!row.has_children && Number(row.depth || 0) + 1 === expandLevel.value
}
function expandNextLevel(row) { expandLevel.value = Math.min(maxDepth.value, Number(row.depth || 0) + 2) }
function onExpandLevelChange() {
  selection.value = selection.value.filter((r) => !isLevelHidden(r))
}
const OVERDUE_DONE_STATUSES = new Set(['已解决', '关闭'])
const isPlanOverdue = (row) => {
  const end = String(row?.end_date || '')
  const status = String(row?.status || '').trim()
  return !!end && end < todayStr() && !OVERDUE_DONE_STATUSES.has(status)
}
function rowMatchesFilters(row) {
  if (overdueOnly.value && !isPlanOverdue(row)) return false
  for (const [key, values] of Object.entries(activeFilters)) {
    if (!Array.isArray(values) || !values.length) continue
    const col = columns.value.find((c) => c.key === key)
    if (!col) continue
    const raw = fieldValue(row, col.field)
    if (key === 'title') {
      const cell = String(raw ?? '').toLowerCase()
      if (!values.some((v) => cell.includes(String(v).toLowerCase()))) return false
    } else if (!values.some((v) => (
      v === EMPTY_FILTER_VALUE ? isBlankFilterValue(raw) : String(raw ?? '') === String(v)
    ))) return false
  }
  return true
}
const filteredRows = computed(() => rows.value.filter((r) => rowMatchesFilters(r) && !isLevelHidden(r)))
function applyTitleFilter() {
  const keyword = String(titleKeyword.value || '').trim()
  if (keyword) activeFilters.title = [keyword]
  else delete activeFilters.title
}
function noopFilter() { return true }
function applyQueryFilters(q) {
  for (const key of ['status', 'category']) {
    const v = String(q[key] || '').trim()
    if (v) activeFilters[key] = [v]
    else delete activeFilters[key]
  }
  // 首页逾期 KPI 下钻：后端列表无 overdue 参数，按完成时间与状态在前端过滤。
  overdueOnly.value = String(q.overdue || '') === '1'
}
function onFilterChange(filters) {
  for (const key of Object.keys(activeFilters)) if (key !== 'title') delete activeFilters[key]
  const columnsById = new Map()
  for (const th of document.querySelectorAll('.plan-table .el-table__header-wrapper th')) {
    const id = [...th.classList].find((c) => c.startsWith('el-table_') && c.includes('_column_'))
    const key = [...th.classList].find((c) => c.startsWith('col-'))?.slice(4)
    if (id && key) columnsById.set(id, key)
  }
  for (const [id, values] of Object.entries(filters || {})) {
    const key = columnsById.get(id)
    if (key && Array.isArray(values) && values.length) activeFilters[key] = values
  }
}
function clearTableFilters() {
  titleKeyword.value = ''
  overdueOnly.value = false
  for (const key of Object.keys(activeFilters)) delete activeFilters[key]
  nextTick(() => leftTable.value?.clearFilter?.())
}
function compareWbs(a, b) {
  const pa = String(a.wbs || '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b.wbs || '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}
function reorderColumn(target) {
  const from = columns.value.findIndex((c) => c.key === dragColKey.value)
  const to = columns.value.findIndex((c) => c.key === target)
  if (from < 0 || to < 0 || from === to) return
  const [moved] = columns.value.splice(from, 1)
  columns.value.splice(to, 0, moved)
  saveColumnOrder(columns.value.map((c) => c.key))
  dragColKey.value = ''
  nextTick(bindColumnDrag)
}
const columnResize = ref(null)
function onColumnResizeMove(e) {
  const state = columnResize.value
  if (!state) return
  const col = columns.value.find((c) => c.key === state.key)
  if (!col) return
  col.width = Math.max(state.minWidth, Math.min(1200, state.startWidth + e.clientX - state.startX))
  relayoutTable()
}
function stopColumnResize() {
  if (!columnResize.value) return
  columnResize.value = null
  window.removeEventListener('pointermove', onColumnResizeMove)
  window.removeEventListener('pointerup', stopColumnResize)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}
function startColumnResize(e, key) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const th = e.currentTarget?.closest('th')
  const startWidth = th?.getBoundingClientRect().width || 120
  const col = columns.value.find((c) => c.key === key)
  if (!col) return
  columnResize.value = {
    key,
    startX: e.clientX,
    startWidth,
    minWidth: Math.max(64, Number(col.minWidth) || 0),
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onColumnResizeMove)
  window.addEventListener('pointerup', stopColumnResize)
}
function resetColumnWidth(key) {
  const def = COL_DEFS.find((c) => c.key === key)
  const col = columns.value.find((c) => c.key === key)
  if (!def || !col) return
  col.width = def.width || def.minWidth || 160
  relayoutTable()
}
function bindColumnResize(th, key) {
  let handle = th.querySelector('.col-resize-handle')
  if (!handle) {
    handle = document.createElement('div')
    handle.className = 'col-resize-handle'
    th.appendChild(handle)
  }
  handle.dataset.col = key
  handle.draggable = false
  handle.title = '拖拽调整列宽，双击恢复默认宽度'
  handle.onpointerdown = (e) => startColumnResize(e, key)
  handle.ondblclick = (e) => { e.stopPropagation(); resetColumnWidth(key) }
}
function bindColumnDrag() {
  nextTick(() => {
    const ths = [...(leftTable.value?.$el?.querySelectorAll('.el-table__header-wrapper th') || [])]
      .filter((th) => !th.closest('.el-table__fixed'))
    ths.forEach((th) => {
      const match = th.className.match(/col-([a-z0-9_]+)/)
      if (!match) return
      const key = match[1]
      th.draggable = true
      th.title = '拖拽调整列顺序'
      th.ondragstart = (e) => {
        if (e.target?.classList?.contains('col-resize-handle')) return e.preventDefault()
        dragColKey.value = key
        e.dataTransfer.effectAllowed = 'move'
      }
      th.ondragover = (e) => e.preventDefault()
      th.ondrop = (e) => { e.preventDefault(); reorderColumn(key) }
      bindColumnResize(th, key)
    })
  })
}
watch(columns, bindColumnDrag, { deep: true })
const editingCell = ref('')
// 系统计算字段与由 V55 固定为只读的字段，默认灰显且不可编辑。
const READONLY_PLAN_FIELDS = new Set([
  'project_name', 'wbs', 'is_leaf', 'hours', 'man_days', 'actual_hours',
  'completion_rate', 'planned_amount', 'actual_amount', 'track', 'logs',
])
const canEditPlanField = (field) => canPlan('PLAN_SAVE') && !READONLY_PLAN_FIELDS.has(field) && auth.canEditField('plan', field)
const LOCKED_DATE_STATUSES = new Set(['关闭', '已解决'])
const isPlanDateLocked = (value) => LOCKED_DATE_STATUSES.has(String(value || '').trim())
const cellEditable = (row, field) => {
  if (!canEditPlanField(field) || row.has_children) return false
  if (['start_date', 'end_date'].includes(field) && isPlanDateLocked(row.status)) return false
  return true
}
const planCellClass = (row, field) => (cellEditable(row, field) ? '' : 'cell-readonly')
const tableCellClass = ({ row, column }) => {
  const key = columns.value.find((c) => c.field === column.property)?.key || column.property
  return planCellClass(row, key)
}
const titleDrafts = reactive({})
const dialog = ref(false)
const editing = ref(null)
const tmpSeq = ref(1)
const form = reactive({
  project: '', parent_id: '', seq_no: '', parentReady: true, title: '', category: '', status: '未开始',
  owner: '', owner_code: '', assistant1: [], assistant1_codes: [], assistant2: [], assistant2_codes: [],
  start_date: '', end_date: '', actual_start_date: '', actual_end_date: '', completion_rate: 0,
  adjusted_hours: 0, hours: 0, man_days: 0, day_rate: 0, planned_amount: 0, actual_amount: 0,
  sort: 0, note: '', predecessor: [], track: [], custom_fields: {}, meeting_board: false,
})
const logDialog = ref(false)
const logList = ref([])
const logTitle = ref('')
const calendars = ref([])
const calendarMaps = computed(() => buildCalendarMaps(calendars.value))

// ---------- Excel 导入/导出 ----------
const exportBusy = ref(false)
const planImportDialog = ref(false)
const planImportBusy = ref(false)
const planImportFile = ref(null)
const planImportFieldsList = ref([])
const planImportHeaders = ref([])
const planImportMapping = reactive({})
const planImportResult = ref(null)

// ---------- 项目计划版本 ----------
const versionOptions = ref([])
const currentVersion = ref(null)
const selectedVersions = ref([])
const versionChangeDialog = ref(false)
const selectedSourceVersion = ref(null)
const versionBusy = ref(false)
const versionCanceling = ref(false)
const versionDeleting = ref(false)
const comparison = ref(null)
const compareLoading = ref(false)
const isDraftVersion = computed(() => currentVersion.value?.status === 'draft')
const hasVisiblePlans = computed(() => plans.value.length > 0)
// 清单已清空时不再展示版本号，避免选中后仍看不到任何版本数据。
const activeVersionOptions = computed(() => hasVisiblePlans.value
  ? versionOptions.value.filter((v) => v.status === 'active')
  : [])

const projectOptions = computed(() => projectMeta.value.map((p) => ({ value: p.code, label: p.name || p.code })))
const parseProjectCodes = (v) => [...new Set(String(v || '').split(',').map((s) => s.trim()).filter(Boolean))]
function defaultProjectCode() {
  const codes = new Set(projectMeta.value.map((p) => p.code))
  return auth.defaultProject && codes.has(auth.defaultProject) ? auth.defaultProject : ''
}
const statusLabel = (v) => statusOptions.value.find((o) => o.value === v)?.label || v || '—'
const statusTagStyle = (v) => {
  const color = statusOptions.value.find((o) => o.value === v)?.color
  return color && /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(color)
    ? { backgroundColor: color, borderColor: color, color: '#fff' } : {}
}
function syncStatusByActual(row) {
  if (row.actual_end_date) row.status = '已解决'
  else if (row.actual_start_date) row.status = '进行中'
  else row.status = '未开始'
}
watch(() => [form.actual_start_date, form.actual_end_date], () => syncStatusByActual(form))
const rowById = computed(() => Object.fromEntries(rows.value.map((r) => [r.id, r])))
const NAME_SEP = ' / '
const PARENT_SEP = '｜'
function parentName(parentId) {
  const parent = parentId ? rowById.value[parentId] : null
  return parent ? String(parent.title || '').trim() : ''
}
function withParentPrefix(title, parentId) {
  const prefix = parentName(parentId)
  const clean = String(title || '').trim()
  if (!prefix) return clean
  const full = `${prefix}${NAME_SEP}`
  if (clean.startsWith(full) || clean === full.trimEnd()) return clean
  return `${full}${clean}`
}
function shortTaskTitle(title) {
  const parts = String(title || '').split(NAME_SEP).map((x) => x.trim()).filter(Boolean)
  return parts.at(-1) || String(title || '').trim()
}
function pathLabel(title) {
  return String(title || '').split(NAME_SEP).map((x) => x.trim()).filter(Boolean).join(PARENT_SEP)
}
function optionLabel(row) {
  return pathLabel(row.title)
}
function hasTaskName(row) {
  const title = String(row.title || '').trim()
  return !!title && title !== withParentPrefix('', row.parent_id).trim()
}
const parentLabel = (row) => {
  if (!row.parent_id) return ''
  const parent = rowById.value[row.parent_id]
  return parent ? optionLabel(parent) : row.parent_id
}
function setRowParent(row, value) {
  row.parent_id = value === '__root__' ? null : value
  row.parentReady = true
  row._dirty = true
}
function commitParent(row, value) {
  setRowParent(row, value)
  editingCell.value = `${row.id}:title`
}
const rowOptions = computed(() => rows.value.map((r) => ({ value: r.id, label: optionLabel(r) })))
const predecessorLabel = (row) => (row.predecessor || []).map((id) => {
  const r = rowById.value[id]
  return r ? optionLabel(r) : id
}).join('、')
const lastTrack = (row) => (row.track || []).at(-1) || null
const fmtTime = (t) => String(t).slice(0, 19).replace('T', ' ')
async function openLogs(row) {
  try {
    logTitle.value = `任务「${row.title}」修改日志`
    logList.value = await planLogs(row.id)
    logDialog.value = true
  } catch (e) { ElMessage.error(e.message) }
}
const isDesc = (candidateId, ancestorId) => {
  if (!ancestorId) return false
  let cur = rowById.value[candidateId]
  const seen = new Set()
  while (cur?.parent_id && !seen.has(cur.id)) {
    if (cur.parent_id === ancestorId) return true
    seen.add(cur.id)
    cur = rowById.value[cur.parent_id]
  }
  return false
}
const parentOptions = computed(() => rows.value.filter((p) =>
  p.project === form.project && p.id !== editing.value?.id && !isDesc(p.id, editing.value?.id)))
const hasDirty = computed(() => rows.value.some((r) => r._dirty))
const isEmptyDraft = (r) => !!r._new && !hasTaskName(r) && !r.category && !r.owner
  && !r.start_date && !r.end_date && !(r.predecessor || []).length && !String(r.note || '').trim()
const emptyDraftCount = computed(() => rows.value.filter(isEmptyDraft).length)
const rolledUp = computed(() => !!editing.value?.has_children)
const autoCalc = computed(() => !!(form.start_date && form.end_date))
const leafPlans = computed(() => plans.value.filter((p) => !p.has_children))
// 汇总卡片一律取末级任务累加，避免依赖中间汇总行或漏掉无上级的末级行
const totalHours = computed(() => leafPlans.value.reduce((sum, p) => sum + Number(p.hours || 0), 0))
const totalManDays = computed(() => leafPlans.value.reduce((sum, p) => sum + Number(p.man_days || 0), 0))
const totalActualHours = computed(() => leafPlans.value.reduce(
  (sum, p) => sum + actualHoursOf(p) + adjustedHoursOf(p), 0))
const totalActualManDays = computed(() => Math.round((totalActualHours.value / 8) * 100) / 100)
const editingRowId = computed(() => (editingCell.value ? editingCell.value.split(':')[0] : ''))
const rowClass = ({ row }) => {
  const classes = []
  if (row.has_children) classes.push('summary-row')
  if (row._dirty) classes.push('dirty-row')
  if (selection.value.some((s) => s.id === row.id)) classes.push('selected-row')
  if (editingRowId.value === row.id) classes.push('editing-row')
  if ((locateId.value && row.id === locateId.value) || (locateWbs.value && row.wbs === locateWbs.value)) classes.push('locate-row')
  return classes.join(' ')
}

// 从待办清单跳转：全展开后按 WBS 定位并高亮目标行
async function locatePlanRow() {
  const wbs = String(route.query.wbs || '')
  const id = String(route.query.id || '')
  if (!wbs && !id) return
  expandLevel.value = 0
  locateWbs.value = wbs
  locateId.value = id
  await nextTick()
  leftTable.value?.$el?.querySelector('.locate-row')?.scrollIntoView({ block: 'center' })
  setTimeout(() => { locateWbs.value = ''; locateId.value = '' }, 8000)
}

let syncingScroll = false
function onLeftScroll({ scrollTop }) {
  if (syncingScroll || !ganttScroll.value) return
  syncingScroll = true
  ganttScroll.value.scrollTop = scrollTop || 0
  requestAnimationFrame(() => { syncingScroll = false })
}
function onGanttScroll() {
  if (syncingScroll || !leftTable.value) return
  const wrap = leftTable.value.bodyWrapper || leftTable.value.$el?.querySelector('.el-scrollbar__wrap')
  if (!wrap) return
  syncingScroll = true
  wrap.scrollTop = ganttScroll.value.scrollTop
  requestAnimationFrame(() => { syncingScroll = false })
}
const MIN_LEFT_WIDTH = 520
const MIN_RIGHT_WIDTH = 300
function clampLeftWidth(width) {
  const total = planGrid.value?.clientWidth || 1200
  return Math.max(MIN_LEFT_WIDTH, Math.min(width, Math.max(MIN_LEFT_WIDTH, total - MIN_RIGHT_WIDTH)))
}
function relayoutTable() {
  requestAnimationFrame(() => leftTable.value?.doLayout?.())
}
function onResizeMove(e) {
  if (!dragging.value || !planGrid.value) return
  const rect = planGrid.value.getBoundingClientRect()
  leftPaneWidth.value = clampLeftWidth(e.clientX - rect.left)
  relayoutTable()
}
function stopResize() {
  if (!dragging.value) return
  dragging.value = false
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}
function startResize(e) {
  if (e.button !== 0) return
  e.preventDefault()
  dragging.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
}
function resetResize() {
  const total = planGrid.value?.clientWidth || 1200
  leftPaneWidth.value = clampLeftWidth(Math.round(total * 0.6))
  relayoutTable()
}
function updateGridHeight() {
  gridHeight.value = Math.max(360, Math.min(720, window.innerHeight - 300))
  if (planGrid.value) leftPaneWidth.value = clampLeftWidth(leftPaneWidth.value)
}

// 与后端口径一致：按任务所属项目解析日历，未配置时回退全局日历。
function calcMetrics(start, end, project = '') {
  return calcCalendarMetrics(start, end, calendarMaps.value, project)
}
function applyCalc() {
  if (!autoCalc.value) {
    form.man_days = 0
    form.planned_amount = plannedAmountOf(form)
    return
  }
  const m = calcMetrics(form.start_date, form.end_date, form.project)
  form.hours = m.hours
  form.man_days = m.manDays
  form.planned_amount = plannedAmountOf(form)
  form.actual_amount = actualAmountOf(form)
}
watch(() => [form.start_date, form.end_date, form.project], applyCalc)
watch(() => form.parent_id, (val) => { form.parentReady = !!val })

function todayStr() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
// 实际工时：实际开始 ~（实际完成或今天），按工作日历逐日累计
function calcActualHours(start, end, project = '') {
  if (!start) return 0
  const last = end || todayStr()
  return last < start ? 0 : calcMetrics(start, last, project).hours
}
const childRows = (id) => rows.value.filter((r) => r.parent_id === id)
function actualHoursOf(row, seen = new Set()) {
  if (!row || seen.has(row.id)) return 0
  seen.add(row.id)
  if (row.has_children) return childRows(row.id).reduce((sum, k) => sum + actualHoursOf(k, seen), 0)
  return calcActualHours(row.actual_start_date, row.actual_end_date, row.project)
}
function adjustedHoursOf(row, seen = new Set()) {
  if (!row || seen.has(row.id)) return 0
  seen.add(row.id)
  if (row.has_children) return childRows(row.id).reduce((sum, k) => sum + adjustedHoursOf(k, seen), 0)
  return Number(row.adjusted_hours || 0)
}
function completionOf(row) {
  const total = Number(row?.hours || 0)
  const used = actualHoursOf(row) + adjustedHoursOf(row)
  const raw = total > 0 ? (used / total) * 100 : 0
  const rate = Math.round(raw * 100) / 100
  return { rate: Math.min(100, rate), over: raw > 100 + 1e-9, raw: rate }
}
const fmtHours = (v) => (Math.round(Number(v || 0) * 100) / 100)
  .toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const roundMoney = (v) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100
const plannedAmountOf = (row) => roundMoney(Number(row?.day_rate || 0) * Number(row?.man_days || 0))
function actualAmountOf(row) {
  const date = String(row?.actual_start_date || todayStr())
  const hoursPerDay = hoursPerDayFor(date, calendarMaps.value, row?.project)
  const hours = roundMoney(actualHoursOf(row) + adjustedHoursOf(row))
  const manDays = hoursPerDay > 0 ? hours / hoursPerDay : 0
  return roundMoney(Number(row?.day_rate || 0) * manDays)
}
const fmtMoney = (v) => Number(v || 0).toLocaleString('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})
const fmtPct = (v) => `${Math.round(Number(v || 0) * 10) / 10}%`

// 表格合计行：按当前筛选后的末级任务汇总数值/金额列，不受层级折叠影响
const SUMMARY_FIELDS = new Set([
  'hours', 'man_days', 'actual_hours', 'adjusted_hours', 'planned_amount', 'actual_amount',
])
const summaryLeafRows = computed(() => rows.value.filter((r) => !r.has_children && rowMatchesFilters(r)))
function summaryValueOf(key, row) {
  switch (key) {
    case 'hours': return Number(row.hours || 0)
    case 'man_days': return Number(row.man_days || 0)
    case 'actual_hours': return actualHoursOf(row)
    case 'adjusted_hours': return Number(row.adjusted_hours || 0)
    case 'planned_amount': return plannedAmountOf(row)
    case 'actual_amount': return actualAmountOf(row)
    default: return 0
  }
}
function summaryMethod({ columns }) {
  const leaves = summaryLeafRows.value
  let firstData = true
  return columns.map((col) => {
    const key = col.property
    if (!key) return ''
    if (firstData) {
      firstData = false
      return '合计'
    }
    if (!SUMMARY_FIELDS.has(key)) return ''
    const total = leaves.reduce((sum, row) => sum + summaryValueOf(key, row), 0)
    return ['planned_amount', 'actual_amount'].includes(key) ? fmtMoney(total) : fmtHours(total)
  })
}
const warnLevelOf = (ratio) => (ratio > 100 + 1e-9 ? 'danger' : (ratio >= 80 ? 'warning' : ''))
const amountRatioOf = (row) => {
  const planned = plannedAmountOf(row)
  return planned > 0 ? (actualAmountOf(row) / planned) * 100 : 0
}
const amountWarnOf = (row) => warnLevelOf(amountRatioOf(row))
const completionRatioOf = (row) => completionOf(row).raw
const completionWarnOf = (row) => warnLevelOf(completionRatioOf(row))
const completionWarnText = (row) => `完成比例 ${fmtPct(completionRatioOf(row))}，${completionWarnOf(row) === 'danger' ? '已超过 100%' : '已达到 80%'}`
const amountWarnText = (row) => `实际金额占计划金额 ${fmtPct(amountRatioOf(row))}，${amountWarnOf(row) === 'danger' ? '已超过 100%' : '已达到 80%'}`

function buildTree(source) {
  const clones = source.map((p) => {
    const ownerCode = p.owner_code || personCodeOf(p.owner, p.project) || ''
    const assistant1Codes = codeList(p.assistant1_codes).length
      ? codeList(p.assistant1_codes)
      : personnelCodesOf(p.assistant1, p.project, personnelMeta.value, projectMeta.value)
    const assistant2Codes = codeList(p.assistant2_codes).length
      ? codeList(p.assistant2_codes)
      : personnelCodesOf(p.assistant2, p.project, personnelMeta.value, projectMeta.value)
    return {
      ...p,
      category: p.category || '',
      status: p.status || '未开始',
      seq_no: p.seq_no || '',
      parentReady: p.parentReady !== false,
      owner: String(p.owner ?? '').trim() || personNameOf(ownerCode),
      owner_code: ownerCode,
      assistant1: String(p.assistant1 ?? '').trim() || namesFromCodes(assistant1Codes).join(','),
      assistant1_codes: assistant1Codes,
      assistant2: String(p.assistant2 ?? '').trim() || namesFromCodes(assistant2Codes).join(','),
      assistant2_codes: assistant2Codes,
      track: Array.isArray(p.track) ? p.track.map((t) => ({ ...t })) : [],
      custom_fields: p.custom_fields && typeof p.custom_fields === 'object' ? { ...p.custom_fields } : {},
      predecessor: Array.isArray(p.predecessor) ? [...p.predecessor]
        : (p.predecessor ? String(p.predecessor).split(',').filter(Boolean) : []),
      hours: Number(p.hours || 0),
      man_days: Number(p.man_days || 0),
      day_rate: Number(p.day_rate || 0),
      planned_amount: Number(p.planned_amount ?? p.amount ?? 0),
      actual_amount: Number(p.actual_amount || 0),
      sort: Number(p.sort || 0),
      _new: !!p._new,
      _dirty: !!p._dirty,
      depth: 0,
      wbs: '',
    }
  })
  const byParent = new Map()
  for (const p of clones) {
    const key = p.parent_id || '__root__'
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(p)
  }
  const out = []
  const place = (row, depth, generated) => {
    row.depth = depth
    row.wbs = generated
    row._seqStale = String(row.seq_no || '') !== generated
    row.seq_no = generated
    row.has_children = (byParent.get(row.id) || []).some((k) => k.project === row.project)
    const metrics = calcMetrics(row.start_date, row.end_date, row.project)
    row.man_days = metrics.manDays
    if (row.start_date && row.end_date) row.hours = metrics.hours
    row.planned_amount = plannedAmountOf(row)
    out.push(row)
    walk(row.id, depth + 1, generated, row.project)
  }
  const walk = (key, depth, prefix, project) => {
    let i = 1
    for (const row of (byParent.get(key) || []).filter((r) => r.project === project)) {
      place(row, depth, prefix ? `${prefix}.${i}` : String(i))
      i += 1
    }
  }
  // WBS 完全由层级位置生成：按项目隔离，每个项目根节点都从 1 开始
  const projectOrder = [...new Set(clones.map((r) => r.project || ''))]
  for (const project of projectOrder) {
    const roots = (byParent.get('__root__') || []).filter((r) => r.project === project)
    let i = 1
    for (const row of roots) {
      place(row, 0, String(i))
      i += 1
    }
  }
  const rollup = (row) => {
    const kids = byParent.get(row.id) || []
    for (const kid of kids) rollup(kid)
    if (!kids.length) return
    row.has_children = true
    const dates = kids.flatMap((k) => [k.start_date, k.end_date]).filter(Boolean).sort()
    const actualStarts = kids.map((k) => k.actual_start_date).filter(Boolean).sort()
    const actualEnds = kids.map((k) => k.actual_end_date).filter(Boolean).sort()
    row.start_date = dates[0] || ''
    row.end_date = dates.at(-1) || ''
    row.actual_start_date = actualStarts[0] || ''
    row.actual_end_date = actualEnds.length === kids.length ? actualEnds.at(-1) : ''
    row.hours = kids.reduce((sum, k) => sum + Number(k.hours || 0), 0)
    row.man_days = kids.reduce((sum, k) => sum + Number(k.man_days || 0), 0)
    row.planned_amount = roundMoney(kids.reduce((sum, k) => sum + plannedAmountOf(k), 0))
    row.actual_amount = roundMoney(kids.reduce((sum, k) => sum + actualAmountOf(k), 0))
    row.day_rate = Number(row.man_days) > 0 ? roundMoney(row.planned_amount / Number(row.man_days)) : 0
    syncStatusByActual(row)
  }
  for (const row of byParent.get('__root__') || []) rollup(row)
  // 默认按项目 + WBS 组合从小到大排列（WBS 为点分数值自然序）
  out.sort((a, b) => {
    const pa = String(a.project || '')
    const pb = String(b.project || '')
    if (pa !== pb) return pa.localeCompare(pb, 'zh-CN', { numeric: true })
    return compareWbs(a, b)
  })
  return out
}
function rebuild() { rows.value = buildTree(rows.value) }

// 甘特条：取清单中最早/最晚日期，按日、周、月三种粒度展示
const ganttScale = ref('day')
const cellWidth = computed(() => ({ day: 24, week: 56, month: 90 })[ganttScale.value] || 24)
function ganttCell(d, scale) {
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth()
  const day = d.getUTCDate()
  if (scale === 'day') {
    return {
      key: d.toISOString().slice(0, 10), label: String(day),
      groupKey: `${y}-${m + 1}`, groupLabel: `${y} 年 ${m + 1} 月`,
      start: new Date(Date.UTC(y, m, day)), end: new Date(Date.UTC(y, m, day)),
      weekend: d.getUTCDay() === 0 || d.getUTCDay() === 6,
    }
  }
  if (scale === 'week') {
    const start = new Date(Date.UTC(y, m, day - ((d.getUTCDay() + 6) % 7)))
    const end = new Date(start.getTime() + 6 * 86400000)
    const weekNo = Math.floor((start - new Date(Date.UTC(start.getUTCFullYear(), 0, 1))) / 604800000) + 1
    return {
      key: start.toISOString().slice(0, 10), label: `第${weekNo}周`,
      groupKey: `${start.getUTCFullYear()}-${start.getUTCMonth() + 1}`,
      groupLabel: `${start.getUTCFullYear()} 年 ${start.getUTCMonth() + 1} 月`,
      start, end, weekend: false,
    }
  }
  const start = new Date(Date.UTC(y, m, 1))
  const end = new Date(Date.UTC(y, m + 1, 0))
  return {
    key: `${y}-${m + 1}`, label: `${m + 1} 月`, groupKey: String(y), groupLabel: `${y} 年`,
    start, end, weekend: false,
  }
}
const ganttDays = computed(() => {
  const dates = filteredRows.value.flatMap((r) => [r.start_date, r.end_date]).filter(Boolean).sort()
  let start
  let end
  if (!dates.length) {
    const now = new Date()
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
  } else {
    start = new Date(`${dates[0]}T00:00:00Z`)
    end = new Date(`${dates.at(-1)}T00:00:00Z`)
  }
  const scale = ganttScale.value
  if (scale === 'month') {
    start = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
    end = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0))
  } else {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
    end.setUTCDate(end.getUTCDate() + (6 - ((end.getUTCDay() + 6) % 7)))
  }
  const step = scale === 'month'
    ? (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    : (d) => new Date(d.getTime() + (scale === 'week' ? 7 : 1) * 86400000)
  const max = scale === 'month' ? 120 : scale === 'week' ? 520 : 3660
  const out = []
  let cur = start
  while (cur <= end && out.length < max) {
    out.push(ganttCell(cur, scale))
    cur = step(cur)
  }
  return out
})
const ganttIndex = computed(() => Object.fromEntries(ganttDays.value.map((d, i) => [d.key, i])))
const ganttWidth = computed(() => ganttDays.value.length * cellWidth.value)
const ganttMonths = computed(() => {
  const out = []
  for (const d of ganttDays.value) {
    const last = out.at(-1)
    if (last && last.key === d.groupKey) last.days += 1
    else out.push({ key: d.groupKey, label: d.groupLabel, days: 1 })
  }
  return out
})
function ganttDateIndex(date) {
  if (!date) return undefined
  const hit = ganttIndex.value[date]
  if (hit !== undefined) return hit
  const t = new Date(`${date}T00:00:00Z`).getTime()
  const idx = ganttDays.value.findIndex((c) => t >= c.start.getTime() && t <= c.end.getTime())
  if (idx >= 0) return idx
  const first = ganttDays.value[0]
  const last = ganttDays.value.at(-1)
  if (!first || !last) return undefined
  if (t < first.start.getTime()) return 0
  if (t > last.end.getTime()) return ganttDays.value.length - 1
  return undefined
}
function ganttRange(start, end) {
  if (!start || !end) return null
  const s = ganttDateIndex(start)
  const e = ganttDateIndex(end)
  if (s === undefined || e === undefined) return null
  const from = Math.min(s, e)
  const to = Math.max(s, e)
  return { left: from * cellWidth.value + 2, width: (to - from + 1) * cellWidth.value - 4, days: to - from + 1 }
}
function ganttBar(row) {
  const range = ganttRange(row.start_date, row.end_date)
  if (!range) return null
  return { ...range, days: calcMetrics(row.start_date, row.end_date, row.project).manDays, progress: completionOf(row).rate }
}
function ganttActualBar(row) { return ganttRange(row.actual_start_date, row.actual_end_date) }

async function loadCalendars() {
  try { calendars.value = await listCalendars() } catch (e) { ElMessage.error(e.message) }
}
const planDateCellClass = (value, project = '') => {
  const date = value instanceof Date ? value : value?.date
  if (!date) return ''
  const key = calendarDateKey(date)
  const cal = calendarFor(calendarMaps.value, project, date.getFullYear())
  if ((cal?.holidays || []).includes(key)) return 'plan-cal-holiday'
  if ((cal?.workdays || []).includes(key)) return 'plan-cal-workday'
  return ''
}
async function loadPlanRequired(projects = []) {
  const codes = Array.isArray(projects) ? projects : (projects ? [projects] : [])
  try {
    if (!codes.length) {
      planRequired.value = await http.get('/archives/required-fields', { params: { module: 'plan' } })
      return
    }
    const lists = await Promise.all(codes.map((code) => http.get('/archives/required-fields', {
      params: { module: 'plan', project: code },
    })))
    planRequired.value = [...new Set(lists.flat())]
  } catch { /* 保留上一次配置 */ }
}
async function loadMeta() {
  try {
    const [cfg, personnelArchive, projectArchive] = await Promise.all([
      http.get('/config/fields', { params: { scope: 1 } }),
      http.get('/archives/personnel').catch(() => []),
      http.get('/archives/projects').catch(() => []),
    ])
    projectMeta.value = mergeProjects(cfg.projects, projectArchive)
    statusOptions.value = cfg.dicts?.status || []
    // 档案明细补充 company_name，供旧数据按姓名+项目公司解析编码
    personnelMeta.value = mergePersonnel(cfg.personnel, (personnelArchive || []).filter((p) => p.enabled !== false))
    applyPlanCustomFields((cfg.customFields || []).filter((f) => f.module === 'plan'))
  } catch (e) { ElMessage.error(e.message) }
}
async function onProjectChange() {
  clearTableFilters()
  selectedVersions.value = []
  comparison.value = null
  await loadColumnSettings()
  await loadPlanRequired(filter.projects)
  await load()
  await loadVersions()
}
watch(() => form.project, (project) => {
  if (dialog.value) loadPlanRequired(project)
})
// 历史数据的序号可能跨项目串号；按新规则生成后静默回写，避免导出/再次读取时又出现旧序号
async function normalizeSeqNo() {
  if (!canPlan('PLAN_SAVE')) return
  const stale = rows.value.filter((r) => r._seqStale)
  if (!stale.length) return
  try {
    await batchSavePlans(stale.map(payloadOf))
    stale.forEach((r) => { r._seqStale = false })
  } catch {
    // 回写失败只影响持久化，表格仍按新规则展示 WBS
  }
}
async function load(force = false) {
  if (!force && hasDirty.value) {
    const keep = await ElMessageBox.confirm('当前清单有未保存的修改，刷新后会丢失，确定继续？', '未保存修改', { type: 'warning' })
      .then(() => true).catch(() => false)
    if (!keep) return
  }
  loading.value = true
  try {
    const params = filter.projects.length ? { project: filter.projects.join(',') } : {}
    plans.value = await listPlans(params)
    rows.value = buildTree(plans.value)
    selection.value = []
    if (!hasVisiblePlans.value) {
      selectedVersions.value = []
      comparison.value = null
    }
    await normalizeSeqNo()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}

// ---------- 版本管理与对比数据 ----------
const versionLabel = (v) => `${v.version_no || '未编号'}${v.title ? `（${v.title}）` : ''} · ${v.row_count || 0}条末级`
const compareFields = [
  { key: 'start_date', label: '开始时间', width: 112 },
  { key: 'end_date', label: '完成时间', width: 112 },
  { key: 'owner', label: '负责人', width: 100 },
  { key: 'hours', label: '工时', width: 84 },
  { key: 'planned_amount', label: '计划金额', width: 104 },
  { key: 'status', label: '状态', width: 92 },
]
const comparisonVersions = computed(() => comparison.value?.versions || [])
const comparisonRows = computed(() => {
  const map = new Map()
  for (const version of comparisonVersions.value) {
    for (const row of version.rows || []) {
      const key = row.compare_key || row.seq_no || row.title
      if (!map.has(key)) map.set(key, { key, wbs: row.seq_no || '', title: row.title || '', values: {} })
      map.get(key).values[version.id] = row
    }
  }
  return [...map.values()].sort((a, b) =>
    String(a.wbs).localeCompare(String(b.wbs), 'zh-CN', { numeric: true }))
})
function compareValue(row, versionId, field) {
  const r = row.values?.[versionId]
  if (!r) return '—'
  if (field === 'planned_amount') return Number(r.planned_amount ?? r.amount ?? 0).toFixed(2)
  if (field === 'hours' || field === 'man_days') return Number(r[field] ?? 0).toFixed(2)
  return r[field] || '—'
}
function isCompareDiff(row, field) {
  const values = comparisonVersions.value.map((v) => String(compareValue(row, v.id, field)))
  return new Set(values).size > 1
}
async function loadComparison() {
  if (filter.projects.length !== 1 || selectedVersions.value.length < 2) {
    comparison.value = null
    return
  }
  compareLoading.value = true
  try {
    comparison.value = await comparePlanVersions(filter.projects[0], selectedVersions.value)
  } catch (e) {
    comparison.value = null
    ElMessage.error(e.message)
  } finally {
    compareLoading.value = false
  }
}
async function onCompareVersionsChange(values) {
  selectedVersions.value = values
  if (values.length < 2) { comparison.value = null; return }
  await loadComparison()
}
async function removeSelectedVersions() {
  if (!canPlan('PLAN_VERSION_DELETE')) return
  if (filter.projects.length !== 1) return ElMessage.warning('请先选择单个项目，再删除版本')
  if (!selectedVersions.value.length) return ElMessage.warning('请先选择要删除的版本')
  if (versionDeleting.value) return
  versionDeleting.value = true
  try {
    const result = await deletePlanVersions(filter.projects[0], selectedVersions.value)
    const removed = new Set(result?.ids || [])
    selectedVersions.value = selectedVersions.value.filter((id) => !removed.has(id))
    comparison.value = null
    await loadVersions()
    ElMessage.success(`已删除 ${result?.deleted ?? removed.size} 个版本`)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    versionDeleting.value = false
  }
}
async function loadVersions() {
  if (filter.projects.length !== 1) {
    versionOptions.value = []
    currentVersion.value = null
    selectedVersions.value = []
    comparison.value = null
    return
  }
  try {
    const data = await listPlanVersions(filter.projects[0])
    versionOptions.value = data?.versions || []
    currentVersion.value = data?.current || null
    const available = new Set(activeVersionOptions.value.map((v) => v.id))
    selectedVersions.value = selectedVersions.value.filter((id) => available.has(id))
    if (selectedVersions.value.length >= 2) await loadComparison()
  } catch (e) {
    versionOptions.value = []
    currentVersion.value = null
    ElMessage.error(e.message)
  }
}
function openVersionChange() {
  if (!canPlan('PLAN_VERSION_CHANGE')) return
  if (filter.projects.length !== 1) return ElMessage.warning('请先选择单个项目，再变更计划版本')
  if (hasDirty.value) {
    const keep = ElMessageBox.confirm('当前清单有未保存的修改，变更版本会丢失这些修改，确定继续？',
      '未保存修改', { type: 'warning' }).then(() => true).catch(() => false)
    if (!keep) return
  }
  if (!activeVersionOptions.value.length) return ElMessage.warning('暂无已保存版本，请先保存一次更改生成版本')
  // 版本列表已按保存时间倒序返回，首项即最新版本。
  selectedSourceVersion.value = activeVersionOptions.value[0]?.id || null
  versionChangeDialog.value = true
}
async function confirmVersionChange() {
  if (!selectedSourceVersion.value || versionBusy.value) return
  versionBusy.value = true
  try {
    const source = activeVersionOptions.value.find((v) => v.id === selectedSourceVersion.value)
    await changePlanVersion(filter.projects[0], Number(selectedSourceVersion.value))
    versionChangeDialog.value = false
    selectedVersions.value = []
    comparison.value = null
    await load(true)
    await loadVersions()
    ElMessage.success(`已复制版本 ${source?.version_no || ''}，修改后保存将生成新版本`)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    versionBusy.value = false
  }
}
async function cancelVersionChange() {
  if (!isDraftVersion.value || !currentVersion.value || versionCanceling.value) return
  const keep = await ElMessageBox.confirm(
    '取消后本次变更副本将被丢弃，计划清单恢复到变更前的状态，确定继续？',
    '取消计划变更', { type: 'warning' }).then(() => true).catch(() => false)
  if (!keep) return
  versionCanceling.value = true
  try {
    await cancelPlanVersion(currentVersion.value.id)
    selectedVersions.value = []
    comparison.value = null
    ElMessage.success('已取消本次计划变更')
    await load(true)
    await loadVersions()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    versionCanceling.value = false
  }
}

const addRowsDialog = ref(false)
const addRowsIntent = ref('batch')
const addRowsMode = ref('sibling')
const addRowsCount = ref(1)
const addRowsAnchorId = ref('')
const addRowsAnchor = computed(() => rows.value.find((r) => r.id === addRowsAnchorId.value) || null)
const addRowsDialogTitle = computed(() => addRowsIntent.value === 'card' ? '新增计划' : '批量新增行')
function selectedAnchor() {
  const selectedIds = new Set(selection.value.map((r) => r.id))
  let index = -1
  rows.value.forEach((r, i) => { if (selectedIds.has(r.id)) index = i })
  return { anchor: index >= 0 ? rows.value[index] : null, index }
}
function subtreeLastIndex(anchor) {
  const ids = new Set([anchor.id])
  let grew = true
  while (grew) {
    grew = false
    for (const row of rows.value) {
      if (row.parent_id && ids.has(row.parent_id) && !ids.has(row.id)) {
        ids.add(row.id)
        grew = true
      }
    }
  }
  let last = -1
  rows.value.forEach((row, i) => { if (ids.has(row.id)) last = i })
  return last
}
function moveRowAfterParent(row, parentId) {
  const at = rows.value.findIndex((r) => r.id === row.id)
  if (at >= 0) rows.value.splice(at, 1)
  const parent = parentId ? rows.value.find((r) => r.id === parentId) : null
  if (parent) rows.value.splice(subtreeLastIndex(parent) + 1, 0, row)
  else rows.value.push(row)
}
function setRowSeq(row, generated) {
  if (String(row.seq_no || '') !== generated) {
    row.seq_no = generated
    if (!row._new) row._dirty = true
  }
  row.wbs = generated
}
// 按项目重排整个项目的 WBS：根节点 1..n，子节点继承上级 WBS 后各自从 1 开始
function renumberProject(project, sourceRows = rows.value) {
  const inProject = sourceRows.filter((r) => (r.project || '') === (project || ''))
  const walk = (parentId, prefix) => {
    const group = inProject.filter((r) => (r.parent_id || null) === parentId)
    group.forEach((row, i) => {
      const generated = prefix ? `${prefix}.${i + 1}` : String(i + 1)
      setRowSeq(row, generated)
      walk(row.id, generated)
    })
  }
  walk(null, '')
}
function renumberAffected(items) {
  const projects = [...new Set(items.map((i) => i.project || ''))]
  for (const project of projects) renumberProject(project)
  rebuild()
}
function addDraftRows(count, anchor = null, mode = 'sibling') {
  const at = anchor ? subtreeLastIndex(anchor) : -1
  const parentId = mode === 'child' && anchor ? anchor.id : (anchor?.parent_id || null)
  const drafts = []
  for (let i = 0; i < count; i += 1) {
    drafts.push({
      id: `tmp-${tmpSeq.value++}`, project: anchor?.project || filter.project,
      parent_id: parentId, seq_no: '', parentReady: true,
      title: '', category: anchor?.category || '', status: '未开始',
      owner: '', owner_code: '', assistant1: '', assistant1_codes: [], assistant2: '', assistant2_codes: [],
      start_date: '', end_date: '', hours: 0, man_days: 0, day_rate: 0, planned_amount: 0, actual_amount: 0,
      sort: (at >= 0 ? at + 1 : rows.value.length) + i, note: '', predecessor: [], track: [], logs_count: 0,
      meeting_board: false, has_children: false, depth: 0, wbs: '', _new: true, _dirty: true,
    })
  }
  if (at >= 0) rows.value.splice(at + 1, 0, ...drafts)
  else rows.value.push(...drafts)
  renumberProject(anchor?.project || filter.project)
  rebuild()
  const first = rows.value.find((r) => r.id === drafts[0].id)
  editingCell.value = `${first?.id}:title`
  return drafts
}
function openAddRowsDialog(intent) {
  const { anchor } = selectedAnchor()
  const label = intent === 'card' ? '新增计划' : '批量新增行'
  if (!filter.project && !anchor?.project) return ElMessage.warning(`请先选择项目，再${label}`)
  addRowsIntent.value = intent
  addRowsAnchorId.value = anchor?.id || ''
  addRowsMode.value = 'sibling'
  addRowsCount.value = 1
  addRowsDialog.value = true
}
function requestAddRows() { openAddRowsDialog('batch') }
function confirmAddRows() {
  const anchor = addRowsAnchor.value
  const count = addRowsIntent.value === 'card' ? 1 : Number(addRowsCount.value)
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return ElMessage.warning('请输入 1-50 之间的整数')
  }
  const mode = anchor ? addRowsMode.value : 'sibling'
  const drafts = addDraftRows(count, anchor, mode)
  addRowsDialog.value = false
  if (addRowsIntent.value === 'card') {
    editingCell.value = ''
    openCard(rows.value.find((r) => r.id === drafts[0].id))
  } else {
    ElMessage.success(`已新增 ${count} 行，${mode === 'child' ? '下级' : '同级'}WBS 与序号已重排`)
  }
}
function copyRow(row) {
  if (!row || row.has_children || !canPlan('PLAN_CREATE')) return
  const at = rows.value.findIndex((r) => r.id === row.id)
  if (at < 0) return
  const copy = {
    id: `tmp-${tmpSeq.value++}`, project: row.project || filter.project,
    parent_id: row.parent_id || null, seq_no: '', parentReady: true,
    title: String(row.title || '').trim(), category: row.category || '', status: '未开始',
    owner: row.owner || '', owner_code: row.owner_code || '',
    assistant1: row.assistant1 || '', assistant1_codes: codeList(row.assistant1_codes),
    assistant2: row.assistant2 || '', assistant2_codes: codeList(row.assistant2_codes),
    start_date: row.start_date || '', end_date: row.end_date || '',
    actual_start_date: '', actual_end_date: '', actual_hours: 0, completion_rate: 0,
    adjusted_hours: 0,
    hours: Number(row.hours) || 0, man_days: Number(row.man_days) || 0, day_rate: Number(row.day_rate) || 0,
    planned_amount: Number(row.planned_amount ?? row.amount ?? 0) || 0,
    actual_amount: 0,
    sort: Number(row.sort) || 0, note: row.note || '', meeting_board: false,
    predecessor: Array.isArray(row.predecessor) ? [...row.predecessor]
      : (row.predecessor ? String(row.predecessor).split(',').filter(Boolean) : []),
    track: [],
    custom_fields: row.custom_fields && typeof row.custom_fields === 'object' ? { ...row.custom_fields } : {},
    has_children: false, depth: 0, wbs: '', _new: true, _dirty: true,
  }
  rows.value.splice(at + 1, 0, copy)
  renumberProject(copy.project)
  rebuild()
  editingCell.value = `${copy.id}:title`
  ElMessage.success('已复制为新增行，请确认内容后保存')
}
function onRowCommand(command, row) {
  if (command === 'copy') copyRow(row)
  else if (command === 'delete') remove(row)
}
function openCreate() { openAddRowsDialog('card') }
async function openCard(row) {
  if (!row || !canPlan('PLAN_SAVE')) return
  cancelPendingEdit()
  await loadPlanRequired(row.project || '')
  editing.value = row
  const ownerCodes = personCodesOf(row, 'owner')
  const assistant1Codes = personCodesOf(row, 'assistant1')
  const assistant2Codes = personCodesOf(row, 'assistant2')
  Object.assign(form, {
    project: row.project || '', parent_id: row.parent_id || '', seq_no: row.seq_no || '',
    parentReady: row.parentReady !== false,
    title: shortTaskTitle(row.title), category: row.category || '', status: row.status || '未开始',
    owner: row.owner || (ownerCodes[0] ? personNameOf(ownerCodes[0]) : ''),
    owner_code: ownerCodes[0] || '',
    assistant1: namesFromCodes(assistant1Codes, personList(row.assistant1)),
    assistant1_codes: assistant1Codes,
    assistant2: namesFromCodes(assistant2Codes, personList(row.assistant2)),
    assistant2_codes: assistant2Codes,
    start_date: row.start_date || '', end_date: row.end_date || '',
    actual_start_date: row.actual_start_date || '', actual_end_date: row.actual_end_date || '',
    completion_rate: completionOf(row).rate, adjusted_hours: Number(row.adjusted_hours || 0),
    hours: Number(row.hours || 0), man_days: Number(row.man_days || 0),
    day_rate: Number(row.day_rate || 0),
    planned_amount: Number(row.planned_amount ?? row.amount ?? 0),
    actual_amount: Number(row.actual_amount || 0),
    sort: Number(row.sort || 0), note: row.note || '', meeting_board: !!row.meeting_board,
    predecessor: Array.isArray(row.predecessor) ? [...row.predecessor] : [],
    track: Array.isArray(row.track) ? row.track.map((t) => ({ ...t })) : [],
    custom_fields: { ...(row.custom_fields || {}) },
  })
  applyCalc()
  dialog.value = true
}
function syncFormPersonNames(key, value) {
  const codes = multiPersonKeys.includes(key) ? codeList(value) : (value ? [String(value)] : [])
  form[codeFieldOf(key)] = multiPersonKeys.includes(key) ? codes : (codes[0] || '')
  form[key] = multiPersonKeys.includes(key) ? namesFromCodes(codes) : (codes[0] ? personNameOf(codes[0]) : '')
}
function isEditing(row, field) { return editingCell.value === `${row.id}:${field}` }
let editTimer = null
let editSnapshot = null
const cloneVal = (v) => (Array.isArray(v) ? [...v] : v)
function cancelPendingEdit(keepSnapshot = false) {
  clearTimeout(editTimer)
  editTimer = null
  if (!keepSnapshot) editSnapshot = null
}
function startEdit(row, field) {
  if (!canEditPlanField(field)) return
  if (row.has_children && field !== 'meeting_board') return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  if (['start_date', 'end_date'].includes(field) && isPlanDateLocked(row.status)) {
    return ElMessage.warning('关闭或已解决的任务不允许修改计划开始和完成时间')
  }
  if (!canPlan('PLAN_SAVE')) return
  if (field === 'title' && row._new && !row.parentReady) {
    return ElMessage.warning('请先选择上级任务（一级任务请选择“一级任务（无上级）”）后再填写任务名称')
  }
  cancelPendingEdit()
  editSnapshot = {
    id: row.id, field, value: cloneVal(row[field]),
    codeValue: personKeys.includes(field) ? cloneVal(row[codeFieldOf(field)]) : null,
    dirty: !!row._dirty,
  }
  const target = `${row.id}:${field}`
  editTimer = setTimeout(() => {
    editingCell.value = target
    editTimer = null
  }, 180)
}
function applyPredecessorReference(row) {
  if (!row._new) return false
  const hasPred = Array.isArray(row.predecessor) && row.predecessor.length > 0
  if (hasPred && row.start_date) return false
  const index = rows.value.findIndex((r) => r.id === row.id)
  if (index <= 0) return false
  let prev = null
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = rows.value[i]
    if (candidate.id === row.id) continue
    if (candidate.project === row.project && candidate.end_date && String(candidate.title || '').trim()) {
      prev = candidate
      break
    }
  }
  if (!prev) return false
  if (!hasPred) row.predecessor = [prev.id]
  if (!row.start_date) row.start_date = prev.end_date
  const m = calcMetrics(row.start_date, row.end_date, row.project)
  row.hours = m.hours
  row.man_days = m.manDays
  return true
}
function commitTitleEdit(row) {
  const draft = String(titleDrafts[row.id] ?? '').trim()
  delete titleDrafts[row.id]
  commitCell(row, 'title', withParentPrefix(draft, row.parent_id))
  if (applyPredecessorReference(row)) rebuild()
}
function cancelCell(row, field) {
  if (!editSnapshot || editSnapshot.id !== row.id || editSnapshot.field !== field) return
  if (String(field).startsWith('custom:')) {
    ensureCustomFields(row)
    row.custom_fields[field.slice(7)] = cloneVal(editSnapshot.value)
  } else {
    row[field] = cloneVal(editSnapshot.value)
    if (personKeys.includes(field)) row[codeFieldOf(field)] = cloneVal(editSnapshot.codeValue ?? (multiPersonKeys.includes(field) ? [] : ''))
  }
  row._dirty = editSnapshot.dirty
  cancelPendingEdit()
  editingCell.value = ''
  if (field === 'title') delete titleDrafts[row.id]
  if (field === 'start_date' || field === 'end_date') rebuild()
}
function onGlobalKeydown(e) {
  if (e.key !== 'Escape') return
  cancelPendingEdit(true)
  if (!editingCell.value) return
  const [id, rawField] = editingCell.value.split(':')
  const field = rawField?.startsWith('cf_') ? `custom:${rawField}` : rawField
  const row = rows.value.find((r) => r.id === id)
  if (row) cancelCell(row, field)
  else editingCell.value = ''
}
function commitCell(row, field, value) {
  if (!canEditPlanField(field)) return
  if (row.has_children && field !== 'meeting_board') return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  if (['start_date', 'end_date'].includes(field) && isPlanDateLocked(row.status)) {
    return ElMessage.warning('关闭或已解决的任务不允许修改计划开始和完成时间')
  }
  if (!canPlan('PLAN_SAVE')) return
  cancelPendingEdit()
  editSnapshot = null
  if (field === 'predecessor') row.predecessor = Array.isArray(value) ? [...value] : []
  else if (personKeys.includes(field)) {
    if (multiPersonKeys.includes(field)) {
      const codes = codeList(value)
      row[`${field}_codes`] = codes
      row[field] = namesFromCodes(codes).join(',')
    } else {
      const code = String(value || '')
      row[`${field}_code`] = code
      row[field] = code ? personNameOf(code) : ''
    }
  } else {
    row[field] = ['adjusted_hours', 'day_rate'].includes(field) ? (Number(value) || 0) : value
    if (field === 'day_rate') {
      row.planned_amount = plannedAmountOf(row)
      row.actual_amount = actualAmountOf(row)
    }
    if (field === 'actual_start_date' || field === 'actual_end_date') syncStatusByActual(row)
  }
  row._dirty = true
  editingCell.value = ''
  if (['start_date', 'end_date', 'actual_start_date', 'actual_end_date'].includes(field)) rebuild()
  else if (field === 'adjusted_hours') row.completion_rate = completionOf(row).rate
}
function startCustomEdit(row, key) {
  if (!canEditPlanField(key)) return
  if (row.has_children) return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  if (!canPlan('PLAN_SAVE')) return
  cancelPendingEdit()
  ensureCustomFields(row)
  editSnapshot = {
    id: row.id, field: `custom:${key}`,
    value: cloneVal(row.custom_fields[key] ?? ''), dirty: !!row._dirty,
  }
  const target = `${row.id}:${key}`
  editTimer = setTimeout(() => { editingCell.value = target; editTimer = null }, 180)
}
function commitCustomCell(row, key, value) {
  if (!canEditPlanField(key)) return
  if (row.has_children) return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  if (!canPlan('PLAN_SAVE')) return
  cancelPendingEdit()
  ensureCustomFields(row)
  row.custom_fields[key] = value
  row._dirty = true
  editingCell.value = ''
}
// 序号按点分层级：1.2 的上级为 1；返回 undefined 表示未找到上级，保留原上级
function inferParentBySeq(seq, selfId) {
  const parts = String(seq || '').trim().split('.').filter(Boolean)
  if (parts.length <= 1) return null
  const parentSeq = parts.slice(0, -1).join('.')
  const parent = rows.value.find((r) => String(r.seq_no || '').trim() === parentSeq && r.id !== selfId)
  if (!parent) {
    ElMessage.warning(`未找到序号 ${parentSeq} 的任务，仍按当前上级生成 WBS`)
    return undefined
  }
  return parent.id
}
function commitSeq(row) {
  const parentId = inferParentBySeq(row.seq_no, row.id)
  if (parentId !== undefined) row.parent_id = parentId
  row.parentReady = true
  commitCell(row, 'seq_no', row.seq_no)
  renumberProject(row.project)
  rebuild()
}
function onFormSeqChange() {
  const parentId = inferParentBySeq(form.seq_no, editing.value?.id)
  if (parentId !== undefined) form.parent_id = parentId
}
function planFieldEmpty(key, source) {
  const v = String(key).startsWith('cf_') ? source?.custom_fields?.[key] : source?.[key]
  return v === '' || v == null || (Array.isArray(v) && !v.length)
}
function firstMissingPlanRequired(source) {
  return planRequired.value.find((key) => planFieldEmpty(key, source)) || ''
}
function validateDirty() {
  for (const r of rows.value.filter((x) => x._dirty)) {
    const at = r.wbs || '新增'
    if (!r.project) { ElMessage.warning(`第 ${at} 行未选择项目`); return false }
    if (!hasTaskName(r)) { ElMessage.warning(`第 ${at} 行任务名称必填`); return false }
    const missing = firstMissingPlanRequired(r)
    if (missing) { ElMessage.warning(`第 ${at} 行${planFieldLabel(missing)}必填`); return false }
    if (r.start_date && r.end_date && r.end_date < r.start_date) {
      ElMessage.warning(`第 ${at} 行完成时间不能早于开始时间`); return false
    }
  }
  return true
}
function payloadOf(r) {
  // 有下级的汇总任务只允许维护会议看板标记，避免把汇总字段回写成手工值
  if (r.has_children) {
    return {
      id: r.id, project: r.project, seq_no: String(r.seq_no || '').trim(),
      title: String(r.title || '').trim(), meeting_board: !!r.meeting_board,
    }
  }
  const ownerCodes = personCodesOf(r, 'owner')
  const assistant1Codes = personCodesOf(r, 'assistant1')
  const assistant2Codes = personCodesOf(r, 'assistant2')
  const ownerName = ownerCodes.length ? (personNameOf(ownerCodes[0]) || r.owner || '') : (r.owner || '')
  const assistant1Name = assistant1Codes.length
    ? namesFromCodes(assistant1Codes, personList(r.assistant1)).join(',')
    : (r.assistant1 || '')
  const assistant2Name = assistant2Codes.length
    ? namesFromCodes(assistant2Codes, personList(r.assistant2)).join(',')
    : (r.assistant2 || '')
  return {
    id: r.id, project: r.project,
    parent_id: r.parent_id === '__root__' ? null : (r.parent_id || null),
    seq_no: String(r.seq_no || '').trim(),
    title: String(r.title || '').trim(), category: r.category || '',
    status: r.status || '未开始', owner: ownerName,
    owner_code: ownerCodes[0] || '',
    assistant1: assistant1Name, assistant1_codes: assistant1Codes,
    assistant2: assistant2Name, assistant2_codes: assistant2Codes,
    start_date: r.start_date || null, end_date: r.end_date || null,
    actual_start_date: r.actual_start_date || null, actual_end_date: r.actual_end_date || null,
    completion_rate: completionOf(r).rate, adjusted_hours: Number(r.adjusted_hours) || 0,
    hours: Number(r.hours) || 0, man_days: Number(r.man_days) || 0,
    day_rate: Number(r.day_rate) || 0,
    amount: plannedAmountOf(r), actual_amount: actualAmountOf(r),
    sort: Number(r.sort) || 0, note: r.note || '', meeting_board: !!r.meeting_board,
    predecessor: (r.predecessor || []).join(','),
    track: (r.track || []).map((t) => ({ date: t.date, text: t.text, by: t.by })),
    custom_fields: { ...(r.custom_fields || {}) },
  }
}
async function saveAll() {
  if (!canPlan('PLAN_SAVE')) return
  const dirty = rows.value.filter((r) => r._dirty)
  const draft = isDraftVersion.value ? currentVersion.value : null
  if (!dirty.length && !draft) return
  if (dirty.length && !validateDirty()) return
  saving.value = true
  try {
    if (dirty.length) await batchSavePlans(dirty.map(payloadOf))
    if (draft) {
      const saved = await savePlanVersion(draft.id)
      ElMessage.success(`已保存 ${dirty.length} 行并生成版本 ${saved.version_no}`)
    } else if (currentVersion.value) {
      await refreshPlanVersion(currentVersion.value.id)
      ElMessage.success(`已保存 ${dirty.length} 行并更新版本 ${currentVersion.value.version_no}`)
    } else {
      ElMessage.success(`已保存 ${dirty.length} 行`)
    }
    dialog.value = false
    await load(true)
    await loadVersions()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}
// ---------- 批量修改（参考问题清单） ----------
const batchDialog = ref(false)
const batchSaving = ref(false)
const batchField = ref('category')
const batchValue = ref('')
const batchFields = [
  { key: 'category', label: '分类' },
  { key: 'status', label: '状态' },
  { key: 'owner', label: '负责人' },
  { key: 'assistant1', label: '配合人1' },
  { key: 'assistant2', label: '配合人2' },
  { key: 'start_date', label: '开始时间' },
  { key: 'end_date', label: '完成时间' },
  { key: 'actual_start_date', label: '实际开始' },
  { key: 'actual_end_date', label: '实际完成' },
  { key: 'adjusted_hours', label: '调整工时' },
  { key: 'note', label: '备注' },
]
const batchEditableFields = computed(() => canPlan('PLAN_BATCH_EDIT')
  ? batchFields.filter((f) => !READONLY_PLAN_FIELDS.has(f.key) && auth.canEditField('plan', f.key)) : [])
const batchOptions = computed(() => {
  switch (batchField.value) {
    case 'status': return statusOptions.value.map((s) => ({ value: s.value, label: s.label ?? s.value }))
    case 'owner': case 'assistant1': case 'assistant2': {
      const map = new Map()
      for (const r of selection.value) {
        for (const o of rowPersonOptions(r, batchField.value)) map.set(o.value, o)
      }
      return [...map.values()]
    }
    default: return []
  }
})
const batchIsDate = computed(() => ['start_date', 'end_date', 'actual_start_date', 'actual_end_date'].includes(batchField.value))
const batchIsPersonMulti = computed(() => multiPersonKeys.includes(batchField.value))
function onBatchFieldChange() {
  batchValue.value = batchIsPersonMulti.value ? [] : ''
}
async function applyBatch() {
  if (!canPlan('PLAN_BATCH_EDIT')) return
  const targets = selection.value.filter((r) => !r._new && !r.has_children)
  if (!targets.length) return ElMessage.warning('请先勾选已保存的末级任务')
  const emptyValue = batchValue.value === '' || batchValue.value == null
    || (Array.isArray(batchValue.value) && !batchValue.value.length)
  if (emptyValue) return ElMessage.warning('请选择或填写目标值')
  if (batchField.value === 'adjusted_hours' && Number.isNaN(Number(batchValue.value))) {
    return ElMessage.warning('调整工时须为数字，负数表示扣减')
  }
  batchSaving.value = true
  try {
    await batchSavePlans(targets.map((r) => {
      const next = { ...r }
      if (batchField.value === 'adjusted_hours') {
        next[batchField.value] = Number(batchValue.value)
      } else if (personKeys.includes(batchField.value)) {
        const key = batchField.value
        if (multiPersonKeys.includes(key)) {
          const codes = codeList(batchValue.value)
          next[`${key}_codes`] = codes
          next[key] = namesFromCodes(codes).join(',')
        } else {
          const code = String(batchValue.value || '')
          next[`${key}_code`] = code
          next[key] = code ? personNameOf(code) : ''
        }
      } else {
        next[batchField.value] = batchValue.value
      }
      if (batchField.value === 'actual_start_date' || batchField.value === 'actual_end_date') syncStatusByActual(next)
      return payloadOf(next)
    }))
    ElMessage.success(`已批量更新 ${targets.length} 行（逐行留痕）`)
    batchDialog.value = false
    batchValue.value = ''
    selection.value = []
    await load(true)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    batchSaving.value = false
  }
}
async function saveCard() {
  if (!canPlan('PLAN_SAVE')) return
  if (editing.value?.has_children) return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  if (!form.project) return ElMessage.warning('请选择项目')
  if (editing.value._new && !form.parentReady) {
    return ElMessage.warning('请先选择上级任务（一级任务请选择“一级任务（无上级）”）后再填写任务名称')
  }
  if (!String(form.title || '').trim()) return ElMessage.warning('任务名称必填')
  const missing = firstMissingPlanRequired(form)
  if (missing) return ElMessage.warning(`${planFieldLabel(missing)}必填`)
  const oldParentId = editing.value.parent_id || null
  const parentId = form.parent_id === '__root__' ? null : (form.parent_id || null)
  Object.assign(editing.value, {
    project: form.project,
    parent_id: parentId,
    seq_no: String(form.seq_no || '').trim(),
    parentReady: true,
    title: withParentPrefix(form.title.trim(), parentId),
    category: form.category || '', status: form.status || '未开始',
    owner: form.owner_code ? personNameOf(form.owner_code, form.owner) : (form.owner || ''),
    owner_code: form.owner_code || '',
    assistant1: namesFromCodes(form.assistant1_codes, form.assistant1 || []).join(','),
    assistant1_codes: codeList(form.assistant1_codes),
    assistant2: namesFromCodes(form.assistant2_codes, form.assistant2 || []).join(','),
    assistant2_codes: codeList(form.assistant2_codes),
    start_date: form.start_date || null, end_date: form.end_date || null,
    actual_start_date: form.actual_start_date || null, actual_end_date: form.actual_end_date || null,
    completion_rate: Number(form.completion_rate) || 0, adjusted_hours: Number(form.adjusted_hours) || 0,
    hours: Number(form.hours) || 0, man_days: Number(form.man_days) || 0,
    day_rate: Number(form.day_rate) || 0,
    amount: plannedAmountOf(form), planned_amount: plannedAmountOf(form), actual_amount: actualAmountOf(form),
    sort: Number(form.sort) || 0, note: form.note || '', meeting_board: !!form.meeting_board,
    predecessor: [...form.predecessor],
    track: form.track.map((t) => ({ ...t })),
    custom_fields: { ...form.custom_fields },
  })
  syncStatusByActual(editing.value)
  editing.value.completion_rate = completionOf(editing.value).rate
  editing.value._dirty = true
  if (editing.value._new) {
    if (oldParentId !== parentId) moveRowAfterParent(editing.value, parentId)
    renumberProject(editing.value.project)
    applyPredecessorReference(editing.value)
    rebuild()
    const saved = rows.value.find((r) => r.id === editing.value?.id)
    if (saved) saved._dirty = true
  }
  await saveAll()
}
async function remove(row) {
  if (!canPlan('PLAN_DELETE_SELECTED')) return
  if (row.has_children) return ElMessage.warning('有下级的任务由下级自动汇总，禁止直接修改')
  const affected = [{ parent_id: row.parent_id || null, project: row.project }]
  if (row._new) {
    rows.value = rows.value.filter((r) => r !== row)
    selection.value = selection.value.filter((r) => r !== row)
    renumberAffected(affected)
    return
  }
  try {
    await ElMessageBox.confirm(`删除「${shortTaskTitle(row.title)}」及其所有下级任务？`, '确认删除', { type: 'warning' })
    await deletePlan(row.id)
    ElMessage.success('已删除')
    await load(true)
    await loadVersions()
    renumberAffected(affected)
    await saveAll()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message)
  }
}
function onSelectionChange(value) { selection.value = value }
async function deleteSelected() {
  if (!canPlan('PLAN_DELETE_SELECTED')) return
  const targets = [...selection.value]
  if (!targets.length) return
  const saved = targets.filter((r) => !r._new && !r.has_children)
  const remainingDirty = rows.value.filter((r) => r._dirty && !targets.includes(r))
  if (saved.length) {
    const message = remainingDirty.length
      ? `删除选中的 ${saved.length} 条任务会刷新清单，另有 ${remainingDirty.length} 行未保存修改将丢失，继续？`
      : `删除选中的 ${saved.length} 条任务及其所有下级？`
    const keep = await ElMessageBox.confirm(message, '批量删除', { type: 'warning' })
      .then(() => true).catch(() => false)
    if (!keep) return
  }
  try {
    // 删除父任务会级联删除所有下级，只对选中的“顶层”任务发起删除，避免下级已被删时报不存在
    const savedIds = new Set(saved.map((r) => r.id))
    const roots = saved.filter((r) => {
      let pid = r.parent_id
      while (pid) {
        if (savedIds.has(pid)) return false
        pid = rowById.value[pid]?.parent_id
      }
      return true
    })
    const affected = (saved.length ? roots : targets).map((r) => ({
      parent_id: r.parent_id || null, project: r.project,
    }))
    for (const r of roots) await deletePlan(r.id)
    selection.value = []
    if (saved.length) {
      ElMessage.success(`已删除 ${saved.length} 条任务`)
      await load(true)
      await loadVersions()
      renumberAffected(affected)
      await saveAll()
    } else {
      rows.value = rows.value.filter((r) => !targets.includes(r))
      renumberAffected(affected)
      ElMessage.success(`已移除 ${targets.length} 行，WBS 与序号已更新`)
    }
  } catch (e) {
    ElMessage.error(e.message)
  }
}
function clearEmptyDrafts() {
  if (!canPlan('PLAN_CLEAR_DRAFT')) return
  const empties = rows.value.filter(isEmptyDraft)
  if (!empties.length) return ElMessage.info('没有可清理的空行')
  const affected = empties.map((r) => ({ parent_id: r.parent_id || null, project: r.project }))
  rows.value = rows.value.filter((r) => !empties.includes(r))
  selection.value = []
  renumberAffected(affected)
  ElMessage.success(`已清理 ${empties.length} 行，WBS 与序号已更新`)
}
// ---------- Excel 导出 ----------
async function doExport() {
  if (!canPlan('PLAN_EXPORT')) return
  exportBusy.value = true
  try {
    const blob = await exportPlans(filter.projects.length ? { project: filter.projects.join(',') } : {})
    await saveBlob(blob, `项目计划-${new Date().toISOString().slice(0, 10)}.xlsx`)
    ElMessage.success('导出完成')
  } catch (e) {
    ElMessage.error(`导出失败：${e.message}`)
  } finally {
    exportBusy.value = false
  }
}

// ---------- Excel 导入：选文件 → 字段对照 → 导入 → 结果 ----------
async function openPlanImport() {
  if (!canPlan('PLAN_IMPORT')) return
  planImportFile.value = null
  planImportHeaders.value = []
  Object.keys(planImportMapping).forEach((k) => delete planImportMapping[k])
  planImportResult.value = null
  planImportDialog.value = true
  if (!planImportFieldsList.value.length) planImportFieldsList.value = await fetchPlanImportFields()
}

async function pickPlanImportFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  planImportBusy.value = true
  planImportResult.value = null
  try {
    const d = await readPlanImportHeaders(file)
    planImportFile.value = file
    planImportHeaders.value = d.headers
    // 自动对照：表头同名优先，其次包含匹配
    for (const f of planImportFieldsList.value) {
      const exact = d.headers.find((h) => h.label === f.label)
      const guess = exact || d.headers.find((h) => h.label.includes(f.label) || f.label.includes(h.label))
      planImportMapping[f.key] = guess?.label || ''
    }
  } catch (err) {
    ElMessage.error(err.message)
  } finally {
    planImportBusy.value = false
  }
}

async function doPlanImport() {
  const confirmed = await ElMessageBox.confirm(
    '导入为新增计划，不会覆盖现有计划；重复导入会产生重复行。确定继续导入？',
    '导入确认', { type: 'warning', confirmButtonText: '确定导入', cancelButtonText: '取消' },
  ).then(() => true).catch(() => false)
  if (!confirmed) return
  const missing = planImportFieldsList.value
    .filter((f) => ['project', 'title'].includes(f.key) && !planImportMapping[f.key])
  if (missing.length) ElMessage.warning(`必填列未映射：${missing.map((f) => f.label).join('、')}；将生成失败清单供修正`)
  planImportBusy.value = true
  try {
    planImportResult.value = await importPlans(planImportFile.value, { ...planImportMapping })
    await load(true)
    await loadVersions()
  } catch (err) {
    const body = err.body || {}
    planImportResult.value = {
      message: err.message,
      imported: 0,
      failed: (body.failUrl || body.details?.failUrl) ? '全部' : 0,
      errors: body.details?.errors || body.errors || [],
      failUrl: body.failUrl || body.details?.failUrl || null,
    }
  } finally {
    planImportBusy.value = false
  }
}
onMounted(async () => {
  updateGridHeight()
  window.addEventListener('resize', updateGridHeight)
  window.addEventListener('keydown', onGlobalKeydown)
  await Promise.all([loadMeta(), loadCalendars()])
  const fromRoute = parseProjectCodes(route.query.project)
  const fallback = defaultProjectCode()
  filter.projects = fromRoute.length ? fromRoute : (fallback ? [fallback] : [])
  await loadPlanRequired(filter.projects)
  await loadColumnSettings()
  await load()
  await loadVersions()
  applyQueryFilters(route.query)
  bindColumnDrag()
  await locatePlanRow()
})
watch(() => route.query, async (q) => {
  const nextProjects = parseProjectCodes(q.project)
  if (nextProjects.length && nextProjects.join(',') !== filter.projects.join(',')) {
    filter.projects = nextProjects
    selectedVersions.value = []
    comparison.value = null
    await loadColumnSettings()
    await load()
    await loadVersions()
  }
  applyQueryFilters(q)
  if (!q.wbs && !q.id) return
  await locatePlanRow()
})
onUnmounted(() => {
  window.removeEventListener('resize', updateGridHeight)
  window.removeEventListener('keydown', onGlobalKeydown)
  stopResize()
  stopColumnResize()
})
</script>

<template>
  <div class="plan-page">
    <div class="topbar">
      <BackHome />
      <span class="brand">项目计划</span>
      <div class="ops">
        <el-button v-if="canPlan('PLAN_CREATE')" type="primary" size="small" @click="openCreate">新增计划</el-button>
        <el-button v-if="canPlan('PLAN_BATCH_CREATE')" size="small" @click="requestAddRows">批量新增行</el-button>
        <el-button v-if="canPlan('PLAN_BATCH_EDIT')" size="small" :disabled="!selection.length" @click="batchDialog = true">
          批量修改（{{ selection.length }}）
        </el-button>
        <el-button v-if="canPlan('PLAN_SAVE')" type="success" size="small"
          :disabled="!hasDirty && !isDraftVersion" :loading="saving" @click="saveAll">
          {{ isDraftVersion ? '保存并生成新版本' : '保存更改' }}<span v-if="hasDirty">（{{ rows.filter((r) => r._dirty).length }}）</span>
        </el-button>
        <el-button v-if="canPlan('PLAN_DELETE_SELECTED')" type="danger" size="small" :disabled="!selection.length"
          @click="deleteSelected">删除选中<span v-if="selection.length">（{{ selection.length }}）</span></el-button>
        <el-button v-if="canPlan('PLAN_CLEAR_DRAFT')" size="small" :disabled="!emptyDraftCount"
          @click="clearEmptyDrafts">清理空行<span v-if="emptyDraftCount">（{{ emptyDraftCount }}）</span></el-button>
        <el-button v-if="canPlan('PLAN_COLUMN_SETTING')" size="small" @click="columnSettingDialog = true">列设置</el-button>
        <el-button v-if="columnOrder.length && canPlan('PLAN_COLUMN_SETTING')" size="small" @click="resetColumnOrder">恢复默认排序</el-button>
        <el-tooltip v-if="canPlan('PLAN_LOCK')" content="锁定行列：固定表头、多选与前 3 个数据列" placement="bottom">
          <el-select v-model="lockMode" size="small" style="width:120px" @change="setPlanLockMode">
            <el-option label="不锁定" value="" />
            <el-option label="锁定表头" value="header" />
            <el-option label="锁定行列" value="both" />
          </el-select>
        </el-tooltip>
        <template v-if="ganttVisible && canPlan('PLAN_SHOW_GANTT')">
          <span class="ops-label">甘特图</span>
          <el-radio-group v-model="ganttScale" size="small" aria-label="甘特图展示粒度">
            <el-radio-button value="day">日</el-radio-button>
            <el-radio-button value="week">周</el-radio-button>
            <el-radio-button value="month">月</el-radio-button>
          </el-radio-group>
        </template>
        <el-button v-if="canPlan('PLAN_HIDE_TABLE')" size="small" @click="toggleTable">
          {{ tableVisible ? '隐藏表格' : '显示表格' }}
        </el-button>
        <el-button v-if="canPlan('PLAN_SHOW_GANTT')" size="small" @click="toggleGantt">
          {{ ganttVisible ? '隐藏甘特图' : '显示甘特图' }}
        </el-button>
        <el-button v-if="auth.has('LOAD_MATRIX_VIEW') && auth.hasButton('PLAN_LOAD_MATRIX')" size="small"
          @click="router.push({ path: '/load-matrix', query: filter.projects.length ? { project: filter.projects.join(',') } : {} })">负载矩阵</el-button>
        <el-button v-if="canPlan('PLAN_IMPORT')" size="small" @click="openPlanImport">导入 Excel</el-button>
        <el-button v-if="canPlan('PLAN_EXPORT')" size="small" :loading="exportBusy"
          :disabled="exportBusy" @click="doExport">导出 Excel</el-button>
      </div>
      <el-select v-model="filter.projects" multiple collapse-tags collapse-tags-tooltip :clearable="auth.isSystemAdmin" filterable
        placeholder="全部项目" style="width:280px" @change="onProjectChange">
        <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
      </el-select>
      <span class="ops-label">WBS 层级</span>
      <el-select v-model="expandLevel" size="small" style="width:132px" @change="onExpandLevelChange">
        <el-option :value="0" label="全部展开" />
        <el-option v-for="n in maxDepth" :key="n" :value="n" :label="`展开至 ${n} 级`" />
      </el-select>
      <span class="ops-label">任务名称</span>
      <el-input v-model="titleKeyword" size="small" clearable placeholder="模糊筛选" style="width:180px"
        @input="applyTitleFilter" @clear="applyTitleFilter" />
    </div>

    <div class="kpis">
      <div class="kpi"><div class="num">{{ leafPlans.length }}</div><div class="lbl">计划条目（末级）</div></div>
      <div class="kpi"><div class="num">{{ totalHours }}</div><div class="lbl">总工时（h）</div></div>
      <div class="kpi"><div class="num">{{ totalManDays }}</div><div class="lbl">总人天</div></div>
      <div class="kpi"><div class="num">{{ fmtHours(totalActualHours) }}</div><div class="lbl">实际工时（h）</div></div>
      <div class="kpi"><div class="num">{{ fmtHours(totalActualManDays) }}</div><div class="lbl">实际总人天</div></div>
    </div>

    <el-card shadow="never" v-loading="loading">
      <template #header>
        <div class="hd">
          <div class="hd-left">
            <span>计划清单</span>
            <el-tooltip content="选择单个项目后可查看版本；多选两个及以上版本显示对比；条数按末级计划条目统计" placement="bottom">
              <el-select v-model="selectedVersions" multiple collapse-tags collapse-tags-tooltip clearable filterable
                size="small" style="width:300px" placeholder="版本号（多选对比）"
                :disabled="filter.projects.length !== 1 || !activeVersionOptions.length"
                @change="onCompareVersionsChange">
                <el-option v-for="v in activeVersionOptions" :key="v.id" :value="v.id" :label="versionLabel(v)" />
              </el-select>
            </el-tooltip>
            <el-button v-if="canPlan('PLAN_VERSION_DELETE')" size="small" type="danger" plain
              :disabled="!selectedVersions.length || versionDeleting" :loading="versionDeleting"
              @click="removeSelectedVersions">删除版本</el-button>
            <el-button v-if="canPlan('PLAN_VERSION_CHANGE')" size="small" :loading="versionBusy"
              :disabled="!hasVisiblePlans" @click="openVersionChange">变更计划版本</el-button>
            <el-button v-if="isDraftVersion && canPlan('PLAN_VERSION_CHANGE')"
              size="small" :loading="versionCanceling" @click="cancelVersionChange">取消变更</el-button>
            <el-tag v-if="currentVersion && hasVisiblePlans" size="small" :type="isDraftVersion ? 'warning' : 'success'">
              {{ isDraftVersion ? '变更副本：保存后生成新版本' : `当前版本 ${currentVersion.version_no}` }}
            </el-tag>
          </div>
          <span class="hint">表头拖拽调整列顺序和列宽 · 双击列宽手柄恢复默认宽度 · 中间分割线可拖拽调整宽度 · 左表与甘特图可分别滚动</span>
        </div>
      </template>
      <div v-if="comparisonRows.length" v-loading="compareLoading" class="version-compare">
        <div class="compare-title">
          <span>版本对比<span class="tip">（按 WBS 对齐，橙色为差异）</span></span>
          <el-button link type="primary" size="small"
            @click="selectedVersions = []; comparison = null">关闭对比</el-button>
        </div>
        <el-table :data="comparisonRows" border stripe size="small" height="260">
          <el-table-column prop="wbs" label="WBS" width="92" fixed />
          <el-table-column prop="title" label="任务名称" min-width="200" fixed show-overflow-tooltip />
          <el-table-column v-for="v in comparisonVersions" :key="v.id" :label="v.version_no">
            <el-table-column v-for="f in compareFields" :key="f.key" :label="f.label" :width="f.width">
              <template #default="{ row }">
                <span :class="{ 'compare-diff': isCompareDiff(row, f.key) }">{{ compareValue(row, v.id, f.key) }}</span>
              </template>
            </el-table-column>
          </el-table-column>
        </el-table>
      </div>
      <div ref="planGrid" class="plan-grid" :class="{ dragging }" :style="{ height: `${gridHeight}px` }">
        <div v-if="tableVisible" class="list-pane"
          :style="ganttVisible ? { width: `${leftPaneWidth}px` } : { flex: 1, width: '100%' }">
          <el-table ref="leftTable" class="plan-table" :data="filteredRows" row-key="id" border stripe size="small"
            height="100%" show-summary :summary-method="summaryMethod" :row-class-name="rowClass"
            :cell-class-name="tableCellClass"
            @row-dblclick="openCard" @selection-change="onSelectionChange" @scroll="onLeftScroll"
            @filter-change="onFilterChange">
            <el-table-column v-if="canPlan(['PLAN_BATCH_EDIT', 'PLAN_DELETE_SELECTED'])" type="selection" width="46" :fixed="leftFixed"
              :selectable="(row) => !row.has_children" />
        <el-table-column v-for="(col, i) in visibleColumns" :key="col.key" :prop="col.field" :label="col.label"
          :width="col.width" :min-width="col.minWidth" :class-name="`col-${col.key}`" :fixed="colFixed(i)"
          :sortable="col.sortable || false" :sort-method="col.sortable ? compareWbs : undefined"
          :filters="columnFilters[col.key]" :filter-method="noopFilter" filter-placement="bottom-end">
          <template #default="{ row }">
            <el-input v-if="col.key === 'seq_no' && isEditing(row, 'seq_no')" v-model="row.seq_no" size="small"
              placeholder="如 1.2" @blur="commitSeq(row)" @keyup.enter="$event.target.blur()"
              @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'seq_no'" class="cell wbs" @click="startEdit(row, 'seq_no')"
              @dblclick.stop="openCard(row)">{{ row.seq_no || '—' }}</div>

            <span v-else-if="col.key === 'project_name'" class="cell">{{ projectName(row.project) }}</span>

            <span v-else-if="col.key === 'wbs'" class="wbs">
              <span v-if="isCollapsedParent(row)" class="wbs-expand" title="展开下一级"
                @click.stop="expandNextLevel(row)">▸</span>{{ row.wbs }}
            </span>

            <el-input v-else-if="col.key === 'category' && isEditing(row, 'category')" v-model="row.category"
              size="small" placeholder="请输入分类" style="width:100%"
              @blur="commitCell(row, 'category', row.category)"
              @keyup.enter="$event.target.blur()" @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'category'" class="cell" @click="startEdit(row, 'category')"
              @dblclick.stop="openCard(row)">{{ row.category || '—' }}</div>

            <span v-else-if="col.key === 'is_leaf'" class="cell">{{ row.has_children ? '否' : '是' }}</span>

            <el-select v-else-if="col.key === 'parent_id' && isEditing(row, 'parent_id')"
              :model-value="row.parent_id || '__root__'" size="small" style="width:100%"
              @change="commitParent(row, $event)">
              <el-option value="__root__" label="一级任务（无上级）" />
              <el-option v-for="opt in rowOptions" :key="opt.value" :value="opt.value" :label="opt.label"
                :disabled="opt.value === row.id" />
            </el-select>
            <div v-else-if="col.key === 'parent_id'" class="cell" :class="{ tip: !row.parentReady }"
              @click="startEdit(row, 'parent_id')" @dblclick.stop="openCard(row)">{{ parentLabel(row) }}</div>

            <el-input v-else-if="col.key === 'title' && isEditing(row, 'title')"
              :model-value="titleDrafts[row.id] ?? shortTaskTitle(row.title)" size="small" maxlength="255"
              @input="titleDrafts[row.id] = $event" @blur="commitTitleEdit(row)"
              @keyup.enter="$event.target.blur()" @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'title'" class="cell title-cell warn-cell"
              :class="{ disabled: row._new && !row.parentReady }"
              :style="{ paddingLeft: `${row.depth * 16}px` }" @click="startEdit(row, 'title')"
              @dblclick.stop="openCard(row)">
              <span>{{ shortTaskTitle(row.title) || (row._new && !row.parentReady ? '请先选择上级任务' : '点击填写任务名称') }}</span>
              <el-tooltip v-if="completionWarnOf(row)" :content="completionWarnText(row)" placement="top">
                <el-icon class="warn-icon" :class="completionWarnOf(row) === 'danger' ? 'warn-danger' : 'warn-warning'">
                  <WarningFilled v-if="completionWarnOf(row) === 'danger'" />
                  <Warning v-else />
                </el-icon>
              </el-tooltip>
            </div>

            <el-select v-else-if="multiPersonKeys.includes(col.key) && isEditing(row, col.key)"
              :model-value="row._assistDraft ?? personCodesOf(row, col.key)" multiple filterable clearable collapse-tags
              collapse-tags-tooltip size="small" style="width:100%"
              @change="row._assistDraft = $event"
              @visible-change="(v) => {
                if (v) return
                if (row._assistDraft) {
                  const codes = row._assistDraft
                  delete row._assistDraft
                  commitCell(row, col.key, codes)
                } else cancelCell(row, col.key)
              }" @dblclick.stop="openCard(row)">
              <el-option v-for="o in rowPersonOptions(row, col.key)" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
            <el-select v-else-if="personKeys.includes(col.key) && isEditing(row, col.key)"
              :model-value="personCodesOf(row, col.key)[0] || ''" size="small" filterable clearable style="width:100%"
              @change="commitCell(row, col.key, $event || '')"
              @visible-change="(v) => !v && cancelCell(row, col.key)" @dblclick.stop="openCard(row)">
              <el-option v-for="o in rowPersonOptions(row, col.key)" :key="o.value" :value="o.value" :label="o.label" />
            </el-select>
            <div v-else-if="personKeys.includes(col.key)" class="cell"
              @click="startEdit(row, col.key)" @dblclick.stop="openCard(row)">{{ personLabel(row[col.key]) }}</div>
            <div v-else-if="planCodeKeys.includes(col.key)" class="cell code-cell"
              @dblclick.stop="openCard(row)">{{ planCodeLabel(row, col.key) }}</div>

            <el-date-picker v-else-if="['start_date', 'end_date'].includes(col.key) && isEditing(row, col.key)"
              v-model="row[col.key]" type="date" value-format="YYYY-MM-DD" size="small" style="width:100%"
              :disabled="!!row.has_children" :cell-class-name="(d) => planDateCellClass(d, row.project)"
              @change="commitCell(row, col.key, row[col.key])" @dblclick.stop="openCard(row)" />
            <div v-else-if="['start_date', 'end_date'].includes(col.key)" class="cell"
              :class="{ disabled: !!row.has_children }"
              @click="!row.has_children && startEdit(row, col.key)" @dblclick.stop="openCard(row)">
              {{ row[col.key] || '—' }}
            </div>

            <el-date-picker v-else-if="['actual_start_date', 'actual_end_date'].includes(col.key) && isEditing(row, col.key)"
              v-model="row[col.key]" type="date" value-format="YYYY-MM-DD" size="small" style="width:100%"
              :disabled="!!row.has_children" @change="commitCell(row, col.key, row[col.key])"
              @dblclick.stop="openCard(row)" />
            <div v-else-if="['actual_start_date', 'actual_end_date'].includes(col.key)" class="cell"
              :class="{ disabled: !!row.has_children }"
              @click="!row.has_children && startEdit(row, col.key)" @dblclick.stop="openCard(row)">
              {{ row[col.key] || '—' }}
            </div>

            <div v-else-if="col.key === 'actual_hours'" class="cell" @dblclick.stop="openCard(row)">
              {{ fmtHours(actualHoursOf(row)) }}</div>

            <el-input-number v-else-if="col.key === 'adjusted_hours' && isEditing(row, col.key)"
              :model-value="Number(row.adjusted_hours || 0)" :min="-1000000" :max="1000000" :precision="2"
              :step="1" :disabled="!!row.has_children" controls-position="right" size="small" style="width:100%"
              @change="commitCell(row, 'adjusted_hours', $event)" @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'adjusted_hours'" class="cell"
              :class="{ disabled: !!row.has_children }"
              @click="!row.has_children && startEdit(row, 'adjusted_hours')" @dblclick.stop="openCard(row)">
              {{ fmtHours(adjustedHoursOf(row)) }}</div>

            <div v-else-if="col.key === 'completion_rate'" class="cell rate-cell" @dblclick.stop="openCard(row)">
              {{ completionOf(row).rate }}%
              <el-tooltip v-if="completionOf(row).over" content="实际工时超过计划工时，按 100% 显示" placement="top">
                <el-icon class="rate-warning"><WarningFilled /></el-icon>
              </el-tooltip>
            </div>

            <el-select v-else-if="col.key === 'predecessor' && isEditing(row, 'predecessor')"
              v-model="row.predecessor" multiple filterable size="small" style="width:100%"
              @change="commitCell(row, 'predecessor', row.predecessor)"
              @visible-change="(v) => !v && commitCell(row, 'predecessor', row.predecessor)"
              @dblclick.stop="openCard(row)">
              <el-option v-for="opt in rowOptions" :key="opt.value" :value="opt.value" :label="opt.label"
                :disabled="opt.value === row.id" />
            </el-select>
            <div v-else-if="col.key === 'predecessor'" class="cell" @click="startEdit(row, 'predecessor')"
              @dblclick.stop="openCard(row)">{{ predecessorLabel(row) || '—' }}</div>

            <el-switch v-else-if="col.key === 'meeting_board' && isEditing(row, 'meeting_board')"
              v-model="row.meeting_board" size="small" @change="commitCell(row, 'meeting_board', row.meeting_board)" />
            <div v-else-if="col.key === 'meeting_board'" class="cell" @click="startEdit(row, 'meeting_board')"
              @dblclick.stop="openCard(row)">
              <el-tag size="small" :type="row.meeting_board ? 'success' : 'info'">{{ row.meeting_board ? '是' : '否' }}</el-tag>
            </div>

            <el-select v-else-if="col.key === 'status' && isEditing(row, 'status')" v-model="row.status"
              size="small" style="width:100%" @change="commitCell(row, 'status', row.status)"
              @visible-change="(v) => !v && commitCell(row, 'status', row.status)">
              <el-option v-for="s in statusOptions" :key="s.value" :value="s.value" :label="s.label" />
            </el-select>
            <div v-else-if="col.key === 'status'" class="cell status-cell" @click="startEdit(row, 'status')"
              @dblclick.stop="openCard(row)">
              <el-tag size="small" :style="statusTagStyle(row.status)">{{ statusLabel(row.status) }}</el-tag>
            </div>

            <el-input v-else-if="col.key === 'note' && isEditing(row, 'note')" v-model="row.note" size="small"
              @blur="commitCell(row, 'note', row.note)" @keyup.enter="$event.target.blur()"
              @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'note'" class="cell" @click="startEdit(row, 'note')"
              @dblclick.stop="openCard(row)">{{ row.note || '—' }}</div>

            <el-tooltip v-else-if="col.key === 'track' && lastTrack(row)" placement="top" :show-after="200">
              <template #content>
                <div v-for="(t, i) in row.track" :key="i" style="margin:2px 0">
                  {{ t.date }} {{ t.text }}<span v-if="t.by">（{{ t.by }}）</span>
                </div>
              </template>
              <div class="track-cell">
                <span class="track-cell-date">{{ lastTrack(row).date }}</span>
                <span class="track-cell-text">{{ lastTrack(row).text }}</span>
              </div>
            </el-tooltip>
            <span v-else-if="col.key === 'track'" class="tip">—</span>

            <el-button v-else-if="col.key === 'logs'" link type="primary" size="small" @click="openLogs(row)">
              日志{{ row.logs_count || 0 }}
            </el-button>

            <el-select v-else-if="col.key === 'project' && isEditing(row, 'project')" v-model="row.project"
              size="small" filterable style="width:100%" @change="commitCell(row, 'project', row.project)"
              @dblclick.stop="openCard(row)">
              <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
            </el-select>
            <div v-else-if="col.key === 'project'" class="cell" @click="startEdit(row, 'project')"
              @dblclick.stop="openCard(row)">{{ row.project || '—' }}</div>

            <el-input-number v-else-if="col.key === 'day_rate' && isEditing(row, col.key)"
              :model-value="Number(row.day_rate || 0)" :min="0" :max="100000000" :precision="2" :step="100"
              :disabled="!!row.has_children" controls-position="right" size="small" style="width:100%"
              @change="commitCell(row, 'day_rate', $event)" @dblclick.stop="openCard(row)" />
            <div v-else-if="col.key === 'day_rate'" class="cell"
              :class="{ disabled: !!row.has_children }"
              @click="!row.has_children && startEdit(row, 'day_rate')" @dblclick.stop="openCard(row)">
              {{ fmtMoney(row.day_rate) }}</div>
            <div v-else-if="col.key === 'planned_amount'" class="cell">{{ fmtMoney(plannedAmountOf(row)) }}</div>
            <div v-else-if="col.key === 'actual_amount'" class="cell warn-cell">
              {{ fmtMoney(actualAmountOf(row)) }}
              <el-tooltip v-if="amountWarnOf(row)" :content="amountWarnText(row)" placement="top">
                <el-icon class="warn-icon" :class="amountWarnOf(row) === 'danger' ? 'warn-danger' : 'warn-warning'">
                  <WarningFilled v-if="amountWarnOf(row) === 'danger'" />
                  <Warning v-else />
                </el-icon>
              </el-tooltip>
            </div>

            <span v-else-if="col.key === 'hours'">{{ row.hours }}</span>
            <span v-else-if="col.key === 'man_days'">{{ row.man_days }}</span>

            <template v-else-if="col.custom">
              <el-input-number v-if="isEditing(row, col.key) && customFieldDef(col.key)?.type === 'number'"
                :model-value="Number(customValue(row, col.key) || 0)" :controls="false" :precision="2"
                size="small" style="width:100%" @change="commitCustomCell(row, col.key, $event)"
                @dblclick.stop="openCard(row)" />
              <el-date-picker v-else-if="isEditing(row, col.key) && customFieldDef(col.key)?.type === 'date'"
                :model-value="customValue(row, col.key)" type="date" value-format="YYYY-MM-DD" size="small"
                style="width:100%" @change="commitCustomCell(row, col.key, $event)"
                @dblclick.stop="openCard(row)" />
              <el-input v-else-if="isEditing(row, col.key)" :model-value="customValue(row, col.key)" size="small"
                @blur="commitCustomCell(row, col.key, $event.target.value)"
                @keyup.enter="$event.target.blur()" @dblclick.stop="openCard(row)" />
              <div v-else class="cell" @click="startCustomEdit(row, col.key)" @dblclick.stop="openCard(row)">
                {{ fieldValue(row, col.key) || '—' }}
              </div>
            </template>
          </template>
        </el-table-column>
        <el-table-column label="操作" min-width="110" fixed="right">
          <template #default="{ row }">
            <el-dropdown v-if="canPlan('PLAN_SAVE')" split-button type="primary" size="small"
              @click="openCard(row)" @command="(command) => onRowCommand(command, row)">
              编辑
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="canPlan('PLAN_CREATE')" command="copy"
                    :disabled="!!row.has_children">复制行</el-dropdown-item>
                  <el-dropdown-item v-if="canPlan('PLAN_DELETE_SELECTED')" command="delete" divided
                    :disabled="!!row.has_children">删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-dropdown v-else-if="canPlan('PLAN_CREATE') || canPlan('PLAN_DELETE_SELECTED')"
              trigger="click" @command="(command) => onRowCommand(command, row)">
              <el-button size="small">更多 ▾</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="canPlan('PLAN_CREATE')" command="copy"
                    :disabled="!!row.has_children">复制行</el-dropdown-item>
                  <el-dropdown-item v-if="canPlan('PLAN_DELETE_SELECTED')" command="delete" divided
                    :disabled="!!row.has_children">删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
          </el-table>
        </div>
        <div v-if="ganttVisible && tableVisible" class="pane-divider" title="拖动调整宽度，双击重置"
          @pointerdown="startResize" @dblclick="resetResize">
          <span class="divider-grip" />
        </div>
        <div v-if="ganttVisible" class="gantt-pane">
          <el-button class="gantt-hide" size="small" text bg @click="toggleGantt">隐藏</el-button>
          <div ref="ganttScroll" class="gantt-scroll" @scroll="onGanttScroll">
            <div class="gantt-head" :style="{ width: `${ganttWidth}px` }">
              <div class="gantt-months">
                <div v-for="m in ganttMonths" :key="m.key" class="gantt-month"
                  :style="{ width: `${m.days * cellWidth}px` }">{{ m.label }}</div>
              </div>
              <div class="gantt-days">
                <div v-for="d in ganttDays" :key="d.key" class="gantt-day" :class="{ weekend: d.weekend }"
                  :style="{ width: `${cellWidth}px` }">{{ d.label }}</div>
              </div>
            </div>
            <div class="gantt-body">
              <div v-for="row in filteredRows" :key="row.id" class="gantt-row"
                :class="{ 'dirty-row': row._dirty, 'selected-row': selection.some((s) => s.id === row.id),
                  'editing-row': editingRowId === row.id }"
                :style="{ width: `${ganttWidth}px` }" @dblclick="openCard(row)">
                <div class="gantt-track" :style="{ width: `${ganttWidth}px` }">
                  <div v-for="d in ganttDays" :key="d.key" class="gantt-grid-cell" :class="{ weekend: d.weekend }"
                    :style="{ width: `${cellWidth}px` }" />
                  <div v-if="ganttBar(row)" class="gantt-bar" :class="{ summary: !!row.has_children }"
                    :style="{ left: `${ganttBar(row).left}px`, width: `${ganttBar(row).width}px` }"
                    :title="`${row.title}：${row.start_date || ''} ~ ${row.end_date || ''}（${ganttBar(row).days} 个工作日）`">
                    <div class="gantt-bar-progress" :style="{ width: `${ganttBar(row).progress}%` }" />
                    <span class="gantt-bar-label">{{ shortTaskTitle(row.title) }}</span>
                  </div>
                  <template v-if="ganttActualBar(row)">
                    <div class="gantt-actual-bar"
                      :style="{ left: `${ganttActualBar(row).left}px`, width: `${ganttActualBar(row).width}px` }"
                      :title="`实际：${row.actual_start_date} ~ ${row.actual_end_date}`" />
                    <span class="gantt-actual-label"
                      :style="{ left: `${ganttActualBar(row).left + ganttActualBar(row).width + 6}px` }">
                      {{ completionOf(row).rate }}%
                      <el-icon v-if="completionOf(row).over" class="rate-warning"><WarningFilled /></el-icon>
                    </span>
                  </template>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="!rows.length" class="empty">暂无计划，点击「批量新增行」或「导入 Excel」开始编写</div>
    </el-card>

    <el-dialog v-model="addRowsDialog" :title="addRowsDialogTitle" width="440px" align-center>
      <el-form label-width="90px" size="small">
        <el-form-item label="插入层级">
          <el-radio-group v-model="addRowsMode">
            <el-radio-button value="sibling">同级次</el-radio-button>
            <el-radio-button value="child" :disabled="!addRowsAnchor">下级次</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="addRowsIntent === 'batch'" label="新增行数">
          <el-input-number v-model="addRowsCount" :min="1" :max="50" controls-position="right" />
        </el-form-item>
      </el-form>
      <div class="hint">
        <template v-if="addRowsAnchor">
          同级次：与「{{ addRowsAnchor.wbs }} {{ addRowsAnchor.title }}」使用相同上级；下级次：以该行为上级。
          分类、上级任务和任务名称前缀会自动带出，WBS 与序号将按新层级重新调整。
        </template>
        <template v-else>未选中行，将追加到清单末尾并重新调整 WBS 与序号。</template>
      </div>
      <template #footer>
        <el-button @click="addRowsDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmAddRows">确定</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="dialog" :title="editing?._new ? '新增任务卡片' : '任务卡片编辑'" width="780px" top="4vh"
      class="card-dialog">
      <div class="card-grid">
        <el-card shadow="never" class="edit-card">
          <template #header><span class="card-title">基础信息</span></template>
          <el-form :model="form" :disabled="rolledUp" label-width="86px" size="small">
            <el-form-item label="项目" required>
              <el-select v-model="form.project" placeholder="请选择项目" style="width:100%">
                <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
              </el-select>
            </el-form-item>
            <el-form-item label="WBS">
              <el-input :model-value="editing?.wbs || '保存后生成'" disabled />
            </el-form-item>
            <el-form-item label="序号">
              <el-input v-model="form.seq_no" placeholder="如 1.2，自动推导上级" @change="onFormSeqChange" />
            </el-form-item>
            <el-form-item label="分类">
              <el-input v-model="form.category" placeholder="请输入分类" />
            </el-form-item>
            <el-form-item label="状态">
              <el-select v-model="form.status" style="width:100%">
                <el-option v-for="s in statusOptions" :key="s.value" :value="s.value" :label="s.label" />
              </el-select>
            </el-form-item>
            <el-form-item label="上级任务" required>
              <el-select v-model="form.parent_id" placeholder="请先选择上级任务" style="width:100%">
                <el-option value="__root__" label="一级任务（无上级）" />
                <el-option v-for="p in parentOptions" :key="p.id" :value="p.id" :label="optionLabel(p)" />
              </el-select>
              <div v-if="editing?._new" class="hint">非一级任务请先选择上级；选择后任务名称会自动带上直接上级名称</div>
            </el-form-item>
            <el-form-item label="任务名称" required>
              <el-input v-model="form.title" maxlength="255" :disabled="editing?._new && !form.parentReady"
                :placeholder="editing?._new && !form.parentReady ? '请先选择上级任务' : '请输入任务名称'" />
            </el-form-item>
            <el-form-item v-for="key in personKeys" :key="key"
              :label="key === 'owner' ? '负责人' : (key === 'assistant1' ? '配合人1' : '配合人2')">
              <el-select v-model="form[codeFieldOf(key)]" :multiple="multiPersonKeys.includes(key)" filterable clearable
                collapse-tags collapse-tags-tooltip placeholder="请选择人员"
                @change="syncFormPersonNames(key, $event)">
                <el-option v-for="o in personOptionsWith(form[codeFieldOf(key)], form.project, form[key])"
                  :key="o.value" :value="o.value" :label="o.label" />
              </el-select>
            </el-form-item>
            <el-form-item v-for="key in planCodeKeys" :key="key" :label="planFieldLabel(key)">
              <el-input :model-value="planCodeLabel(form, key)" disabled placeholder="选择人员后自动生成" />
            </el-form-item>
            <el-form-item label="排序"><el-input-number v-model="form.sort" :min="0" style="width:100%" /></el-form-item>
          </el-form>
        </el-card>
        <el-card shadow="never" class="edit-card">
          <template #header><span class="card-title">时间与工作量</span></template>
          <el-form :model="form" :disabled="rolledUp" label-width="86px" size="small">
            <el-form-item label="开始时间">
              <el-date-picker v-model="form.start_date" type="date" value-format="YYYY-MM-DD" style="width:100%"
                :disabled="rolledUp || isPlanDateLocked(form.status)"
                :cell-class-name="(d) => planDateCellClass(d, form.project)" />
            </el-form-item>
            <el-form-item label="完成时间">
              <el-date-picker v-model="form.end_date" type="date" value-format="YYYY-MM-DD" style="width:100%"
                :disabled="rolledUp || isPlanDateLocked(form.status)"
                :cell-class-name="(d) => planDateCellClass(d, form.project)" />
            </el-form-item>
            <el-form-item label="实际开始">
              <el-date-picker v-model="form.actual_start_date" type="date" value-format="YYYY-MM-DD"
                style="width:100%" :disabled="rolledUp" />
            </el-form-item>
            <el-form-item label="实际完成">
              <el-date-picker v-model="form.actual_end_date" type="date" value-format="YYYY-MM-DD"
                style="width:100%" :disabled="rolledUp" />
            </el-form-item>
            <el-form-item label="实际工时">
              <el-input :model-value="editing ? fmtHours(actualHoursOf(editing)) : 0" disabled />
            </el-form-item>
            <el-form-item label="调整工时">
              <el-input-number v-model="form.adjusted_hours" :min="-1000000" :max="1000000" :precision="2"
                :step="1" :disabled="rolledUp" style="width:100%" />
            </el-form-item>
            <el-form-item label="完成比例">
              <div class="rate-readonly">
                <span>{{ editing ? completionOf(editing).rate : 0 }}%</span>
                <el-tooltip v-if="editing && completionOf(editing).over" content="实际工时超过计划工时，按 100% 显示"
                  placement="top">
                  <el-icon class="rate-warning"><WarningFilled /></el-icon>
                </el-tooltip>
              </div>
            </el-form-item>
            <el-form-item label="工时">
              <el-input-number v-model="form.hours" :min="0" :step="1" style="width:100%"
                :disabled="rolledUp || autoCalc" />
            </el-form-item>
            <el-form-item label="人天">
              <el-input-number :model-value="form.man_days" :min="0" :step="0.5" style="width:100%" disabled />
            </el-form-item>
            <div v-if="rolledUp" class="hint">该任务有下级，时间/实际日期/工时/人天/调整工时由下级自动汇总。</div>
            <div v-else-if="autoCalc" class="hint">已按日历根据起止日期自动计算工时与人天。</div>
            <div v-else class="hint">无起止日期时人天默认为 0。</div>
          </el-form>
        </el-card>
        <el-card v-if="planCustomFields.length" shadow="never" class="edit-card span-2">
          <template #header><span class="card-title">自定义字段（项目计划）</span></template>
          <el-form :model="form.custom_fields" :disabled="rolledUp" label-width="110px" size="small">
            <el-form-item v-for="f in planCustomFields" :key="f.key" :label="f.label"
              :required="planRequired.includes(f.key)">
              <el-input-number v-if="f.type === 'number'" v-model="form.custom_fields[f.key]"
                :controls="false" :precision="2" style="width:100%" />
              <el-date-picker v-else-if="f.type === 'date'" v-model="form.custom_fields[f.key]" type="date"
                value-format="YYYY-MM-DD" style="width:100%" />
              <el-input v-else-if="f.type === 'textarea'" v-model="form.custom_fields[f.key]" type="textarea"
                :rows="2" />
              <el-input v-else v-model="form.custom_fields[f.key]" />
            </el-form-item>
          </el-form>
        </el-card>
        <el-card shadow="never" class="edit-card span-2">
          <template #header><span class="card-title">依赖与备注</span></template>
          <el-form :model="form" :disabled="rolledUp" label-width="86px" size="small">
            <el-form-item label="前置任务">
              <el-select v-model="form.predecessor" multiple filterable style="width:100%" placeholder="可多选">
                <el-option v-for="opt in rowOptions" :key="opt.value" :value="opt.value" :label="opt.label"
                  :disabled="opt.value === editing?.id" />
              </el-select>
            </el-form-item>
            <el-form-item label="会议看板">
              <el-switch v-model="form.meeting_board" active-text="是" inactive-text="否" />
              <span class="tip" style="margin-left:8px">标记为“是”后将显示在工作台会议看板</span>
            </el-form-item>
            <el-form-item label="备注"><el-input v-model="form.note" type="textarea" :rows="3" /></el-form-item>
            <el-form-item label="跟踪记录"><TrackRecords v-model="form.track" /></el-form-item>
          </el-form>
        </el-card>
      </div>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button v-if="canPlan('PLAN_SAVE')" type="primary" :disabled="rolledUp" :loading="saving"
          @click="saveCard">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="batchDialog" title="批量行内修改" width="420px">
      <el-form label-width="90px">
        <el-form-item label="目标字段">
          <el-select v-model="batchField" style="width:100%" @change="onBatchFieldChange">
            <el-option v-for="f in batchEditableFields" :key="f.key" :value="f.key" :label="f.label" />
          </el-select>
        </el-form-item>
        <el-form-item label="目标值">
          <el-select v-if="batchOptions.length" v-model="batchValue" :multiple="batchIsPersonMulti"
            filterable collapse-tags collapse-tags-tooltip style="width:100%"
            :placeholder="batchIsDate ? '请选择日期' : '请选择'">
            <el-option v-for="o in batchOptions" :key="o.value" :value="o.value" :label="o.label" />
          </el-select>
          <el-date-picker v-else-if="batchIsDate" v-model="batchValue" type="date" value-format="YYYY-MM-DD"
            style="width:100%" />
          <el-input v-else v-model="batchValue" placeholder="请输入" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="batchDialog = false">取消</el-button>
        <el-button v-if="canPlan('PLAN_BATCH_EDIT')" type="primary" :loading="batchSaving" :disabled="!batchValue"
          @click="applyBatch">应用到 {{ selection.filter((r) => !r._new).length }} 行</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="columnSettingDialog" title="列设置" width="420px">
      <div class="tip" style="margin-bottom:10px">勾选显示的列；在表头上按住鼠标拖拽可调整列顺序。按项目保存后，下次打开该项目自动生效。</div>
      <el-checkbox-group v-model="shownColumnKeys" class="column-settings">
        <el-checkbox v-for="col in columns" :key="col.key" :value="col.key">{{ col.label }}</el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="columnSettingDialog = false">关闭</el-button>
        <el-button type="primary" :loading="columnSettingSaving" @click="saveColumnSettingsNow">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="logDialog" :title="logTitle" width="760px">
      <el-table :data="logList" size="small" border max-height="480">
        <el-table-column label="时间" width="150">
          <template #default="{ row }">{{ fmtTime(row.changed_at) }}</template>
        </el-table-column>
        <el-table-column prop="field_label" label="字段" width="110" />
        <el-table-column prop="before_value" label="原值" show-overflow-tooltip />
        <el-table-column prop="after_value" label="新值" show-overflow-tooltip />
        <el-table-column prop="changed_by" label="操作人" width="110" />
      </el-table>
    </el-dialog>

    <!-- Excel 导入 -->
    <el-dialog v-model="planImportDialog" title="导入项目计划" width="720px" destroy-on-close>
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
        title="导入为新增计划，不会覆盖现有计划；重复导入会产生重复行" />
      <div class="toolbar">
        <input ref="planXlsxInput" type="file" accept=".xlsx" style="display:none" @change="pickPlanImportFile" />
        <el-button :loading="planImportBusy" @click="$refs.planXlsxInput.click()">选择 Excel 文件</el-button>
        <span v-if="planImportFile" class="tip">{{ planImportFile.name }}（{{ planImportHeaders.length }} 列）</span>
      </div>
      <template v-if="planImportHeaders.length">
        <div class="imp-title">字段对照（必填项需指定来源列）</div>
        <el-table :data="planImportFieldsList" size="small" border max-height="320">
          <el-table-column label="系统字段" width="150">
            <template #default="{ row }">
              <span>{{ row.label }}</span>
              <span v-if="['project','title'].includes(row.key)" style="color:#e6a23c"> *</span>
            </template>
          </el-table-column>
          <el-table-column label="Excel 列">
            <template #default="{ row }">
              <el-select v-model="planImportMapping[row.key]" clearable filterable placeholder="不导入"
                style="width:100%">
                <el-option v-for="h in planImportHeaders" :key="h.col" :value="h.label"
                  :label="`${h.label}（第${h.col}列）`" />
              </el-select>
            </template>
          </el-table-column>
        </el-table>
        <div class="tip" style="margin-top:8px">
          带「序号」列（如 1、1.2、1.2.1）可自动识别父子层级并生成 WBS；有起止日期时工时/人天按工作日历自动计算。导出的 Excel 可直接重新导入。
        </div>
        <div style="margin-top:12px; text-align:right">
          <el-button type="primary" :loading="planImportBusy" @click="doPlanImport">开始导入</el-button>
        </div>
      </template>
      <template v-if="planImportResult">
        <el-alert :type="planImportResult.failed ? 'warning' : 'success'" :closable="false" show-icon
          style="margin-top:14px"
          :title="planImportResult.message || `导入完成：成功 ${planImportResult.imported} 条，失败 ${planImportResult.failed} 条`" />
        <div v-if="planImportResult.message" class="tip" style="margin-top:4px">
          成功 {{ planImportResult.imported }} 条，失败 {{ planImportResult.failed }} 条
        </div>
        <div v-if="planImportResult.errors?.length" class="imp-errors">
          <div v-for="(e, i) in planImportResult.errors.slice(0, 10)" :key="i">
            第 {{ e.row }} 行 · {{ e.field }}：{{ e.message }}
          </div>
          <div v-if="planImportResult.errors.length > 10" class="tip">仅显示前 10 条，完整信息见失败清单</div>
        </div>
        <div v-if="planImportResult.failUrl" style="margin-top:10px">
          <el-button tag="a" :href="planImportResult.failUrl" download type="primary" plain>下载失败记录 Excel</el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="versionChangeDialog" title="变更计划版本" width="480px" align-center>
      <div class="tip">选择要复制的版本；确认后系统会复制一份该版本到当前清单，修改并保存后生成新版本。</div>
      <el-select v-model="selectedSourceVersion" placeholder="请选择版本" style="width:100%; margin-top:12px">
        <el-option v-for="v in activeVersionOptions" :key="v.id" :value="v.id" :label="versionLabel(v)" />
      </el-select>
      <template #footer>
        <el-button @click="versionChangeDialog = false">取消</el-button>
        <el-button type="primary" :loading="versionBusy" :disabled="!selectedSourceVersion"
          @click="confirmVersionChange">确认</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.plan-page { padding: 12px; }
.topbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.brand { font-size: 18px; font-weight: 700; }
.ops { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ops-label { font-size: 12px; color: var(--el-text-color-secondary); }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 12px; }
.kpi { background: var(--el-bg-color); border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 14px 16px; }
.kpi .num { font-size: 26px; font-weight: 700; color: var(--el-color-primary); }
.kpi .lbl { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.hd { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.hd-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.version-compare { margin-bottom: 12px; padding: 10px; border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px; background: var(--el-fill-color-blank); }
.compare-title { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;
  font-weight: 600; }
.compare-diff { color: var(--el-color-warning); font-weight: 700; }
.hint { font-size: 12px; color: var(--el-text-color-secondary); }
.empty { color: var(--el-text-color-disabled); font-size: 13px; padding: 16px 0; }
.cell { min-height: 24px; padding: 2px 4px; cursor: text; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell.disabled { cursor: not-allowed; color: var(--el-text-color-placeholder); }
.plan-table .el-table__cell.cell-readonly { background: var(--el-fill-color-lighter) !important; }
.plan-table .el-table__cell.cell-readonly > .cell,
.plan-table .el-table__cell.cell-readonly > span,
.plan-table .el-table__cell.cell-readonly .wbs {
  color: var(--el-text-color-placeholder) !important;
  cursor: not-allowed;
}
.title-cell { font-weight: 500; }
.wbs { color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.track-cell { display: flex; flex-direction: column; line-height: 1.4; overflow: hidden; }
.track-cell-date { color: var(--el-color-primary); font-weight: 600; font-size: 12px; }
.track-cell-text { color: var(--el-text-color-primary); font-size: 12px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.tip { font-size: 12px; color: var(--el-text-color-secondary); }
.wbs-expand { display: inline-block; min-width: 12px; margin-right: 4px;
  color: var(--el-color-primary); font-weight: 700; cursor: pointer; }
.imp-title { font-weight: 600; margin: 12px 0 8px; }
.imp-errors { margin-top: 8px; max-height: 120px; overflow: auto; font-size: 12px;
  color: var(--el-color-danger); line-height: 1.7; }
.status-cell { display: flex; align-items: center; }
.column-settings { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.plan-grid :deep(.plan-table th.el-table__cell[draggable='true']) { cursor: grab; }
.plan-grid :deep(.plan-table th.el-table__cell[draggable='true']:active) { cursor: grabbing; }
:deep(.plan-table .el-table__fixed-right td.el-table__cell) {
  background-color: var(--el-bg-color) !important;
}
/* 统一行背景：淡色斑马纹 + 轻微悬停高亮 */
:deep(.plan-table .el-table__body tr.el-table__row--striped > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-fill-color-light) 55%, var(--el-bg-color));
}
:deep(.plan-table .el-table__body tr:hover > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-color-primary) 8%, var(--el-bg-color));
}
:deep(.plan-table tr.summary-row > td.el-table__cell) { font-weight: 600; }
:deep(.plan-table tr.dirty-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-left tr.dirty-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-right tr.dirty-row > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-color-warning) 16%, var(--el-bg-color)) !important;
}
:deep(.plan-table tr.locate-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-left tr.locate-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-right tr.locate-row > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-color-warning) 24%, var(--el-bg-color)) !important;
}
:deep(.plan-table tr.selected-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-left tr.selected-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-right tr.selected-row > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-color-primary) 13%, var(--el-bg-color)) !important;
}
:deep(.plan-table tr.editing-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-left tr.editing-row > td.el-table__cell),
:deep(.plan-table .el-table__fixed-right tr.editing-row > td.el-table__cell) {
  background: color-mix(in srgb, var(--el-color-primary) 22%, var(--el-bg-color)) !important;
  box-shadow: inset 3px 0 0 var(--el-color-primary);
}
:deep(.plan-table tr.editing-row .el-input__wrapper),
:deep(.plan-table tr.editing-row .el-select__wrapper),
:deep(.plan-table tr.editing-row .el-date-editor) {
  background-color: var(--el-fill-color-blank) !important;
}
.plan-grid { display: flex; min-height: 360px; }
.plan-grid.dragging { user-select: none; cursor: col-resize; }
.list-pane { flex: 0 0 auto; min-width: 0; min-height: 0; }
.pane-divider { flex: 0 0 10px; position: relative; cursor: col-resize; display: flex;
  align-items: center; justify-content: center; }
.pane-divider::before { content: ''; position: absolute; top: 0; bottom: 0; left: 4px; width: 2px;
  background: var(--el-border-color); border-radius: 2px; }
.pane-divider:hover::before, .plan-grid.dragging .pane-divider::before { background: var(--el-color-primary); }
.divider-grip { width: 4px; height: 28px; border-radius: 2px; background: var(--el-border-color);
  position: relative; z-index: 1; }
.pane-divider:hover .divider-grip, .plan-grid.dragging .divider-grip { background: var(--el-color-primary); }
.gantt-pane { position: relative; flex: 1; min-width: 300px; min-height: 0;
  border: 1px solid var(--el-border-color-lighter); border-radius: 4px; overflow: hidden; }
.gantt-pane .gantt-hide { position: absolute; right: 6px; top: 7px; z-index: 5; height: 26px; padding: 0 9px; }
.plan-grid :deep(.plan-table) { height: 100%; }
.plan-grid :deep(.plan-table th.el-table__cell) { height: 42px; padding: 0; position: relative; }
.plan-grid :deep(.col-resize-handle) { position: absolute; top: 0; right: -3px; width: 6px; height: 100%;
  cursor: col-resize; z-index: 4; }
.plan-grid :deep(.col-resize-handle::after) { content: ''; position: absolute; top: 8px; bottom: 8px; left: 2px;
  width: 2px; border-radius: 1px; background: transparent; }
.plan-grid :deep(.col-resize-handle:hover::after) { background: var(--el-color-primary); }
.plan-grid :deep(.plan-table td.el-table__cell) { height: 34px; padding: 0; }
.plan-grid :deep(.plan-table .el-table__row) { height: 34px; }
.gantt-scroll { width: 100%; height: 100%; overflow: auto; }
.gantt-head { position: sticky; top: 0; z-index: 2; height: 42px; background: var(--el-bg-color); }
.gantt-months { display: flex; height: 22px; }
.gantt-month { flex: none; line-height: 22px; text-align: center; font-size: 11px;
  border-right: 1px solid var(--el-border-color); }
.gantt-days { display: flex; height: 20px; border-top: 1px solid var(--el-border-color-lighter); }
.gantt-day { flex: none; line-height: 20px; text-align: center; font-size: 10px;
  color: var(--el-text-color-secondary); border-right: 1px solid var(--el-border-color-lighter); }
.gantt-day.weekend, .gantt-grid-cell.weekend { background: var(--el-fill-color-light); }
.gantt-row { height: 34px; border-top: 1px solid var(--el-border-color-lighter); cursor: default; }
.gantt-row.dirty-row { background: color-mix(in srgb, var(--el-color-warning) 16%, var(--el-bg-color)); }
.gantt-row.selected-row { background: color-mix(in srgb, var(--el-color-primary) 13%, var(--el-bg-color)); }
.gantt-row.editing-row {
  background: color-mix(in srgb, var(--el-color-primary) 22%, var(--el-bg-color));
  box-shadow: inset 3px 0 0 var(--el-color-primary);
}
.gantt-track { position: relative; display: flex; height: 33px; }
.gantt-grid-cell { flex: none; height: 100%; border-right: 1px solid var(--el-border-color-lighter); }
.gantt-bar { position: absolute; top: 9px; height: 16px; border-radius: 8px; overflow: hidden;
  background: var(--el-color-primary); opacity: 0.92; }
.gantt-bar.summary { background: var(--el-color-success); }
.gantt-bar-progress { position: absolute; inset: 0 auto 0 0;
  background: color-mix(in srgb, #000 26%, transparent); border-radius: 8px 0 0 8px; }
.gantt-bar-label { position: relative; z-index: 1; display: block; max-width: 100%; padding: 0 6px; color: #fff;
  font-size: 10px; line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.summary-row .cell { cursor: not-allowed; color: var(--el-text-color-placeholder); }
.gantt-actual-bar { position: absolute; top: 26px; height: 5px; border-radius: 3px;
  background: var(--el-color-warning); opacity: 0.95; }
.gantt-actual-label { position: absolute; top: 19px; height: 14px; font-size: 10px; line-height: 14px;
  color: var(--el-color-warning); white-space: nowrap; }
.rate-cell { display: inline-flex; align-items: center; gap: 3px; }
.rate-readonly { display: inline-flex; align-items: center; gap: 5px; }
.rate-warning { color: var(--el-color-danger); font-size: 13px; vertical-align: -1px; }
.warn-cell { display: inline-flex; align-items: center; gap: 4px; }
.warn-icon { font-size: 14px; vertical-align: -1px; }
.warn-warning { color: var(--el-color-warning); }
.warn-danger { color: var(--el-color-danger); }
.card-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.edit-card .el-form-item { margin-bottom: 12px; }
.span-2 { grid-column: 1 / -1; }
.card-title { font-weight: 600; }
:global(.plan-cal-holiday .el-date-table-cell__text) {
  position: relative;
  color: #f56c6c !important;
  background: #fef0f0;
  border-radius: 4px;
}
:global(.plan-cal-holiday .el-date-table-cell__text::after) {
  content: '休';
  position: absolute;
  top: -5px;
  right: -3px;
  font-size: 9px;
  line-height: 1;
  padding: 0 1px;
  border-radius: 2px;
  color: #fff;
  background: #f56c6c;
}
:global(.plan-cal-workday .el-date-table-cell__text) {
  position: relative;
  color: #67c23a !important;
  background: #f0f9eb;
  border-radius: 4px;
}
:global(.plan-cal-workday .el-date-table-cell__text::after) {
  content: '班';
  position: absolute;
  top: -5px;
  right: -3px;
  font-size: 9px;
  line-height: 1;
  padding: 0 1px;
  border-radius: 2px;
  color: #fff;
  background: #409eff;
}
</style>
