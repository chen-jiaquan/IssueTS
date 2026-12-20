<script setup lang="ts">
// 首页工作台（手机端）：KPI / 统计页签 / 预警 / 通知公告 / 聚合待办 / 会议看板标记。
// 窄屏适配：卡片 + 折叠面板 + 横向滚动页签，不使用宽表格。
import { computed, onMounted, reactive, ref } from 'vue'
import { api, extendedApi, tokens } from '../../core/api'
import type { MobileNavigationRequest } from '../../core/navigation'
import { manualTodoId, todoTargetId } from '../../core/navigation'
import { platform } from '../../platform'
import type { AggregatedTodo, DictRecord, HomeAlert, HomeSummary, Issue, Notice, Plan, Project } from '../../core/dto'

const emit = defineEmits<{ (e: 'navigate', payload: MobileNavigationRequest): void }>()

type StatTab = 'issue' | 'plan' | 'meeting'
type TodoType = '问题' | '计划' | '手工'
type MeetingKind = 'issue' | 'plan' | 'todo'

const STAT_TABS: { key: StatTab; label: string }[] = [
  { key: 'meeting', label: '会议看板' },
  { key: 'issue', label: '问题跟踪' },
  { key: 'plan', label: '项目计划' },
]
const PLAN_STATUS_ORDER = ['未开始', '进行中', '已解决', '暂停', '关闭']
const PLAN_DONE_STATUSES = ['已解决', '关闭']
const TODO_TYPES: TodoType[] = ['问题', '计划', '手工']
const LEVELS: { key: HomeAlert['level']; label: string }[] = [
  { key: 'high', label: '高' },
  { key: 'mid', label: '中' },
  { key: 'low', label: '低' },
]
const PRIOS: NonNullable<AggregatedTodo['prio']>[] = ['C', 'H', 'M', 'L']

const message = ref('')
function note(text: string): void {
  message.value = text
  platform.notify(text)
}
function fail(prefix: string, e: unknown): void {
  note(`${prefix}失败：${e instanceof Error ? e.message : String(e)}`)
}

// 统计口径：项目下拉（来自 api.listProjects）
const projects = ref<Project[]>([])
const filter = reactive({ project: '' })

// KPI / 预警
const summary = ref<HomeSummary>({ issueTotal: 0, projectCount: 0, byStatus: {}, byPriority: {}, overdueCount: 0 })
const alerts = ref<HomeAlert[]>([])
const statTab = ref<StatTab>('meeting')
const plans = ref<Plan[]>([])
const resolvedRate = computed(() => {
  const total = summary.value.issueTotal || 0
  if (!total) return 0
  const resolved = (summary.value.byStatus['已解决'] || 0) + (summary.value.byStatus['关闭'] || 0)
  return Math.round(resolved / total * 100)
})
const planSummary = computed(() => {
  const leaf = plans.value.filter((row) => !row.has_children)
  const byStatus = Object.fromEntries(PLAN_STATUS_ORDER.map((key) => [key, 0])) as Record<string, number>
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  let overdue = 0
  let rateSum = 0
  for (const row of leaf) {
    const status = PLAN_STATUS_ORDER.includes(row.status) ? row.status : '未开始'
    byStatus[status] += 1
    if (row.end_date && row.end_date < today && !PLAN_DONE_STATUSES.includes(status)) overdue += 1
    rateSum += Number(row.completion_rate || 0)
  }
  return { total: leaf.length, byStatus, overdue, rate: leaf.length ? Math.round(rateSum / leaf.length) : 0 }
})

// 通知公告
const notices = ref<Notice[]>([])
const noticeTypes = ref<DictRecord[]>([])
const noticeType = ref('')
const noticeFormOpen = ref(false)
const noticeEditingId = ref<string | number | null>(null)
const noticeForm = reactive({ title: '', content: '', type: '' })

// 聚合待办
const todos = ref<AggregatedTodo[]>([])
const todoTab = ref<TodoType>('手工')
const todoFormOpen = ref(false)
const todoForm = reactive({
  text: '',
  projects: '',
  owner: '',
  due: '',
  prio: 'M' as NonNullable<AggregatedTodo['prio']>,
})

function dictName(d: DictRecord): string {
  const v = d.name ?? d.label ?? d.code ?? d.key ?? d.value ?? d.id
  return v === undefined || v === null ? '' : String(v)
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
function inScope(row: AggregatedTodo): boolean {
  if (!filter.project) return true
  const ps = projectsOf(row)
  return ps.length === 0 || ps.includes(filter.project)
}

const noticeTypeOptions = computed(() => {
  const set = new Set<string>([''])
  for (const d of noticeTypes.value) {
    const name = dictName(d)
    if (name) set.add(name)
  }
  for (const n of notices.value) if (n.type) set.add(n.type)
  return [...set]
})
const visibleNotices = computed(() => notices.value.filter((n) =>
  inScope(n as unknown as AggregatedTodo) && (!noticeType.value || (n.type || '未分类') === noticeType.value)))

const alertGroups = computed(() => LEVELS.map((l) => ({
  key: l.key,
  label: l.label,
  items: alerts.value.filter((a) => a.level === l.key
    && (!filter.project || !a.project || a.project === filter.project)),
})).filter((g) => g.items.length))

const todoGroups = computed(() => {
  const groups: Record<TodoType, AggregatedTodo[]> = { 问题: [], 计划: [], 手工: [] }
  for (const row of todos.value) {
    const type: TodoType = row.type === '问题' || row.type === '计划' ? row.type : '手工'
    if (inScope(row)) groups[type].push(row)
  }
  return groups
})

function meetingTarget(row: AggregatedTodo): { kind: MeetingKind; id: string | number } | null {
  const type: TodoType = row.type === '问题' || row.type === '计划' ? row.type : '手工'
  const id = type === '手工' ? row.id : todoTargetId(row, type)
  const kind: MeetingKind = type === '手工' ? 'todo' : type === '问题' ? 'issue' : 'plan'
  return id === undefined || id === null ? null : { kind, id }
}

const meetingIssues = ref<Issue[]>([])
const meetingManualTodos = ref<AggregatedTodo[]>([])
const meetingItems = computed(() => {
  const list: { row: AggregatedTodo; kind: MeetingKind; type: TodoType }[] = []
  const inProject = (project: string) => !filter.project || !project || project === filter.project
  for (const row of plans.value) {
    if (row.meeting_board && inProject(row.project)) {
      list.push({ row: row as unknown as AggregatedTodo, kind: 'plan', type: '计划' })
    }
  }
  for (const row of meetingIssues.value) {
    if (row.meeting_board && inProject(row.project)) {
      list.push({ row: row as unknown as AggregatedTodo, kind: 'issue', type: '问题' })
    }
  }
  for (const row of meetingManualTodos.value) {
    const projects = Array.isArray(row.projects) ? row.projects.map(String) : []
    if (row.meeting_board && (!filter.project || projects.length === 0 || projects.includes(filter.project))) {
      list.push({ row, kind: 'todo', type: '手工' })
    }
  }
  return list
})

// ---------- 加载 ----------
async function loadProjects(): Promise<void> {
  try {
    const list = await api.listProjects()
    projects.value = Array.isArray(list) ? list : []
  } catch (e) {
    fail('项目列表加载', e)
  }
}
async function loadStats(): Promise<void> {
  try {
    const query = filter.project ? { project: filter.project } : {}
    const [s, a] = await Promise.all([api.summary(query), api.homeAlerts(query)])
    summary.value = s ?? { issueTotal: 0, byStatus: {}, byPriority: {}, overdueCount: 0 }
    alerts.value = Array.isArray(a) ? a : []
  } catch (e) {
    fail('统计加载', e)
  }
}
async function loadNotices(): Promise<void> {
  try {
    const list = await extendedApi.listNotices()
    notices.value = Array.isArray(list) ? list : []
  } catch (e) {
    fail('通知加载', e)
  }
}
async function loadNoticeTypes(): Promise<void> {
  try {
    const list = await extendedApi.listDict('notice-types')
    noticeTypes.value = Array.isArray(list) ? list : []
  } catch (e) {
    fail('通知类型加载', e)
  }
}
async function loadTodos(): Promise<void> {
  try {
    const query = filter.project ? { project: filter.project } : {}
    const list = await extendedApi.listAggregatedTodos(query)
    todos.value = Array.isArray(list) ? list : []
  } catch (e) {
    fail('待办加载', e)
  }
}
async function loadPlans(): Promise<void> {
  try {
    const query = filter.project ? { project: filter.project } : {}
    const [p, i, t] = await Promise.all([
      api.listPlans(filter.project || undefined).catch(() => []),
      api.listIssues({ ...query, meeting_board: 'true', pageSize: 2000 }).catch(() => ({ list: [] })),
      extendedApi.listTodos({ ...query, meeting_board: 'true' }).catch(() => []),
    ])
    plans.value = Array.isArray(p) ? p : []
    meetingIssues.value = (i && i.list) || []
    meetingManualTodos.value = Array.isArray(t) ? t : []
  } catch (e) {
    fail('计划与会议看板来源加载', e)
  }
}
async function reloadAll(): Promise<void> {
  await Promise.all([loadStats(), loadNotices(), loadTodos(), loadPlans()])
  note('数据已刷新')
}
function resetProject(): void {
  filter.project = tokens.loginProject || ''
  void reloadAll()
}

// ---------- 统计下钻 / 预警跳转 ----------
function drill(kind: 'status' | 'priority', key: string): void {
  const kindLabel = kind === 'status' ? '状态' : '优先级'
  // 状态/优先级筛选由问题面板消费；计划统计先切到计划页签再手工选择。
  const targetKind: MobileNavigationRequest['kind'] = statTab.value === 'plan' ? 'plan' : 'issue'
  emit('navigate', {
    kind: targetKind,
    text: `${kindLabel}「${key}」`,
    status: kind === 'status' ? key : undefined,
    priority: kind === 'priority' ? key : undefined,
  })
  note(`已跳转到${targetKind === 'plan' ? '项目计划' : '问题跟踪'}，按${kindLabel}「${key}」查看`)
}
function openAlert(a: HomeAlert): void {
  const kind: MobileNavigationRequest['kind'] = a.module === 'plan' ? 'plan' : 'issue'
  const id = a.module === 'plan' ? a.planId : a.issueSeq
  emit('navigate', { kind, id, text: a.text })
  note(`已跳转到${kind === 'plan' ? '计划' : '问题'} ${id ?? '-'}（${a.project || '未指定项目'}）`)
}
function openTodo(row: AggregatedTodo): void {
  if (row.type === '手工') {
    note('手工待办请在待办页签编辑')
    return
  }
  const kind: MobileNavigationRequest['kind'] = row.type === '问题' ? 'issue' : 'plan'
  const id = todoTargetId(row, row.type === '问题' ? '问题' : '计划')
  emit('navigate', { kind, id, text: row.text || row.desc || row.title || row.ref_no || '' })
  note(`已跳转到${row.type} ${id ?? '-'}`)
}
function openMeeting(kind: MeetingKind, row: AggregatedTodo): void {
  if (kind === 'todo') {
    note('手工会议事项请在待办页签编辑')
    return
  }
  openTodo(row)
}

// ---------- 通知公告 ----------
function openNotice(row?: Notice): void {
  noticeEditingId.value = row?.id ?? null
  noticeForm.title = row?.title ?? ''
  noticeForm.content = row?.content ?? ''
  noticeForm.type = row?.type ?? ''
  noticeFormOpen.value = true
}
async function saveNotice(): Promise<void> {
  if (!noticeForm.title.trim()) {
    note('标题必填')
    return
  }
  try {
    const body: Partial<Notice> = {
      title: noticeForm.title.trim(),
      content: noticeForm.content,
      type: noticeForm.type || undefined,
    }
    if (noticeEditingId.value === null || noticeEditingId.value === undefined) {
      await extendedApi.createNotice(body)
    } else {
      await extendedApi.updateNotice(noticeEditingId.value, body)
    }
    note('通知已保存')
    noticeFormOpen.value = false
    await loadNotices()
  } catch (e) {
    fail('通知保存', e)
  }
}
async function removeNotice(row: Notice): Promise<void> {
  if (row.id === undefined || row.id === null) {
    note('该通知缺少编号，无法删除')
    return
  }
  try {
    await extendedApi.deleteNotice(row.id)
    note('通知已删除')
    await loadNotices()
  } catch (e) {
    fail('通知删除', e)
  }
}

// ---------- 待办 ----------
function onDoneChange(row: AggregatedTodo, e: Event): void {
  void toggleDone(row, (e.target as HTMLInputElement).checked)
}
async function toggleDone(row: AggregatedTodo, checked: boolean): Promise<void> {
  const id = manualTodoId(row)
  if (id === undefined || id === null) {
    note('该待办缺少编号，无法更新完成状态')
    return
  }
  try {
    await extendedApi.updateTodo(id, { ...row, done: checked })
    note(checked ? '已标记完成' : '已取消完成')
    await loadTodos()
  } catch (e) {
    fail('待办更新', e)
  }
}
function openTodoForm(): void {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  todoForm.text = ''
  todoForm.projects = filter.project
  todoForm.owner = ''
  todoForm.due = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  todoForm.prio = 'M'
  todoFormOpen.value = true
}
async function createManualTodo(): Promise<void> {
  if (!todoForm.text.trim()) {
    note('待办内容必填')
    return
  }
  if (!todoForm.due) {
    note('截止日期必填，否则聚合待办不展示该记录')
    return
  }
  try {
    const body: Partial<AggregatedTodo> = {
      type: '手工',
      text: todoForm.text.trim(),
      projects: todoForm.projects.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
      owner: todoForm.owner.trim() || undefined,
      due: todoForm.due || undefined,
      prio: todoForm.prio,
      done: false,
      meeting_board: false,
    }
    await extendedApi.createTodo(body)
    note('手工待办已新增')
    todoFormOpen.value = false
    await loadTodos()
  } catch (e) {
    fail('待办新增', e)
  }
}
function onMeetingChange(row: AggregatedTodo, e: Event): void {
  void toggleMeeting(row, (e.target as HTMLInputElement).checked)
}
async function toggleMeeting(row: AggregatedTodo, checked: boolean): Promise<void> {
  const target = meetingTarget(row)
  if (!target) {
    note('该事项缺少编号，无法更新会议看板标记')
    return
  }
  try {
    await extendedApi.toggleMeetingFlag(target.kind, target.id, checked)
    row.meeting_board = checked
    note(checked ? '已加入会议看板' : '已移出会议看板')
    if (statTab.value === 'meeting') await loadTodos()
  } catch (e) {
    fail('会议看板标记更新', e)
  }
}

onMounted(() => {
  void loadProjects()
  void loadNoticeTypes()
  void reloadAll()
})
</script>

<template>
  <div class="m6-panel">
    <div class="panel-title">首页工作台</div>
    <p class="panel-note m2-msg">{{ message }}</p>

    <!-- 统计口径过滤 -->
    <div class="m6-filter m2-filters">
      <label>统计口径
        <select v-model="filter.project" @change="reloadAll">
          <option value="">全部项目</option>
          <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
        </select>
      </label>
      <button @click="reloadAll">刷新</button>
      <button @click="resetProject">重置</button>
    </div>
    <p class="panel-note">按本人负责 / 开发 / 提交的问题统计，随项目筛选自动刷新。</p>

    <!-- KPI 卡片 -->
    <div class="m6-kpis">
      <div class="m6-kpi"><b>{{ summary.projectCount || 0 }}</b><small>可见项目</small></div>
      <div class="m6-kpi"><b>{{ summary.issueTotal }}</b><small>问题总数</small></div>
      <div class="m6-kpi m6-kpi--danger"><b>{{ summary.overdueCount }}</b><small>逾期未关闭</small></div>
      <div class="m6-kpi"><b>{{ resolvedRate }}%</b><small>已解决占比</small></div>
    </div>

    <!-- 三大统计页签 -->
    <div class="m6-tabs m6-scroll-x">
      <button
        v-for="t in STAT_TABS"
        :key="t.key"
        class="m6-tab"
        :class="{ 'm6-tab--active': statTab === t.key }"
        @click="statTab = t.key"
      >{{ t.key === 'meeting' ? `${t.label} (${meetingItems.length})` : t.label }}</button>
    </div>

    <div v-show="statTab === 'issue'" class="m6-stat">
      <p class="panel-note">问题跟踪：按状态 / 优先级统计，点击标签查看下钻条件。</p>
      <div class="m6-dist">
        <span class="m6-dist-label">状态</span>
        <button v-for="(n, k) in summary.byStatus" :key="k" class="chip m6-chip" @click="drill('status', k)">{{ k }} {{ n }}</button>
        <span v-if="!Object.keys(summary.byStatus).length" class="m2-empty">暂无状态分布。</span>
      </div>
      <div class="m6-dist">
        <span class="m6-dist-label">优先级</span>
        <button v-for="(n, k) in summary.byPriority" :key="k" class="chip m6-chip" @click="drill('priority', k)">{{ k }} {{ n }}</button>
        <span v-if="!Object.keys(summary.byPriority).length" class="m2-empty">暂无优先级分布。</span>
      </div>
    </div>

    <div v-show="statTab === 'plan'" class="m6-stat">
      <div class="m6-kpis">
        <div class="m6-kpi"><b>{{ planSummary.total }}</b><small>计划总数（末级）</small></div>
        <div class="m6-kpi"><b>{{ planSummary.byStatus['进行中'] }}</b><small>进行中</small></div>
        <div class="m6-kpi m6-kpi--danger"><b>{{ planSummary.overdue }}</b><small>逾期未完成</small></div>
        <div class="m6-kpi"><b>{{ planSummary.rate }}%</b><small>平均完成率</small></div>
      </div>
      <div class="m6-dist">
        <span class="m6-dist-label">状态</span>
        <button v-for="(n, k) in planSummary.byStatus" :key="k" class="chip m6-chip" @click="drill('status', k)">{{ k }} {{ n }}</button>
      </div>
    </div>

    <div v-show="statTab === 'meeting'" class="m6-stat">
      <p v-if="!meetingItems.length" class="m2-empty">暂无标记为会议看板的事项（可在下方待办中开启标记）。</p>
      <div v-for="item in meetingItems" :key="`${item.kind}-${item.row.id ?? item.row.seq ?? item.row.plan_id}`" class="m6-card">
        <div class="m6-card-main">{{ item.row.text || item.row.desc || field(item.row, 'title') || '未命名事项' }}</div>
        <div class="m6-card-meta">{{ item.type }} · {{ item.row.project || '全员' }} · 负责人 {{ item.row.owner || '—' }}</div>
        <label class="m6-switch">会议看板
          <input type="checkbox" :checked="!!item.row.meeting_board" @change="onMeetingChange(item.row, $event)">
        </label>
        <button class="m6-link" @click="openMeeting(item.kind, item.row)">查看</button>
      </div>
    </div>

    <!-- 通知公告 -->
    <details class="m6-fold" open>
      <summary>通知公告（{{ notices.length }}）</summary>
      <div class="m6-chips m6-scroll-x">
        <button
          v-for="t in noticeTypeOptions"
          :key="t"
          class="chip m6-chip"
          :class="{ 'm6-chip--active': noticeType === t }"
          @click="noticeType = t"
        >{{ t || '全部' }}</button>
      </div>
      <div class="m2-actions">
        <button @click="openNotice()">新增通知</button>
      </div>
      <div v-if="noticeFormOpen" class="m2-detail">
        <label>标题<input v-model="noticeForm.title" maxlength="255" placeholder="请输入标题" /></label>
        <label>内容<textarea v-model="noticeForm.content" rows="3" placeholder="请输入内容"></textarea></label>
        <label>类型
          <select v-model="noticeForm.type">
            <option value="">未分类</option>
            <option v-for="t in noticeTypes" :key="dictName(t)" :value="dictName(t)">{{ dictName(t) }}</option>
          </select>
        </label>
        <div class="m2-actions">
          <button @click="saveNotice">保存</button>
          <button @click="noticeFormOpen = false">取消</button>
        </div>
      </div>
      <p v-if="!visibleNotices.length" class="m2-empty">暂无通知公告（演示数据为空）。</p>
      <div v-for="n in visibleNotices" :key="n.id ?? n.title" class="m6-card">
        <div class="m6-card-main"><span v-if="n.type" class="chip">{{ n.type }}</span>{{ n.title || '未命名通知' }}</div>
        <div class="m6-card-meta">{{ n.content || '（无内容）' }}</div>
        <div class="m2-actions">
          <button @click="openNotice(n)">编辑</button>
          <button @click="removeNotice(n)">删除</button>
        </div>
      </div>
    </details>

    <!-- 待办事项：按 问题/计划/手工 分类 -->
    <details class="m6-fold" open>
      <summary>待办事项（{{ todos.length }}）</summary>
      <div class="m6-tabs m6-scroll-x">
        <button
          v-for="t in TODO_TYPES"
          :key="t"
          class="m6-tab"
          :class="{ 'm6-tab--active': todoTab === t }"
          @click="todoTab = t"
        >{{ t }}（{{ todoGroups[t].length }}）</button>
      </div>
      <div class="m2-actions">
        <button @click="openTodoForm">新增手工待办</button>
      </div>
      <div v-if="todoFormOpen" class="m2-detail">
        <label>内容<input v-model="todoForm.text" maxlength="512" placeholder="请输入待办内容" /></label>
        <label>项目<input v-model="todoForm.projects" placeholder="多个项目用逗号分隔，留空为全员" /></label>
        <label>负责人<input v-model="todoForm.owner" placeholder="选填" /></label>
        <label>截止日期<input v-model="todoForm.due" type="date" required /></label>
        <label>优先级
          <select v-model="todoForm.prio">
            <option v-for="p in PRIOS" :key="p" :value="p">{{ p }}</option>
          </select>
        </label>
        <div class="m2-actions">
          <button @click="createManualTodo">保存</button>
          <button @click="todoFormOpen = false">取消</button>
        </div>
      </div>
      <p v-if="!todoGroups[todoTab].length" class="m2-empty">暂无{{ todoTab }}待办（演示数据为空）。</p>
      <div v-for="(row, i) in todoGroups[todoTab]" :key="row.id ?? i" class="m6-card" :class="{ 'm6-card--done': row.done }">
        <div class="m6-card-main">{{ row.text || row.desc || row.title || row.ref_no || '未命名待办' }}</div>
        <div class="m6-card-meta">
          {{ projectsOf(row).join('、') || '全员' }} · 负责人 {{ row.owner || '—' }}
          <template v-if="row.due"> · 截止 {{ field(row, 'due') }}</template>
          <template v-if="row.prio"> · {{ row.prio }}</template>
        </div>
        <div class="m6-card-ops">
          <button class="m6-link" @click="openTodo(row)">查看</button>
          <label v-if="todoTab === '手工'" class="m6-switch">完成
            <input type="checkbox" :checked="!!row.done" @change="onDoneChange(row, $event)">
          </label>
          <label class="m6-switch">会议看板
            <input type="checkbox" :checked="!!row.meeting_board" @change="onMeetingChange(row, $event)">
          </label>
        </div>
      </div>
    </details>
  </div>
</template>

<style scoped>
.m6-panel { width: 100%; }
.m6-filter { align-items: flex-end; }
.m6-filter label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; flex: 1 1 140px; }
.m6-filter select { width: 100%; }

.m6-kpis { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
.m6-kpi { flex: 1 1 90px; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 10px 6px; text-align: center; background: var(--surface2, #f9fafb); }
.m6-kpi b { display: block; font-size: 20px; color: var(--accent, #2563eb); }
.m6-kpi small { font-size: 12px; opacity: .7; }
.m6-kpi--danger b { color: var(--red, #dc2626); }

.m6-scroll-x { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.m6-tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border, #eef0f3); margin: 6px 0; }
.m6-tab { flex: 0 0 auto; border: 0; background: transparent; padding: 8px 10px; font-size: 13px; color: var(--muted, #6b7280); white-space: nowrap; border-bottom: 2px solid transparent; }
.m6-tab--active { color: var(--accent, #2563eb); border-bottom-color: var(--accent, #2563eb); font-weight: 600; }
.m6-stat { margin: 8px 0; }
.m6-dist { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 6px 0; }
.m6-dist-label { font-size: 12px; color: var(--muted, #6b7280); width: 36px; flex: none; }
.m6-chip { flex: 0 0 auto; border: 0; cursor: pointer; }
.m6-chip--active { background: var(--accent, #2563eb); color: #fff; }

.m6-fold { margin: 10px 0; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 8px; }
.m6-fold > summary { cursor: pointer; font-size: 14px; font-weight: 600; padding: 2px 0 6px; }
.m6-chips { display: flex; gap: 6px; margin: 4px 0; }
.m6-alert-group { margin: 6px 0; }
.m6-group-title { font-size: 12px; color: var(--muted, #6b7280); margin: 6px 0; }
.m6-card { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 8px; margin-bottom: 6px; background: var(--surface, #fff); }
.m6-card--done { opacity: .6; }
.m6-card-main { font-size: 13px; line-height: 1.5; }
.m6-card-meta { font-size: 12px; color: var(--muted, #6b7280); margin-top: 2px; line-height: 1.5; }
.m6-card-ops { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; }
.m6-switch { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
.m6-link { border: 0; background: transparent; color: var(--accent, #2563eb); padding: 4px 0; font-size: 12px; }
.m6-fold :deep(.m2-detail label) { font-size: 12px; }
.m6-fold :deep(.m2-detail input),
.m6-fold :deep(.m2-detail select),
.m6-fold :deep(.m2-detail textarea) { font-size: 13px; }
</style>
