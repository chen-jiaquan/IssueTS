<script setup lang="ts">
import { inject, onMounted, reactive, ref, watch } from 'vue'
import { api, extendedApi, USE_MOCK, tokens } from '../../core/api'
import type { IssueFieldConfig, PersonnelRecord } from '../../core/api'
import { mobileNavigationKey, type MobileNavigationTarget } from '../../core/navigation'
import { ISSUE_WRITABLE_FIELDS, PRIORITY_CODES, STATUS_CODES } from '../../core/constants'
import { platform } from '../../platform'
import type { Issue, IssueDetail, IssueList, DictRecord, Project, CurrentUser, TrackRecord } from '../../core/dto'

// M2 问题跟踪闭环：列表筛选 → 详情 → 编辑 → 图片 → 日志 → 订阅。
// 字段沿用 ISSUE_WRITABLE_FIELDS（含 version 乐观锁、image_url、custom_fields）；权限由服务端裁决。
const list = ref<IssueList>({ list: [], total: 0, page: 1, pageSize: 50 })
const detail = ref<IssueDetail | null>(null)
const detailOpen = ref(false)
const detailSeq = ref<number | null>(null)
const detailLoading = ref(false)
const detailNotice = ref('')
const logs = ref<unknown[]>([])
const loading = ref(false)
const message = ref('')
const DEFAULT_STATUSES = ['未开始', '进行中']
const PRIORITY_LABELS: Record<string, string> = { C: '关键', H: '高', M: '中', L: '低' }
const filters = reactive({
  q: '', code: '', project: '',
  status: DEFAULT_STATUSES.slice() as string[],
  priority: [] as string[],
})
const multiOpen = ref<'' | 'status' | 'priority'>('')
function toggleMultiDropdown(key: 'status' | 'priority'): void {
  multiOpen.value = multiOpen.value === key ? '' : key
}
function toggleFilterValue(key: 'status' | 'priority', value: string): void {
  const list = filters[key]
  filters[key] = list.includes(value) ? list.filter((v) => v !== value) : list.concat(value)
  loadNow()
}
function clearFilterValues(key: 'status' | 'priority'): void {
  filters[key] = []
  loadNow()
}
function matchesMulti(value: unknown, selected: string[]): boolean {
  if (!selected.length) return true
  return selected.includes(String(value ?? ''))
}
let filterTimer: ReturnType<typeof setTimeout> | null = null
function clearFilterTimer(): void {
  if (filterTimer) {
    clearTimeout(filterTimer)
    filterTimer = null
  }
}
function onFilterInput(): void {
  clearFilterTimer()
  note('按条件过滤中…')
  filterTimer = setTimeout(() => {
    filterTimer = null
    void loadIssues()
  }, 300)
}
function loadNow(): void {
  clearFilterTimer()
  void loadIssues()
}
const editing = reactive<Partial<Issue>>({})
const editValues = editing as unknown as Record<string, unknown>
const selected = ref<number[]>([])
const batchPatch = reactive<Partial<Issue>>({ status: '', priority: '' })
const track = ref<TrackRecord[]>([])
const editTrack = ref<TrackRecord[]>([])
const trackDraft = reactive<TrackRecord>({ date: '', text: '', by: '' })
const trackEditIndex = ref(-1)
const projects = ref<Project[]>([])
const profile = ref<CurrentUser | null>(null)
const fieldConfig = ref<IssueFieldConfig>({ fields: [], dicts: {}, personnel: [], projects: [], customFields: [] })
type FieldView = {
  key: string
  label: string
  type: string
  required: boolean
  custom: boolean
  value: unknown
  options: Array<{ value: string; label: string }>
}
const formFields = ref<FieldView[]>([])
const createFields = ref<FieldView[]>([])
const newValues = reactive<Record<string, unknown>>({})
const createOpen = ref(false)
const editMode = ref(false)

function note(text: string) { message.value = text }

function hasPerm(code: string): boolean {
  const user = profile.value
  if (user?.role_code === 'R01' || user?.role === '管理员') return true
  const perms = user?.perms || []
  const rawButtons = user?.button_permissions as unknown
  const buttons = Array.isArray(rawButtons)
    ? rawButtons.map(String)
    : Object.keys(rawButtons || {}).filter((k) => !!(rawButtons as Record<string, boolean>)[k])
  return perms.includes(code) || buttons.includes(code)
}
const canCreate = () => hasPerm('ISSUE_CREATE')
const canEdit = () => hasPerm('ISSUE_EDIT')

const PERSON_KEYS = ['reporter', 'owner', 'developer']

function trimText(v: unknown): string { return String(v ?? '').trim() }
function lowerText(v: unknown): string { return trimText(v).toLowerCase() }
function firstProject(v: unknown): string { return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '') }
function projectCompanyOf(projectList: Project[], project: unknown): string {
  const code = firstProject(project)
  if (!code) return ''
  return trimText(projectList.find((p) => String(p.code ?? '') === code)?.company_name)
}
function fmtDate(v: unknown): string {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v as string)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function todayStr(): string { return fmtDate(new Date()) }
function normalizeTrack(list: unknown): TrackRecord[] {
  return Array.isArray(list)
    ? list.filter((t) => t && typeof t === 'object')
      .map((t) => {
        const item = t as Record<string, unknown>
        return {
          date: trimText(item.date),
          text: trimText(item.text),
          by: trimText(item.by),
        }
      })
      .filter((t) => !!t.date || !!t.text || !!t.by)
    : []
}
function resetTrackDraft(): void {
  trackDraft.date = todayStr()
  trackDraft.text = ''
  trackDraft.by = trimText(profile.value?.person)
  trackEditIndex.value = -1
}
function addTrackRecord(list: TrackRecord[]): void {
  const text = trimText(trackDraft.text)
  if (!text) { note('请填写跟踪记录内容'); return }
  const rec: TrackRecord = { date: trackDraft.date || todayStr(), text, by: trimText(trackDraft.by) }
  if (trackEditIndex.value >= 0 && trackEditIndex.value < list.length) {
    list.splice(trackEditIndex.value, 1, rec)
    note('跟踪记录已修改')
  } else {
    list.push(rec)
  }
  resetTrackDraft()
}
function editTrackRecord(list: TrackRecord[], i: number): void {
  const r = list[i]
  if (!r) return
  trackDraft.date = r.date || todayStr()
  trackDraft.text = r.text || ''
  trackDraft.by = r.by || ''
  trackEditIndex.value = i
}
function removeTrackRecord(list: TrackRecord[], i: number): void {
  if (i < 0 || i >= list.length) return
  list.splice(i, 1)
  if (trackEditIndex.value === i) resetTrackDraft()
  else if (trackEditIndex.value > i) trackEditIndex.value--
}
function cancelTrackEdit(): void { resetTrackDraft() }

function allPersonnelOptions(personnel: PersonnelRecord[]): Array<{ value: string; label: string }> {
  const map = new Map<string, { value: string; label: string }>()
  for (const p of personnel || []) {
    const code = trimText(p.code)
    const name = trimText(p.name)
    if (!code || !name || map.has(lowerText(code))) continue
    map.set(lowerText(code), { value: code, label: name })
  }
  return [...map.values()]
}
function personnelOptionsFor(project: unknown, personnel: PersonnelRecord[], projectList: Project[]): Array<{ value: string; label: string }> {
  const code = firstProject(project)
  const company = projectCompanyOf(projectList, code)
  const allowed = (personnel || []).filter((p) => {
    if (p.enabled === false) return false
    if (!code) return true
    const codes = Array.isArray(p.projects) ? p.projects : []
    return codes.includes('ALL') || codes.includes(code) || (!!company && trimText(p.company_name) === company)
  })
  return allPersonnelOptions(allowed)
}
function personnelCodeOf(name: unknown, project: unknown, personnel: PersonnelRecord[], projectList: Project[]): string {
  const target = trimText(name)
  if (!target) return ''
  const company = projectCompanyOf(projectList, project)
  const projectCodes = (Array.isArray(project) ? project : [project]).filter(Boolean).map(String)
  const candidates = (personnel || []).filter((p) => trimText(p.name) === target && trimText(p.code))
  if (!candidates.length) return ''
  const score = (p: PersonnelRecord): number => {
    const own = Array.isArray(p.projects) ? p.projects : []
    let s = 0
    if (company && trimText(p.company_name) === company) s += 2
    if (projectCodes.some((c) => own.includes(c))) s += 1
    if (own.includes('ALL')) s += 1
    return s
  }
  const sorted = [...candidates].sort((a, b) => score(b) - score(a) || lowerText(a.code).localeCompare(lowerText(b.code)))
  const best = sorted[0]
  const second = sorted[1]
  if (second && score(best) === score(second)) return ''
  return trimText(best.code)
}
function personnelNameOf(code: unknown, personnel: PersonnelRecord[], fallback: unknown = ''): string {
  const key = lowerText(code)
  const found = key ? (personnel || []).find((p) => lowerText(p.code) === key) : undefined
  return trimText(found?.name) || trimText(fallback) || (key ? trimText(code) : '')
}
function withHistory(
  options: Array<{ value: string; label: string }>,
  value: unknown,
  labelOf?: (code: string) => string,
): Array<{ value: string; label: string }> {
  const current = value === undefined || value === null ? '' : String(value)
  if (!current || options.some((o) => String(o.value) === current)) return options
  return [{ value: current, label: labelOf ? labelOf(current) : current }, ...options]
}

function activeProjects(): Project[] {
  return projects.value.length ? projects.value : (fieldConfig.value.projects || [])
}

function fieldOptions(field: { key: string }, source: Record<string, unknown>): Array<{ value: string; label: string }> {
  const cfg = fieldConfig.value
  const project = String(source.project || filters.project || tokens.loginProject || '')
  const projectList = activeProjects()
  if (field.key === 'project') {
    return withHistory(
      projectList.map((p) => ({ value: p.code, label: `${p.code} ${p.name || p.code}` })),
      source.project,
    )
  }
  if (PERSON_KEYS.includes(field.key)) {
    const base = personnelOptionsFor(project, cfg.personnel, projectList)
    const codeKey = `${field.key}_code`
    let current = trimText(source[codeKey])
    if (!current && source[field.key]) current = personnelCodeOf(source[field.key], project, cfg.personnel, projectList)
    if (current && !base.some((o) => String(o.value) === current)) {
      return [
        { value: current, label: personnelNameOf(current, cfg.personnel, source[field.key] || current) },
        ...base,
      ]
    }
    return base
  }
  const items = (cfg.dicts[field.key] || []).filter((d) => !d.project_code || (project && d.project_code === project))
  return withHistory(items.map((d) => ({ value: d.value, label: d.label ?? d.value })), source[field.key])
}

function buildFields(source: Record<string, unknown>): FieldView[] {
  const cfg = fieldConfig.value
  const dateKeys = new Set([
    ...cfg.fields.filter((f) => f.type === 'date').map((f) => f.key),
    ...cfg.customFields.filter((f) => f.type === 'date').map((f) => f.key),
  ])
  const customFields = (source.custom_fields || {}) as Record<string, unknown>
  const allFields: Array<{ key: string; label: string; type?: string; required?: boolean; custom: boolean }> = [
    ...cfg.fields.filter((f) => f.key !== 'track' && !f.custom).map((f) => ({ ...f, custom: false })),
    ...cfg.customFields.filter((f) => f.module !== 'plan').map((f) => ({ ...f, custom: true })),
  ]
  return allFields.map((f) => {
    // 与 web 对齐：meeting_board 及 boolean 字段固定用开关，不生成下拉选项，
    // 避免 withHistory 把 true/false 转成伪历史项而渲染成下拉框。
    const type = f.key === 'meeting_board' || f.type === 'boolean' ? 'boolean' : (f.type || 'text')
    const raw = f.custom ? customFields[f.key] : source[f.key]
    let value: unknown = raw === undefined || raw === null ? '' : raw
    if (PERSON_KEYS.includes(f.key)) {
      const codeKey = `${f.key}_code`
      const code = trimText(source[codeKey]) || personnelCodeOf(raw, source.project, cfg.personnel, activeProjects())
      value = code || value
    }
    if (type === 'boolean') value = !!value
    else if (dateKeys.has(f.key)) value = fmtDate(value)
    return {
      key: f.key,
      label: f.label || f.key,
      type,
      required: !!f.required,
      custom: !!f.custom,
      value,
      options: type === 'boolean' ? [] : fieldOptions(f, source),
    }
  })
}

function payloadFrom(fields: FieldView[], source: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  const custom: Record<string, unknown> = {}
  for (const f of fields) {
    if (PERSON_KEYS.includes(f.key)) continue
    const value = source[f.key]
    if (f.type === 'boolean') payload[f.key] = !!value
    else if (value !== undefined && value !== null && String(value).trim() !== '') payload[f.key] = value
    if (f.custom && value !== undefined && value !== null && String(value).trim() !== '') custom[f.key] = value
  }
  if (Object.keys(custom).length) payload.custom_fields = custom
  for (const key of PERSON_KEYS) {
    const codeKey = `${key}_code`
    const code = trimText(source[codeKey]) || personnelCodeOf(source[key], source.project, fieldConfig.value.personnel, activeProjects())
    if (code) {
      payload[key] = personnelNameOf(code, fieldConfig.value.personnel, source[key])
      payload[codeKey] = code
    }
  }
  return payload
}

function onFieldChange(key: string, value: unknown, target: Record<string, unknown>): void {
  if (PERSON_KEYS.includes(key)) {
    const code = String(value || '')
    target[`${key}_code`] = code
    target[key] = code ? personnelNameOf(code, fieldConfig.value.personnel, target[key] || code) : ''
  } else {
    target[key] = value
  }
  if ((key === 'resolved_at' || key === 'customer_test') && target.resolved_at && target.customer_test === '是') {
    target.status = '已解决'
  }
}
function selectValue(key: string, target: Record<string, unknown>): string {
  const boundKey = PERSON_KEYS.includes(key) ? `${key}_code` : key
  return String(target[boundKey] ?? '')
}
function onEditSelect(key: string, e: Event): void {
  onFieldChange(key, (e.target as HTMLSelectElement).value, editValues)
}
function onCreateSelect(key: string, e: Event): void {
  onFieldChange(key, (e.target as HTMLSelectElement).value, newValues)
}

async function loadMeta(): Promise<void> {
  try {
    const [cfg, personnelArchive] = await Promise.all([
      api.issueFieldConfig(),
      api.listPersonnel().catch(() => [] as PersonnelRecord[]),
    ])
    const merged = new Map<string, PersonnelRecord>()
    for (const p of personnelArchive) merged.set(lowerText(p.code), p)
    for (const p of cfg.personnel) {
      const key = lowerText(p.code)
      const prev = merged.get(key)
      merged.set(key, {
        ...prev,
        ...p,
        company_name: trimText(prev?.company_name) || trimText(p.company_name),
      })
    }
    cfg.personnel = [...merged.values()]
    fieldConfig.value = cfg
    projects.value = cfg.projects || []
    if (detail.value) formFields.value = buildFields(detail.value as unknown as Record<string, unknown>)
    if (createOpen.value) createFields.value = buildFields(newValues as Record<string, unknown>)
  } catch (e) { note(`字段元数据加载失败：${(e as Error).message}`) }
  try { profile.value = await api.me() } catch { /* 权限接口失败时按钮由服务端裁决 */ }
}

async function loadProjects(): Promise<void> {
  try {
    projects.value = await api.listProjects()
  } catch (e) { note(`项目列表加载失败：${(e as Error).message}`) }
}

function openCreate(): void {
  Object.keys(newValues).forEach((k) => delete newValues[k])
  newValues.project = filters.project || tokens.loginProject || ''
  newValues.priority = 'M'
  newValues.status = '未开始'
  const user = profile.value
  const reporterCode = trimText(user?.personnel_code)
    || personnelCodeOf(user?.person, newValues.project, fieldConfig.value.personnel, activeProjects())
  newValues.reporter = reporterCode
  newValues.reporter_code = reporterCode
  newValues.reported_at = fmtDate(new Date())
  resetTrackDraft()
  createFields.value = buildFields(newValues as Record<string, unknown>)
  createOpen.value = true
}

// 与 web 一致：登记时切换项目后，按新项目重算人员/字典候选，并清掉不再可选的历史填写。
watch(() => newValues.project, (project) => {
  if (!createOpen.value) return
  const projectList = activeProjects()
  for (const key of PERSON_KEYS) {
    const codeKey = `${key}_code`
    const allowed = personnelOptionsFor(project, fieldConfig.value.personnel, projectList)
    if (newValues[codeKey] && !allowed.some((o) => String(o.value) === String(newValues[codeKey]))) {
      newValues[codeKey] = ''
      newValues[key] = ''
    }
  }
  for (const key of Object.keys(fieldConfig.value.dicts)) {
    if (newValues[key] && !fieldOptions({ key }, newValues).some((o) => String(o.value) === String(newValues[key]))) {
      newValues[key] = ''
    }
  }
  createFields.value = buildFields(newValues as Record<string, unknown>)
})

async function submitCreate(): Promise<void> {
  const body = payloadFrom(createFields.value, newValues)
  if (!body.project || !body.desc || !body.priority || !body.status) {
    note('项目 / 需求描述 / 优先级 / 状态为必填项')
    return
  }
  try {
    const created = await api.createIssue(body as Partial<Issue>)
    note(`问题 ${created.code || `#${created.seq}`} 已登记`)
    createOpen.value = false
    await loadIssues()
  } catch (e) { note(`登记失败：${(e as Error).message}`) }
}

function toggleSelected(seq: number) {
  const i = selected.value.indexOf(seq)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(seq)
}

// 批量修改 / 批量删除（权限由服务端裁决）。
async function batchUpdate() {
  if (!selected.value.length) { note('请先勾选问题'); return }
  const patch: Partial<Issue> = {}
  if (batchPatch.status) patch.status = batchPatch.status
  if (batchPatch.priority) patch.priority = batchPatch.priority
  if (!Object.keys(patch).length) { note('请填写要批量修改的字段'); return }
  try {
    await api.batchUpdateIssues(selected.value, patch)
    note(`批量修改 ${selected.value.length} 条成功`)
    selected.value = []
    await loadIssues()
  } catch (e) { note(`批量修改失败：${(e as Error).message}`) }
}
async function batchDelete() {
  if (!selected.value.length) { note('请先勾选问题'); return }
  try {
    await api.batchDeleteIssues(selected.value)
    note(`批量删除 ${selected.value.length} 条成功`)
    selected.value = []
    await loadIssues()
  } catch (e) { note(`批量删除失败：${(e as Error).message}`) }
}

async function copyIssue() {
  if (!detail.value) return
  const text = `${detail.value.code || `#${detail.value.seq}`} ${detail.value.desc || ''}`.trim()
  try {
    await navigator.clipboard.writeText(text)
    note('问题编号与描述已复制到剪贴板')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.readOnly = true
    ta.style.cssText = 'position:fixed;left:10px;right:10px;top:10px;z-index:9999;min-height:80px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    ta.addEventListener('blur', () => ta.remove(), { once: true })
    note('已选中内容，请按 Ctrl+C 复制')
  }
}

async function loadTrack() {
  if (!detail.value) return
  try {
    const list = normalizeTrack(await extendedApi.issueTrack(detail.value.seq))
    track.value = list
    editTrack.value = list.map((t) => ({ ...t }))
    note(`跟踪记录 ${list.length} 条`)
  } catch (e) { note(`跟踪记录失败：${(e as Error).message}`) }
}

async function loadIssues() {
  clearFilterTimer()
  loading.value = true
  try {
    const query: Record<string, unknown> = { page: list.value.page, pageSize: list.value.pageSize }
    if (filters.q) query.q = filters.q
    if (filters.code) query.code = filters.code
    if (filters.status.length) query.status = filters.status.join(',')
    if (filters.priority.length) query.priority = filters.priority.join(',')
    if (filters.project) query.project = filters.project
    const result = await api.listIssues(query)
    // 后端已支持逗号分隔多选；本地再按同一口径兜底，兼容未重启的旧后端。
    const rows = result.list.filter((row) =>
      matchesMulti(row.status, filters.status) && matchesMulti(row.priority, filters.priority))
    const filtered = filters.status.length || filters.priority.length
    list.value = { ...result, list: rows, total: filtered ? rows.length : result.total }
    note(`列表加载 ${list.value.list.length} 条 / 共 ${list.value.total}`)
  } catch (e) {
    note(`加载失败：${(e as Error).message}`)
  } finally {
    loading.value = false
  }
}

async function openDetail(seq: number, mode: 'view' | 'edit' = 'view') {
  detail.value = null
  detailOpen.value = true
  detailSeq.value = seq
  detailLoading.value = true
  detailNotice.value = '详情加载中…'
  editMode.value = mode === 'edit'
  logs.value = []
  track.value = []
  editTrack.value = []
  resetTrackDraft()
  formFields.value = []
  Object.assign(editing, { desc: '', status: '', priority: '', owner: '', version: 0, image_url: '' })
  note(detailNotice.value)
  if (!USE_MOCK && !tokens.access) {
    detailLoading.value = false
    detailNotice.value = '请先登录后再查看问题'
    note(detailNotice.value)
    return
  }
  try {
    const data = await api.getIssue(seq)
    detail.value = data
    // 详情内已含 logs 与 track 聚合；issueLogs/issueTrack 单独接口作为按需刷新入口。
    logs.value = data.logs || []
    track.value = normalizeTrack(data.track)
    editTrack.value = track.value.map((t) => ({ ...t }))
    Object.assign(editing, data)
    formFields.value = buildFields(data as unknown as Record<string, unknown>)
    detailNotice.value = `问题 #${seq} 详情已加载，日志 ${logs.value.length} 条 · 跟踪 ${track.value.length} 条`
  } catch (e) {
    detailNotice.value = `详情加载失败：${(e as Error).message}`
  } finally {
    detailLoading.value = false
    note(detailNotice.value)
  }
}

function closeDetail(): void {
  detailOpen.value = false
  detail.value = null
  detailSeq.value = null
  detailLoading.value = false
  detailNotice.value = ''
  editMode.value = false
}
function startDetailEdit(): void {
  editMode.value = true
  resetTrackDraft()
}

// 接收 App 广播的定位目标：待办/首页点“查看”后自动打开对应问题详情。
const navigation = inject(mobileNavigationKey) ?? ref<MobileNavigationTarget | null>(null)
watch(navigation, (target) => {
  if (!target || target.kind !== 'issue') return
  if (target.status !== undefined) {
    filters.status = Array.isArray(target.status) ? target.status.map(String) : [String(target.status)]
  }
  if (target.priority !== undefined) {
    filters.priority = Array.isArray(target.priority) ? target.priority.map(String) : [String(target.priority)]
  }
  if (target.id === undefined || target.id === null) {
    note('已切换到问题跟踪，请从列表选择问题')
    return
  }
  const seq = Number(target.id)
  if (!Number.isFinite(seq)) {
    note(`无法定位问题：${String(target.id)}`)
    return
  }
  const wantEdit = target.mode === 'edit'
  if (wantEdit && !canEdit()) {
    note('当前账号无问题编辑权限，已打开只读详情')
    void openDetail(seq, 'view')
    return
  }
  void openDetail(seq, wantEdit ? 'edit' : 'view')
}, { immediate: true })

async function saveEdit() {
  if (!detail.value || detailLoading.value) return
  try {
    const seq = detail.value.seq
    const payload = payloadFrom(formFields.value, editValues)
    payload.version = Number(editing.version || 0)
    payload.track = normalizeTrack(editTrack.value)
    const result = await api.updateIssue(seq, payload as Partial<Issue>)
    track.value = payload.track.map((t) => ({ ...t }))
    note(`保存成功，变更字段：${result.changed.join('、') || '无'}`)
    await loadIssues()
  } catch (e) {
    note(`保存失败：${(e as Error).message}`)
  }
}

async function upload() {
  try {
    // H5 端用最小合法 PNG（1x1）演示；真实端由平台适配层选择图片后传入 Blob。
    const png = new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], { type: 'image/png' })
    const res = await api.uploadImage(png, 'issue.png')
    editing.image_url = res.url
    note(`图片上传成功：${res.url}（${res.size} bytes）`)
  } catch (e) {
    note(`上传失败：${(e as Error).message}`)
  }
}

async function subscribe() {
  try {
    const res = await api.subscribe(platform.target === 'mp-weixin' ? 'M2_ISSUE_PROGRESS' : undefined)
    note(res.ok ? `订阅授权成功（${res.mode || 'once'}）` : `未授权：${res.reason}`)
  } catch (e) {
    note(`订阅失败：${(e as Error).message}`)
  }
}

onMounted(() => {
  void loadMeta().then(() => {
    void loadProjects()
    void loadIssues()
  })
})
void ISSUE_WRITABLE_FIELDS
void PRIORITY_CODES
void STATUS_CODES
void USE_MOCK
</script>

<template>
  <div>
    <div class="panel-title">问题跟踪</div>
    <p class="panel-note">
      <span class="chip">GET /api/issues</span>
      <span class="chip">GET :seq</span>
      <span class="chip">PUT :seq</span>
      <span class="chip">POST /api/upload/image</span>
      <span class="chip">GET :seq/logs</span>
    </p>
    <div class="m2-filters">
      <label class="m2-text-filter" title="按问题描述或解决方案关键字过滤">
        <span>描述 / 方案</span>
        <input v-model="filters.q" placeholder="输入描述或方案关键字" @input="onFilterInput" @keyup.enter="loadNow" />
      </label>
      <label class="m2-text-filter" title="按问题单据编码或流水号过滤">
        <span>单据编码</span>
        <input v-model="filters.code" placeholder="输入单据编码或编号" @input="onFilterInput" @keyup.enter="loadNow" />
      </label>
      <select v-model="filters.project" @change="loadNow">
        <option value="">全部项目</option>
        <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
      </select>
      <div class="m2-multi">
        <button type="button" class="m2-multi-trigger" @click="toggleMultiDropdown('status')">
          状态：{{ filters.status.length ? filters.status.join('、') : '全部状态' }}
        </button>
        <div v-if="multiOpen === 'status'" class="m2-multi-menu">
          <label v-for="s in STATUS_CODES" :key="s" class="m2-multi-option">
            <input type="checkbox" :checked="filters.status.includes(s)" @change="toggleFilterValue('status', s)" /> {{ s }}
          </label>
          <button type="button" class="m2-multi-clear" @click="clearFilterValues('status')">清空（全部状态）</button>
        </div>
      </div>
      <div class="m2-multi">
        <button type="button" class="m2-multi-trigger" @click="toggleMultiDropdown('priority')">
          优先级：{{ filters.priority.length ? filters.priority.join('、') : '全部优先级' }}
        </button>
        <div v-if="multiOpen === 'priority'" class="m2-multi-menu">
          <label v-for="p in PRIORITY_CODES" :key="p" class="m2-multi-option">
            <input type="checkbox" :checked="filters.priority.includes(p)" @change="toggleFilterValue('priority', p)" /> {{ p }} {{ PRIORITY_LABELS[p] }}
          </label>
          <button type="button" class="m2-multi-clear" @click="clearFilterValues('priority')">清空（全部优先级）</button>
        </div>
      </div>
      <button v-if="canCreate()" @click="openCreate">登记问题</button>
    </div>
    <p class="panel-note">共 {{ list.total }} 条 · 可写字段 {{ ISSUE_WRITABLE_FIELDS.length }} 项</p>
    <div class="m2-batch">
      <span>批量（已选 {{ selected.length }}）：</span>
      <select v-model="batchPatch.status"><option value="">状态不变</option><option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option></select>
      <select v-model="batchPatch.priority"><option value="">优先级不变</option><option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option></select>
      <button @click="batchUpdate">批量改</button>
      <button @click="batchDelete">批量删</button>
    </div>
    <ul class="m2-list">
      <li v-for="issue in list.list" :key="issue.seq" class="m2-row">
        <input type="checkbox" :checked="selected.includes(issue.seq)" @change="toggleSelected(issue.seq)" />
        <button class="m2-item" @click="openDetail(issue.seq)">
          <span>#{{ issue.seq }} [{{ issue.priority }}] {{ issue.desc }}</span>
          <small>{{ issue.status }} · {{ issue.owner || '未分配' }} · 日志 {{ (issue as unknown as { logs_count?: number }).logs_count ?? 0 }}</small>
        </button>
        <button class="m2-act" @click="openDetail(issue.seq)">查看</button>
      </li>
      <li v-if="!list.list.length" class="m2-empty">暂无问题（USE_MOCK={{ USE_MOCK }}，真实数据需登录并配置后端）</li>
    </ul>
    <div v-if="detailOpen" class="m2-detail" :class="{ 'm2-detail-busy': detailLoading }">
      <div class="panel-title">#{{ detailSeq }} {{ editMode ? '编辑' : '详情' }}</div>
      <p v-if="detailNotice" class="panel-note m2-form-status">{{ detailNotice }}</p>
      <label v-for="f in formFields" :key="f.key">{{ f.label }}<span v-if="f.required"> *</span>
        <select v-if="f.options.length" :value="selectValue(f.key, editValues)" :disabled="!editMode || detailLoading || !detail" @change="onEditSelect(f.key, $event)">
          <option value="">请选择</option>
          <option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <input v-else-if="f.type === 'boolean'" v-model="editValues[f.key]" type="checkbox" :disabled="!editMode || detailLoading || !detail" />
        <input v-else-if="f.type === 'date'" v-model="editValues[f.key]" type="date" :disabled="!editMode || detailLoading || !detail" />
        <textarea v-else-if="f.key === 'desc' || f.key === 'solution' || f.type === 'textarea'" v-model="editValues[f.key]" :disabled="!editMode || detailLoading || !detail" />
        <input v-else v-model="editValues[f.key]" :disabled="!editMode || detailLoading || !detail" />
      </label>
      <div class="m2-actions">
        <button v-if="!editMode && canEdit() && detail" @click="startDetailEdit">编辑</button>
        <button v-if="editMode && detail" :disabled="detailLoading" @click="saveEdit">保存编辑</button>
        <button :disabled="detailLoading || !detail" @click="upload">上传图片</button>
        <button :disabled="detailLoading || !detail" @click="subscribe">订阅进展</button>
        <button :disabled="!detail" @click="copyIssue">复制</button>
        <button :disabled="detailLoading || !detail" @click="loadTrack">跟踪记录</button>
        <button @click="closeDetail">关闭</button>
      </div>
      <p v-if="editing.image_url" class="panel-note">图片：{{ editing.image_url }}</p>
      <div class="m2-logs">
        <div class="panel-title">修改日志（{{ logs.length }}）</div>
        <ul>
          <li v-for="(log, i) in logs" :key="i">
            {{ (log as { field_label?: string }).field_label || '字段' }}:
            {{ String((log as { before_value?: unknown }).before_value ?? '') }} →
            {{ String((log as { after_value?: unknown }).after_value ?? '') }}
          </li>
        </ul>
      </div>
      <div class="m2-logs">
        <div class="panel-title">跟踪记录（{{ (editMode ? editTrack : track).length }}）</div>
        <div v-if="(editMode ? editTrack : track).length" class="m2-track-list">
          <div v-for="(t, i) in (editMode ? editTrack : track)" :key="i" class="m2-track-row">
            <span class="m2-track-date">{{ t.date }}</span>
            <span class="m2-track-text">{{ t.text }}</span>
            <span v-if="t.by" class="m2-track-by">— {{ t.by }}</span>
            <span v-if="editMode" class="m2-track-actions">
              <button type="button" @click="editTrackRecord(editTrack, i)">修改</button>
              <button type="button" @click="removeTrackRecord(editTrack, i)">删除</button>
            </span>
          </div>
        </div>
        <p v-else class="panel-note">{{ editMode ? '暂无跟踪记录，可在下方添加' : '暂无跟踪记录' }}</p>
        <div v-if="editMode" class="m2-track-add">
          <input v-model="trackDraft.date" type="date" aria-label="跟踪日期" />
          <input v-model="trackDraft.text" placeholder="填写本次跟踪记录..." @keyup.enter="addTrackRecord(editTrack)" />
          <input v-model="trackDraft.by" placeholder="记录人" />
          <button type="button" @click="addTrackRecord(editTrack)">{{ trackEditIndex >= 0 ? '保存修改' : '添加跟踪记录' }}</button>
          <button v-if="trackEditIndex >= 0" type="button" @click="cancelTrackEdit">取消修改</button>
        </div>
      </div>
    </div>
    <div v-if="createOpen" class="m2-detail">
      <div class="panel-title">登记问题</div>
      <label v-for="f in createFields" :key="f.key">{{ f.label }}<span v-if="f.required"> *</span>
        <select v-if="f.options.length" :value="selectValue(f.key, newValues)" @change="onCreateSelect(f.key, $event)">
          <option value="">请选择</option>
          <option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <input v-else-if="f.type === 'boolean'" v-model="newValues[f.key]" type="checkbox" />
        <input v-else-if="f.type === 'date'" v-model="newValues[f.key]" type="date" />
        <textarea v-else-if="f.key === 'desc' || f.key === 'solution' || f.type === 'textarea'" v-model="newValues[f.key]" />
        <input v-else v-model="newValues[f.key]" />
      </label>
      <div class="m2-logs">
        <div class="panel-title">跟踪记录（0）</div>
        <p class="panel-note">暂无跟踪记录，可在编辑时添加</p>
      </div>
      <div class="m2-actions">
        <button @click="submitCreate">提交登记</button>
        <button @click="createOpen = false">取消</button>
      </div>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>

<style scoped>
.m2-act { margin-left: 6px; padding: 4px 8px; font-size: 12px; }
.m2-text-filter { display: flex; flex: 1 1 220px; flex-direction: column; gap: 2px; min-width: 0; font-size: 12px; color: var(--text-muted, #6b7280); }
.m2-text-filter input { flex: none; width: 100%; min-width: 0; }
.m2-multi { position: relative; flex: 1 1 120px; min-width: 0; }
.m2-multi-trigger { width: 100%; text-align: left; padding: 8px 10px; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.m2-multi-menu { position: absolute; top: calc(100% + 4px); left: 0; min-width: 150px; padding: 8px; border: 1px solid var(--border, #e5e7eb); border-radius: 6px; background: var(--surface, #fff); box-shadow: 0 6px 18px rgba(0, 0, 0, .14); z-index: 20; }
.m2-multi-option { display: flex; align-items: center; gap: 6px; padding: 5px 4px; font-size: 12px; color: var(--text, #374151); cursor: pointer; white-space: nowrap; }
.m2-multi-clear { width: 100%; margin-top: 4px; padding: 5px 4px; border-top: 1px solid var(--border, #e5e7eb); border-radius: 0; font-size: 12px; color: var(--accent, #2563eb); background: transparent; }
.m2-form-status { margin: 4px 0; color: var(--text-muted, #6b7280); }
.m2-detail-busy { opacity: 0.85; }
.m2-track-list { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; background: var(--surface, #fff); }
.m2-track-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 0; font-size: 12px; line-height: 1.5; }
.m2-track-row + .m2-track-row { border-top: 1px dashed var(--border, #e5e7eb); }
.m2-track-date { font-weight: 600; color: var(--accent, #2563eb); }
.m2-track-by { color: var(--muted, #6b7280); }
.m2-track-actions { margin-left: auto; display: inline-flex; gap: 4px; }
.m2-track-actions button { padding: 2px 8px; font-size: 12px; }
.m2-track-add { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.m2-track-add input { flex: 1 1 140px; min-width: 0; }
.m2-track-add input[type='date'] { flex: 0 0 150px; }
.m2-track-add button { padding: 4px 10px; font-size: 12px; }
</style>
