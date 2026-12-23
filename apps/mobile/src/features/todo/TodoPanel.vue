<script setup lang="ts">
// 待办聚合清单（手机端）：负责人与项目筛选，逾期高亮。
// 窄屏适配：卡片布局；已完成的手工待办不展示。
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { api, extendedApi, type IssueFieldConfig } from '../../core/api'
import type { MobileNavigationRequest } from '../../core/navigation'
import { manualTodoId, todoTargetId } from '../../core/navigation'
import { platform } from '../../platform'
import type { AggregatedTodo } from '../../core/dto'

type PersonOption = { value: string; label: string }

const emit = defineEmits<{ (e: 'navigate', payload: MobileNavigationRequest): void }>()

const PRIOS: NonNullable<AggregatedTodo['prio']>[] = ['C', 'H', 'M', 'L']
const TODO_TYPES = ['问题', '计划', '手工']
const PAGE_SIZE = 10

const message = ref('')
function note(text: string): void {
  message.value = text
  platform.notify(text)
}
function fail(prefix: string, e: unknown): void {
  note(`${prefix}失败：${e instanceof Error ? e.message : String(e)}`)
}

const loading = ref(false)
const filters = reactive({ project: '', code: '', owner: '', types: [] as string[] })
let codeTimer: ReturnType<typeof setTimeout> | null = null
function clearCodeTimer(): void {
  if (codeTimer) {
    clearTimeout(codeTimer)
    codeTimer = null
  }
}
function loadNow(): void {
  clearCodeTimer()
  void load()
}
function onCodeInput(): void {
  clearCodeTimer()
  message.value = filters.code.trim() ? '按编号过滤中…' : '已清空编号过滤'
  codeTimer = setTimeout(() => {
    codeTimer = null
    void load()
  }, 300)
}
function toggleFilterType(type: string): void {
  filters.types = filters.types.includes(type)
    ? filters.types.filter((t) => t !== type)
    : filters.types.concat(type)
  loadNow()
}
const ownerOptions = ref<PersonOption[]>([])
const projectOptions = ref<PersonOption[]>([])
const personnelMeta = ref<Array<{ code?: string; name?: string; projects?: string[]; company_name?: string; enabled?: boolean }>>([])
const projectMeta = ref<Array<{ code: string; name?: string; company_name?: string }>>([])
const profile = ref<{ role_code?: string; role?: string; perms?: string[]; button_permissions?: Record<string, boolean> } | null>(null)
const expanded = ref(false)
const detailRowKey = ref<string | null>(null)
const rows = ref<AggregatedTodo[]>([])
const manualTodos = ref<AggregatedTodo[]>([])

const editOpen = ref(false)
const editPanel = ref<HTMLElement | null>(null)
const editingId = ref<string | number | null>(null)
const editForm = reactive({
  text: '',
  projects: [] as string[],
  owner_code: '',
  owner: '',
  start_date: '',
  type: '手工',
  due: '',
  prio: 'M' as NonNullable<AggregatedTodo['prio']>,
  done: false,
  meeting_board: false,
  completed_at: '',
})

function hasPerm(code: string): boolean {
  const user = profile.value
  if (user?.role_code === 'R01' || user?.role === '管理员') return true
  const perms = user?.perms || []
  const raw = user?.button_permissions as unknown
  const buttons = Array.isArray(raw)
    ? raw.map(String)
    : Object.keys(raw || {}).filter((k) => !!(raw as Record<string, boolean>)[k])
  return perms.includes(code) || buttons.includes(code)
}
const canEditTodo = () => hasPerm('DASH_TODO')

function trimText(v: unknown): string { return String(v ?? '').trim() }
function lowerText(v: unknown): string { return trimText(v).toLowerCase() }
type OptionMeta = { code?: string | null; name?: string; company_name?: string; projects?: string[]; enabled?: boolean }
function mergeByCode<T extends { code?: string | null }>(...lists: Array<Array<T> | undefined | null>): T[] {
  const map = new Map<string, T>()
  for (const list of lists) {
    for (const item of list || []) {
      const code = trimText(item.code)
      if (!code) continue
      const key = lowerText(code)
      const prev = map.get(key)
      map.set(key, { ...(prev || {}), ...item, code: prev?.code || code } as T)
    }
  }
  return [...map.values()]
}
function allPersonnel(): PersonOption[] {
  const map = new Map<string, PersonOption>()
  for (const p of personnelMeta.value) {
    const code = trimText(p.code)
    const name = trimText(p.name)
    if (!code || !name || p.enabled === false || map.has(lowerText(code))) continue
    map.set(lowerText(code), { value: code, label: name })
  }
  return [...map.values()]
}
function personnelFor(project?: string): PersonOption[] {
  const options = allPersonnel()
  if (!project) return options
  const company = trimText(projectMeta.value.find((p) => p.code === project)?.company_name)
  return options.filter((o) => {
    const person = personnelMeta.value.find((p) => lowerText(p.code) === lowerText(o.value))
    const codes = Array.isArray(person?.projects) ? person.projects : []
    return codes.includes('ALL') || codes.includes(project) || (!!company && trimText(person?.company_name) === company)
  })
}
function withHistory(options: PersonOption[], value: unknown, fallback: unknown): PersonOption[] {
  const code = trimText(value)
  if (!code || options.some((o) => o.value === code)) return options
  return [{ value: code, label: trimText(fallback) || code }, ...options]
}
function ownerName(code: string, fallback = ''): string {
  return allPersonnel().find((o) => o.value === code)?.label || trimText(fallback) || code
}
function ownerCodeOf(name: string, project?: string): string {
  const target = trimText(name)
  if (!target) return ''
  return personnelFor(project).find((o) => o.label === target || o.value === target)?.value || ''
}
const editOwnerOptions = computed(() => withHistory(
  personnelFor(editForm.projects[0]), editForm.owner_code, editForm.owner,
))
function toggleEditProject(code: string): void {
  const index = editForm.projects.indexOf(code)
  if (index >= 0) editForm.projects.splice(index, 1)
  else editForm.projects.push(code)
  if (!editForm.owner_code && editForm.owner) {
    editForm.owner_code = ownerCodeOf(editForm.owner, editForm.projects[0])
  }
}
function onEditOwnerChange(e: Event): void {
  const code = (e.target as HTMLSelectElement).value
  editForm.owner_code = code
  editForm.owner = code ? ownerName(code, editForm.owner) : ''
}

function field(row: AggregatedTodo, key: string): string {
  const v = row[key]
  return v === undefined || v === null ? '' : String(v)
}
function projectsOf(row: AggregatedTodo): string[] {
  const arr = row.projects
  if (Array.isArray(arr)) return arr.map((p) => String(p))
  const one = field(row, 'project')
  return one ? [one] : []
}
function normalizeType(row: AggregatedTodo): Exclude<Tab, '全部'> {
  return row.type === '问题' || row.type === '计划' ? row.type : '手工'
}
function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function dueOf(row: AggregatedTodo): string {
  return field(row, 'due') || field(row, 'due_date')
}
function displayCode(row: AggregatedTodo): string {
  return field(row, 'ref_code') || field(row, 'ref_no') || field(row, 'ref') || field(row, 'id') || '—'
}
function matchesCode(row: AggregatedTodo, code: string): boolean {
  const needle = code.trim().toLowerCase()
  if (!needle) return true
  return ['ref_code', 'ref_no', 'ref', 'id']
    .some((key) => field(row, key).toLowerCase().includes(needle))
}
function matchesType(row: AggregatedTodo, types: string[]): boolean {
  if (!types.length) return true
  return types.includes(normalizeType(row))
}
function isOverdue(row: AggregatedTodo): boolean {
  const due = dueOf(row)
  return !!due && due < today() && !row.done
}
// 已完成的手工待办不展示
function isHidden(row: AggregatedTodo): boolean {
  return normalizeType(row) === '手工' && !!row.done
}

const allRows = computed(() => rows.value.filter((r) => !isHidden(r)))
const unpagedRows = computed(() => allRows.value)
const visibleRows = computed(() => expanded.value ? unpagedRows.value : unpagedRows.value.slice(0, PAGE_SIZE))
const moreLabel = computed(() => unpagedRows.value.length > PAGE_SIZE
  ? `详细（还有 ${unpagedRows.value.length - PAGE_SIZE} 条）`
  : '')
function toggleExpand(): void { expanded.value = !expanded.value }

async function loadOptions(): Promise<void> {
  try {
    const emptyConfig: IssueFieldConfig = { fields: [], dicts: {}, personnel: [], projects: [], customFields: [] }
    const [cfg, persons, projects, me] = await Promise.all([
      api.issueFieldConfig().catch(() => emptyConfig),
      extendedApi.listArchive('personnel').catch(() => []),
      api.listProjects().catch(() => []),
      api.me().catch(() => null),
    ])
    // 与 web TodoListView 对齐：字段配置为首选来源，档案明细补充公司名/项目成员/启用状态。
    const enabledPersons = (Array.isArray(persons) ? persons : [])
      .filter((p) => (p as OptionMeta).enabled !== false) as OptionMeta[]
    personnelMeta.value = mergeByCode<OptionMeta>(cfg.personnel || [], enabledPersons)
      .filter((p) => !!trimText(p.code) && !!trimText(p.name))
    projectMeta.value = mergeByCode<OptionMeta>(cfg.projects || [], Array.isArray(projects) ? projects : [])
      .filter((p) => !!trimText(p.code))
    profile.value = me
    ownerOptions.value = [{ value: '', label: '全部' }].concat(allPersonnel())
    projectOptions.value = [{ value: '', label: '全部' }].concat(
      projectMeta.value.map((p) => ({ value: String(p.code), label: trimText(p.name) || String(p.code) })),
    )
  } catch (e) {
    fail('筛选项加载', e)
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const query: Record<string, unknown> = {}
    if (filters.project.trim()) query.project = filters.project.trim()
    if (filters.code.trim()) query.code = filters.code.trim()
    if (filters.owner.trim()) query.owner = filters.owner.trim()
    if (filters.types.length) query.type = filters.types.join(',')
    const [agg, manual] = await Promise.all([
      extendedApi.listAggregatedTodos(query),
      extendedApi.listTodos(),
    ])
    const code = filters.code.trim()
    const types = filters.types
    const aggRows = Array.isArray(agg) ? agg : []
    // 后端未重启到支持 code/type 多选的版本时也按同一口径本地兜底过滤。
    rows.value = aggRows.filter((row) => matchesType(row, types) && (!code || matchesCode(row, code)))
    manualTodos.value = Array.isArray(manual) ? manual : []
    note(code
      ? (rows.value.length ? `编号 ${code} 命中 ${rows.value.length} 条` : `未找到编号 ${code} 的待办`)
      : (types.length
        ? `类型 ${types.join('/')} 命中 ${rows.value.length} 条`
        : `已加载 ${rows.value.length} 条待办`))
  } catch (e) {
    fail('待办加载', e)
  } finally {
    loading.value = false
  }
}

// 查看：在当前卡片内展开明细，编辑入口统一收进明细中；问题/计划另提供跳转查看入口
function rowKey(row: AggregatedTodo, i: number): string {
  return String(row.id ?? `${row.type}-${row.ref_no ?? i}`)
}
function viewRow(row: AggregatedTodo, i: number): void {
  const key = rowKey(row, i)
  detailRowKey.value = detailRowKey.value === key ? null : key
  note(detailRowKey.value ? '已展开待办明细' : '已收起待办明细')
}
function goViewTarget(row: AggregatedTodo): void {
  const type = normalizeType(row)
  const kind: MobileNavigationRequest['kind'] = type === '问题' ? 'issue' : 'plan'
  const id = todoTargetId(row, type === '问题' ? '问题' : '计划')
  const payload: MobileNavigationRequest = {
    kind,
    id: id === undefined || id === null ? undefined : id,
    text: row.text || row.desc || row.title || displayCode(row),
    mode: 'view',
  }
  emit('navigate', payload)
  note(`已跳转到${type === '问题' ? '问题' : '计划'}页签${payload.id !== undefined ? `（${payload.id}）` : ''}`)
}

function revealEditForm(label: string): void {
  note(label)
  void nextTick(() => editPanel.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

// 新增手工待办：字段与 web HomeView 对话框一致，editingId 为 null 表示新增。
function openCreate(): void {
  if (!canEditTodo()) {
    note('当前账号无待办编辑权限')
    return
  }
  editingId.value = null
  editForm.text = ''
  editForm.projects = filters.project ? [filters.project] : []
  editForm.owner_code = ownerCodeOf(filters.owner, filters.project)
  editForm.owner = editForm.owner_code ? ownerName(editForm.owner_code) : ''
  editForm.start_date = ''
  editForm.type = '手工'
  editForm.due = today()
  editForm.prio = 'M'
  editForm.done = false
  editForm.meeting_board = false
  editForm.completed_at = ''
  editOpen.value = true
  revealEditForm('已打开新增手工待办表单')
}

// 编辑入口：问题/计划跳到对应页签的编辑态，手工待办打开本地表单。
function openEdit(row: AggregatedTodo): void {
  if (!canEditTodo()) {
    note('当前账号无待办编辑权限')
    return
  }
  const type = normalizeType(row)
  if (type !== '手工') {
    const kind: MobileNavigationRequest['kind'] = type === '问题' ? 'issue' : 'plan'
    const id = todoTargetId(row, type)
    if (id === undefined || id === null) {
      note(`该待办缺少${type}编号`)
      return
    }
    emit('navigate', {
      kind,
      id,
      text: row.text || row.desc || row.title || displayCode(row),
      mode: 'edit',
    })
    note(`已跳转到${type}编辑态（${String(id)}）`)
    return
  }
  const id = manualTodoId(row)
  const found = manualTodos.value.find((t) => String(t.id) === String(id)) ?? row
  editingId.value = manualTodoId(found) ?? null
  const projects = projectsOf(found)
  editForm.text = field(found, 'text')
  editForm.projects = projects
  editForm.owner_code = String(found.owner_code || ownerCodeOf(field(found, 'owner'), projects[0]))
  editForm.owner = field(found, 'owner') || (editForm.owner_code ? ownerName(editForm.owner_code) : '')
  editForm.start_date = String(found.start_date || '').slice(0, 10)
  editForm.type = field(found, 'type') || '手工'
  editForm.due = dueOf(found)
  editForm.prio = found.prio ?? 'M'
  editForm.done = !!found.done
  editForm.meeting_board = !!found.meeting_board
  editForm.completed_at = String(found.completed_at || '').slice(0, 10)
  editOpen.value = true
  revealEditForm('已打开手工待办编辑表单')
}
async function saveEdit(): Promise<void> {
  if (!editForm.text.trim()) {
    note('待办内容必填')
    return
  }
  if (editingId.value === null && !editForm.projects.length) {
    note('项目必填（编辑时留空表示全员可见）')
    return
  }
  try {
    const code = editForm.owner_code
    const body = {
      type: editForm.type || '手工',
      text: editForm.text.trim(),
      projects: editForm.projects,
      owner_code: code,
      owner: code ? ownerName(code, editForm.owner) : editForm.owner.trim() || undefined,
      start_date: editForm.start_date || null,
      due: editForm.due || null,
      prio: editForm.prio,
      done: editForm.done,
      meeting_board: editForm.meeting_board,
    }
    if (editingId.value === null || editingId.value === undefined) {
      await extendedApi.createTodo(body as Partial<AggregatedTodo>)
      note('新增手工待办成功')
    } else {
      await extendedApi.updateTodo(editingId.value, body as Partial<AggregatedTodo>)
      note('已保存')
    }
    editOpen.value = false
    await load()
  } catch (e) {
    fail('待办保存', e)
  }
}

onMounted(() => { void load(); void loadOptions() })
</script>

<template>
  <div class="m7-panel">
    <div class="panel-title">待办聚合清单</div>
    <p class="panel-note m2-msg">{{ message }}</p>

    <!-- 项目 / 编号 / 负责人 筛选 -->
    <div class="m7-filters m2-filters">
      <label>项目
        <select v-model="filters.project" @change="loadNow">
          <option v-for="p in projectOptions" :key="p.value" :value="p.value">{{ p.label }}</option>
        </select>
      </label>
      <label>编号
        <input v-model="filters.code" placeholder="业务编码 / 编号" @input="onCodeInput" @keyup.enter="loadNow" />
      </label>
      <label>负责人
        <select v-model="filters.owner" @change="loadNow">
          <option v-for="o in ownerOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <button @click="loadNow">刷新</button>
    </div>
    <div class="m7-type-filter">
      <span class="m7-type-label">待办类型（可多选，不选为全部）</span>
      <span class="m7-chips">
        <button
          v-for="t in TODO_TYPES"
          :key="t"
          type="button"
          class="m7-chip"
          :class="{ 'm7-chip--active': filters.types.includes(t) }"
          @click="toggleFilterType(t)"
        >{{ t }}</button>
      </span>
    </div>
    <div v-if="canEditTodo()" class="m7-create-row">
      <button @click="openCreate">新增手工待办</button>
    </div>

    <p class="panel-note">逾期高亮：截止日期早于今天且未完成。已完成的手工待办不展示。默认显示前 {{ PAGE_SIZE }} 条，点「详细」展开全部。</p>
    <p v-if="loading" class="m2-empty">加载中…</p>
    <p v-else-if="!visibleRows.length" class="m2-empty">暂无符合条件的待办事项。</p>

    <div
      v-for="(row, i) in visibleRows"
      :key="rowKey(row, i)"
      class="m7-card"
      :class="{ 'm7-card--overdue': isOverdue(row) }"
    >
      <div class="m7-card-head">
        <span class="chip">{{ row.type }}</span>
        <span class="m7-ref">编号 {{ displayCode(row) }}</span>
        <span v-if="row.prio" class="m7-prio">{{ row.prio }}</span>
        <span v-if="row.meeting_board" class="chip">会议看板</span>
      </div>
      <div class="m7-card-main">{{ row.text || row.desc || row.title || '未命名待办' }}</div>
      <div class="m7-card-meta">
        {{ projectsOf(row).join('、') || '全员' }} · 负责人 {{ row.owner || '—' }}
        <template v-if="dueOf(row)"> · 截止 {{ dueOf(row) }}</template>
        <template v-if="isOverdue(row)"> · 已逾期</template>
      </div>
      <div class="m2-actions">
        <button @click="viewRow(row, i)">查看</button>
      </div>
      <div v-if="detailRowKey === rowKey(row, i)" class="m7-detail">
        <div class="m7-detail-line">编号：{{ displayCode(row) }} · 类型：{{ normalizeType(row) }} · 优先级：{{ row.prio || '—' }}</div>
        <div class="m7-detail-line">项目：{{ projectsOf(row).join('、') || '全员' }} · 负责人：{{ row.owner || '—' }} · 截止：{{ dueOf(row) || '—' }}</div>
        <div class="m7-detail-line">会议看板：{{ row.meeting_board ? '是' : '否' }} · 状态：{{ row.done ? '已完成' : '未完成' }}</div>
        <div class="m2-actions">
          <button v-if="canEditTodo()" @click="openEdit(row)">编辑</button>
          <button v-if="normalizeType(row) !== '手工'" @click="goViewTarget(row)">跳转到{{ normalizeType(row) }}详情</button>
          <button @click="viewRow(row, i)">收起明细</button>
        </div>
      </div>
    </div>

    <button v-if="moreLabel" class="m7-more" @click="toggleExpand">{{ expanded ? '收起' : moreLabel }}</button>

    <!-- 手工待办编辑表单：字段与 web HomeView 对话框一致 -->
    <div v-if="editOpen" ref="editPanel" class="m2-detail m7-edit">
      <div class="panel-title">{{ editingId === null ? '新增手工待办' : '编辑手工待办' }}</div>
      <label>内容 *<input v-model="editForm.text" maxlength="512" placeholder="请输入待办内容" /></label>
      <label>项目{{ editingId === null ? ' *' : '（可多选，留空为全员）' }}
        <span class="m7-chips">
          <button
            v-for="p in projectOptions.filter((p) => p.value)"
            :key="p.value"
            type="button"
            class="m7-chip"
            :class="{ 'm7-chip--active': editForm.projects.includes(p.value) }"
            @click="toggleEditProject(p.value)"
          >{{ p.label }}</button>
        </span>
      </label>
      <label>负责人
        <select :value="editForm.owner_code" @change="onEditOwnerChange">
          <option value="">未分配</option>
          <option v-for="o in editOwnerOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label>开始日期<input v-model="editForm.start_date" type="date" /></label>
      <label>待办类型
        <select v-model="editForm.type">
          <option v-for="t in ['问题', '计划', '手工']" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label>截止日期<input v-model="editForm.due" type="date" /></label>
      <label>优先级
        <select v-model="editForm.prio">
          <option v-for="p in PRIOS" :key="p" :value="p">{{ p }}</option>
        </select>
      </label>
      <label class="m7-check"><input v-model="editForm.done" type="checkbox" /> 已完成</label>
      <label class="m7-check"><input v-model="editForm.meeting_board" type="checkbox" /> 会议看板</label>
      <p v-if="editForm.completed_at" class="panel-note">实际完成：{{ editForm.completed_at }}</p>
      <div class="m2-actions">
        <button @click="saveEdit">保存</button>
        <button @click="editOpen = false">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.m7-panel { width: 100%; }
.m7-filters { align-items: flex-end; }
.m7-filters label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; flex: 1 1 120px; min-width: 0; }
.m7-filters input { width: 100%; }
.m7-filters select { width: 100%; }
.m7-type-filter { display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; margin: 8px 0; }
.m7-type-label { font-size: 12px; color: var(--muted, #6b7280); white-space: nowrap; flex: none; }
.m7-type-filter .m7-chips { flex: 1 1 auto; min-width: 0; }
.m7-type-filter .m7-chip { flex: 1 1 0; text-align: center; }
.m7-create-row { margin: 4px 0 8px; }
.m7-detail { margin-top: 8px; padding: 8px 10px; border-top: 1px dashed var(--border, #e5e7eb); background: var(--surface, #fff); border-radius: 6px; }
.m7-detail-line { font-size: 12px; color: var(--muted, #6b7280); line-height: 1.6; }
.m7-more { width: 100%; margin: 4px 0 8px; padding: 8px; font-size: 13px; }


.m7-card { border: 1px solid var(--border, #e5e7eb); border-left: 3px solid var(--border, #d1d5db); border-radius: 6px; padding: 8px; margin-bottom: 8px; background: var(--surface, #fff); }
.m7-card--overdue { border-left-color: var(--red, #dc2626); background: rgba(239, 68, 68, .12); }
.m7-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 4px; }
.m7-ref, .m7-prio { font-size: 12px; color: var(--muted, #6b7280); }
.m7-prio { padding: 2px 6px; border-radius: 10px; background: rgba(var(--accent-rgb, 37, 99, 235), .12); color: var(--accent, #2563eb); }
.m7-card-main { font-size: 13px; line-height: 1.5; }
.m7-card-meta { font-size: 12px; color: var(--muted, #6b7280); margin-top: 2px; line-height: 1.5; }
.m7-edit { margin-top: 12px; scroll-margin-top: 12px; }
.m7-edit label { font-size: 12px; }
.m7-check { flex-direction: row !important; align-items: center; gap: 6px !important; }
.m7-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.m7-chip { flex: 0 0 auto; border: 1px solid var(--border, #e5e7eb); border-radius: 14px; background: var(--surface, #fff); color: var(--muted, #6b7280); padding: 4px 10px; font-size: 12px; }
.m7-chip--active { background: var(--accent, #2563eb); border-color: var(--accent, #2563eb); color: #fff; }
.m7-card :deep(.chip), .m7-edit :deep(.chip) { font-size: 12px; }
</style>
