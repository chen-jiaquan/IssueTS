<script setup lang="ts">
// 基础档案设置（手机端）：9 个页签 + 顶部「申请审核」折叠区。
// 窄屏适配：横向滚动页签、卡片列表、内联表单、原生 details 折叠面板；mock 空数据友好展示。
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { extendedApi } from '../../core/api'
import { platform } from '../../platform'
import type { DictRecord, ReviewableApplication } from '../../core/dto'

type ArchiveKind = 'projects' | 'products' | 'personnel'
type DictKind = 'dict-items' | 'custom-fields' | 'notice-types' | 'todo-prios'
type SimpleTab = ArchiveKind | DictKind
type TabKey = SimpleTab | 'required-fields' | 'plan-calendar'

interface FieldDef { key: string; label: string; placeholder?: string; type?: 'bool' }
interface TabConfig { label: string; fields: FieldDef[]; titleKey: string }

const ARCHIVE_KINDS: ArchiveKind[] = ['projects', 'products', 'personnel']
const TAB_ORDER: TabKey[] = [
  'projects', 'products', 'personnel', 'dict-items', 'custom-fields',
  'notice-types', 'todo-prios', 'required-fields', 'plan-calendar',
]
const TAB_LABELS: Record<TabKey, string> = {
  projects: '项目', products: '产品', personnel: '人员',
  'dict-items': '字典', 'custom-fields': '自定义字段',
  'notice-types': '通知类型', 'todo-prios': '待办优先级',
  'required-fields': '必填字段', 'plan-calendar': '计划日历',
}
// 统一字段口径：档案页按 code 定位，字典页按 key/value/label 维护。
const TAB_CFG: Record<SimpleTab, TabConfig> = {
  projects: {
    label: '项目',
    titleKey: 'name',
    fields: [
      { key: 'code', label: '编码', placeholder: '请输入项目编码' },
      { key: 'name', label: '名称', placeholder: '请输入项目名称' },
      { key: 'company_name', label: '公司名称' },
      { key: 'status', label: '状态' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  products: {
    label: '产品',
    titleKey: 'name',
    fields: [
      { key: 'code', label: '编码', placeholder: '请输入产品编码' },
      { key: 'name', label: '名称', placeholder: '请输入产品名称' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  personnel: {
    label: '人员',
    titleKey: 'name',
    fields: [
      { key: 'code', label: '编码', placeholder: '请输入人员编码' },
      { key: 'name', label: '姓名', placeholder: '请输入姓名' },
      { key: 'phone', label: '手机' },
      { key: 'email', label: '邮箱' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  'dict-items': {
    label: '字典',
    titleKey: 'label',
    fields: [
      { key: 'key', label: '键', placeholder: '请输入字典键' },
      { key: 'value', label: '值' },
      { key: 'label', label: '显示名' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  'custom-fields': {
    label: '自定义字段',
    titleKey: 'label',
    fields: [
      { key: 'key', label: '键', placeholder: '请输入字段键' },
      { key: 'value', label: '值' },
      { key: 'label', label: '显示名' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  'notice-types': {
    label: '通知类型',
    titleKey: 'label',
    fields: [
      { key: 'key', label: '键', placeholder: '请输入类型键' },
      { key: 'value', label: '值' },
      { key: 'label', label: '显示名' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
  'todo-prios': {
    label: '待办优先级',
    titleKey: 'label',
    fields: [
      { key: 'key', label: '键', placeholder: '请输入优先级键' },
      { key: 'value', label: '值' },
      { key: 'label', label: '显示名' },
      { key: 'enabled', label: '启用', type: 'bool' },
    ],
  },
}

const activeTab = ref<TabKey>('projects')
const loading = ref(false)
const message = ref('')

// 所有操作统一通过本地提示条 + 平台通知反馈（沿用移动端现有面板约定）。
function note(text: string): void {
  message.value = text
  platform.notify(text)
}
function fail(prefix: string, e: unknown): void {
  note(`${prefix}失败：${e instanceof Error ? e.message : String(e)}`)
}
function text(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (Array.isArray(v)) return v.map(text).join('、')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
function pretty(v: unknown): string {
  try { return JSON.stringify(v ?? {}, null, 2) } catch { return '{}' }
}
function parseJson(raw: string, label: string): DictRecord | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      note(`${label}须为 JSON 对象`)
      return null
    }
    return parsed as DictRecord
  } catch {
    note(`${label}不是合法 JSON`)
    return null
  }
}
function splitList(raw: string): string[] {
  return String(raw || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)
}
function isArchiveKind(key: TabKey): key is ArchiveKind {
  return (ARCHIVE_KINDS as string[]).includes(key)
}
function isSimpleTab(key: TabKey): key is SimpleTab {
  return key in TAB_CFG
}

// ---------- 7 个统一列表页签 ----------
function emptyRows(): Record<SimpleTab, DictRecord[]> {
  return {
    projects: [], products: [], personnel: [],
    'dict-items': [], 'custom-fields': [], 'notice-types': [], 'todo-prios': [],
  }
}
const rowsByTab = reactive<Record<SimpleTab, DictRecord[]>>(emptyRows())
const simpleRows = computed<DictRecord[]>(() => isSimpleTab(activeTab.value) ? rowsByTab[activeTab.value] : [])
const currentCfg = computed<TabConfig>(() => isSimpleTab(activeTab.value) ? TAB_CFG[activeTab.value] : TAB_CFG.projects)
const isArchiveTab = computed(() => isArchiveKind(activeTab.value))

function rowKeyOf(row: DictRecord, tab: SimpleTab): string | number {
  if (isArchiveKind(tab)) return text(row.code)
  return row.key ?? row.id ?? text(row.code)
}
function keyOf(row: DictRecord): string | number {
  return isSimpleTab(activeTab.value) ? rowKeyOf(row, activeTab.value) : (row.id ?? row.key ?? '')
}
function titleOf(row: DictRecord): string {
  const cfg = currentCfg.value
  return text(row[cfg.titleKey]) || text(row.value) || text(row.code) || text(row.key) || '未命名'
}

async function loadSimple(tab: SimpleTab): Promise<void> {
  loading.value = true
  try {
    rowsByTab[tab] = isArchiveKind(tab)
      ? ((await extendedApi.listArchive(tab)) ?? []) as DictRecord[]
      : ((await extendedApi.listDict(tab)) ?? [])
  } catch (e) {
    fail('档案加载失败', e)
  } finally {
    loading.value = false
  }
}

// 内联新增/编辑表单
const formOpen = ref(false)
const editingId = ref<string | number | null>(null)
const form = reactive<Record<string, unknown>>({})

function openForm(row?: DictRecord): void {
  editingId.value = null
  Object.keys(form).forEach((k) => delete form[k])
  for (const f of currentCfg.value.fields) {
    form[f.key] = f.type === 'bool'
      ? (row ? row[f.key] !== false : true)
      : (row ? text(row[f.key]) : '')
    if (row) editingId.value = rowKeyOf(row, activeTab.value as SimpleTab)
  }
  formOpen.value = true
}

function keyFieldOf(tab: SimpleTab): string { return isArchiveKind(tab) ? 'code' : 'key' }

async function saveForm(): Promise<void> {
  const tab = activeTab.value as SimpleTab
  const keyField = keyFieldOf(tab)
  const payload: DictRecord = {}
  for (const f of TAB_CFG[tab].fields) {
    payload[f.key] = f.type === 'bool' ? !!form[f.key] : String(form[f.key] ?? '').trim()
  }
  if (!String(payload[keyField] ?? '').trim()) {
    note(`${TAB_CFG[tab].fields.find((f) => f.key === keyField)?.label ?? '编码'}必填`)
    return
  }
  loading.value = true
  try {
    if (isArchiveKind(tab)) {
      if (editingId.value !== null) await extendedApi.updateArchive(tab, String(editingId.value), payload)
      else await extendedApi.createArchive(tab, payload)
    } else if (editingId.value !== null) {
      await extendedApi.updateDict(tab, editingId.value, payload)
    } else {
      await extendedApi.createDict(tab, payload)
    }
    note('已保存')
    formOpen.value = false
    await loadSimple(tab)
  } catch (e) {
    fail('保存失败', e)
  } finally {
    loading.value = false
  }
}

async function removeRow(row: DictRecord): Promise<void> {
  const tab = activeTab.value as SimpleTab
  const key = rowKeyOf(row, tab)
  if (!key) { note('缺少标识，无法删除'); return }
  loading.value = true
  try {
    if (isArchiveKind(tab)) await extendedApi.deleteArchive(tab, String(key))
    else await extendedApi.deleteDict(tab, key)
    note('已删除')
    await loadSimple(tab)
  } catch (e) {
    fail('删除失败', e)
  } finally {
    loading.value = false
  }
}

// 人员批量分配项目入口
const batchOpen = ref(false)
const batchForm = reactive({ codes: '', projects: '' })
async function saveBatch(): Promise<void> {
  const codes = splitList(batchForm.codes)
  const projects = splitList(batchForm.projects)
  if (!codes.length || !projects.length) { note('请填写人员编码与项目编码（多个用逗号分隔）'); return }
  try {
    const res = (await extendedApi.batchAssignPersonnelProjects({ codes, projects })) as DictRecord | null
    note(`批量分配完成：${text(res?.updated ?? codes.length)} 名人员`)
    batchOpen.value = false
    await loadSimple('personnel')
  } catch (e) {
    fail('批量分配失败', e)
  }
}

// ---------- 顶部申请审核 ----------
const projectApps = ref<ReviewableApplication[]>([])
const registrations = ref<ReviewableApplication[]>([])
async function loadApplications(): Promise<void> {
  try { projectApps.value = (await extendedApi.listProjectApplications()) ?? [] }
  catch (e) { fail('项目申请加载失败', e) }
  try { registrations.value = (await extendedApi.listRegistrations()) ?? [] }
  catch (e) { fail('注册申请加载失败', e) }
}
async function reviewProject(row: ReviewableApplication, approved: boolean): Promise<void> {
  try {
    await extendedApi.reviewProjectApplication(row.code, { approved })
    note(approved ? '项目申请已通过' : '项目申请已拒绝')
    await loadApplications()
  } catch (e) {
    fail('审核失败', e)
  }
}
async function reviewRegistration(row: ReviewableApplication, approved: boolean): Promise<void> {
  try {
    await extendedApi.reviewRegistration(row.code, { approved })
    note(approved ? '注册申请已通过' : '注册申请已拒绝')
    await loadApplications()
  } catch (e) {
    fail('审核失败', e)
  }
}

// ---------- 必填字段：展示规则 + 编辑当前配置 ----------
const requiredRules = ref<DictRecord>({})
const requiredConfigText = ref('{}')
const requiredLoading = ref(false)
async function loadRequired(): Promise<void> {
  requiredLoading.value = true
  try {
    const [rules, config] = await Promise.all([
      extendedApi.requiredFieldsRules(),
      extendedApi.requiredFields(),
    ])
    requiredRules.value = (rules ?? {}) as DictRecord
    requiredConfigText.value = pretty(config ?? {})
  } catch (e) {
    fail('必填字段加载失败', e)
  } finally {
    requiredLoading.value = false
  }
}
async function saveRequired(): Promise<void> {
  const payload = parseJson(requiredConfigText.value, '必填字段配置')
  if (!payload) return
  try {
    await extendedApi.saveRequiredFields(payload)
    note('必填字段配置已保存')
    await loadRequired()
  } catch (e) {
    fail('保存失败', e)
  }
}

// ---------- 计划日历 ----------
const calendars = ref<DictRecord[]>([])
const calendarYear = ref(String(new Date().getFullYear()))
const calForm = reactive({ project: '', holidays: '', workdays: '', hours_per_day: '' })
const calEditingId = ref<string | number | null>(null)
const calendarFormOpen = ref(false)
async function loadCalendar(): Promise<void> {
  loading.value = true
  try {
    calendars.value = ((await extendedApi.planCalendarsArchive()) ?? []) as DictRecord[]
  } catch (e) {
    fail('计划日历加载失败', e)
  } finally {
    loading.value = false
  }
}
function openCalendar(row?: DictRecord): void {
  calEditingId.value = row ? (row.id ?? row.key ?? null) : null
  if (row?.year !== undefined && row?.year !== null) calendarYear.value = String(row.year)
  calForm.project = row ? text(row.project) : ''
  calForm.holidays = row ? (Array.isArray(row.holidays) ? row.holidays.join('，') : text(row.holidays)) : ''
  calForm.workdays = row ? (Array.isArray(row.workdays) ? row.workdays.join('，') : text(row.workdays)) : ''
  calForm.hours_per_day = row ? text(row.hours_per_day ?? '') : ''
  calendarFormOpen.value = true
}
async function saveCalendar(): Promise<void> {
  if (!calForm.project.trim()) { note('项目必填'); return }
  const payload: DictRecord = {
    project: calForm.project.trim(),
    holidays: splitList(calForm.holidays),
    workdays: splitList(calForm.workdays),
    hours_per_day: calForm.hours_per_day === '' ? null : Number(calForm.hours_per_day),
  }
  if (calEditingId.value !== null) payload.id = calEditingId.value
  try {
    await extendedApi.savePlanCalendar(calendarYear.value, payload)
    note('计划日历已保存')
    calendarFormOpen.value = false
    await loadCalendar()
  } catch (e) {
    fail('保存失败', e)
  }
}
async function removeCalendar(row: DictRecord): Promise<void> {
  const project = text(row.project)
  const year = row.year ?? calendarYear.value
  if (!project || project === 'ALL') {
    note('该记录缺少项目编码，请用“按年删除”处理全局日历')
    return
  }
  try {
    await extendedApi.deletePlanCalendar(project, year)
    note('计划日历已删除')
    await loadCalendar()
  } catch (e) {
    fail('删除失败', e)
  }
}
async function removeCalendarYear(): Promise<void> {
  const year = Number(calendarYear.value)
  if (!Number.isInteger(year)) { note('请输入有效年份'); return }
  try {
    await extendedApi.deletePlanCalendarYear(year)
    note(`${year} 年计划日历已删除`)
    await loadCalendar()
  } catch (e) {
    fail('按年删除失败', e)
  }
}
async function fetchGov(): Promise<void> {
  const year = Number(calendarYear.value)
  if (!Number.isInteger(year)) { note('请输入有效年份'); return }
  try {
    const data = (await extendedApi.fetchGovCalendar(year)) as DictRecord | undefined
    calEditingId.value = null
    calForm.project = 'ALL'
    calForm.holidays = Array.isArray(data?.holidays) ? data.holidays.join('，') : text(data?.holidays)
    calForm.workdays = Array.isArray(data?.workdays) ? data.workdays.join('，') : text(data?.workdays)
    calForm.hours_per_day = data?.hours_per_day === undefined || data?.hours_per_day === null ? '' : text(data.hours_per_day)
    calendarFormOpen.value = true
    note(`${year} 年政府日历已拉取，请确认后保存`)
    await loadCalendar()
  } catch (e) {
    fail('拉取失败', e)
  }
}

// ---------- 页签切换：按页签加载对应数据 ----------
function loadActive(): void {
  const tab = activeTab.value
  if (isSimpleTab(tab)) void loadSimple(tab)
  else if (tab === 'required-fields') void loadRequired()
  else if (tab === 'plan-calendar') void loadCalendar()
}
watch(activeTab, loadActive)
onMounted(() => {
  loadActive()
  void loadApplications()
})
</script>

<template>
  <div class="m8-panel">
    <div class="panel-title">基础档案设置</div>
    <p class="panel-note m2-msg">{{ message }}</p>

    <!-- 顶部折叠区：申请审核 -->
    <details class="m8-fold">
      <summary class="m8-fold-title">申请审核（项目 {{ projectApps.length }} · 注册 {{ registrations.length }}）</summary>
      <div class="m8-fold-body">
        <div class="m8-sub-title">项目申请</div>
        <p v-if="!projectApps.length" class="m2-empty">暂无待审核项目申请。</p>
        <div v-for="row in projectApps" :key="`p-${row.code}`" class="m8-card m8-app">
          <div class="m8-card-head">
            <b>{{ text(row.name) || row.code }}</b>
            <span class="chip">{{ text(row.status) || '待审核' }}</span>
          </div>
          <div class="m8-kvs">
            <span class="m8-kv">编码：{{ row.code }}</span>
            <span class="m8-kv">公司：{{ text(row.company_name) || '—' }}</span>
            <span class="m8-kv">申请人：{{ text(row.applicant) || '—' }}</span>
          </div>
          <div class="m2-actions">
            <button class="m8-primary" @click="reviewProject(row, true)">通过</button>
            <button class="m8-danger" @click="reviewProject(row, false)">拒绝</button>
          </div>
        </div>
        <div class="m8-sub-title">注册申请</div>
        <p v-if="!registrations.length" class="m2-empty">暂无待审核注册申请。</p>
        <div v-for="row in registrations" :key="`r-${row.code}`" class="m8-card m8-app">
          <div class="m8-card-head">
            <b>{{ text(row.name) || row.code }}</b>
            <span class="chip">{{ text(row.status) || '待审核' }}</span>
          </div>
          <div class="m8-kvs">
            <span class="m8-kv">编码：{{ row.code }}</span>
            <span class="m8-kv">公司：{{ text(row.company_name) || '—' }}</span>
          </div>
          <div class="m2-actions">
            <button class="m8-primary" @click="reviewRegistration(row, true)">通过</button>
            <button class="m8-danger" @click="reviewRegistration(row, false)">拒绝</button>
          </div>
        </div>
      </div>
    </details>

    <!-- 9 个页签：横向滚动 -->
    <div class="m8-tabs m8-scroll-x">
      <button
        v-for="key in TAB_ORDER"
        :key="key"
        class="m8-tab"
        :class="{ 'm8-tab--active': activeTab === key }"
        @click="activeTab = key"
      >{{ TAB_LABELS[key] }}</button>
    </div>

    <p v-if="loading" class="m2-empty">加载中…</p>

    <!-- 列表 + 内联表单页签 -->
    <template v-if="isSimpleTab(activeTab)">
      <div class="m8-toolbar">
        <button class="m8-primary" @click="openForm()">新增</button>
        <button v-if="activeTab === 'personnel'" @click="batchOpen = !batchOpen">批量分配项目</button>
      </div>

      <div v-if="batchOpen && activeTab === 'personnel'" class="m8-inline m2-detail">
        <div class="m8-sub-title">批量分配项目（追加，不覆盖已有项目）</div>
        <label>人员编码<input v-model="batchForm.codes" placeholder="多个编码用逗号分隔" /></label>
        <label>项目编码<input v-model="batchForm.projects" placeholder="多个编码用逗号分隔" /></label>
        <div class="m2-actions">
          <button class="m8-primary" @click="saveBatch">确认分配</button>
          <button @click="batchOpen = false">收起</button>
        </div>
      </div>

      <div v-if="formOpen" class="m8-inline m2-detail">
        <div class="m8-sub-title">{{ editingId === null ? '新增' : '编辑' }}{{ currentCfg.label }}</div>
        <label v-for="f in currentCfg.fields" :key="f.key">
          <template v-if="f.type === 'bool'">
            <span class="m8-check"><input v-model="form[f.key]" type="checkbox" /> {{ f.label }}</span>
          </template>
          <template v-else>
            {{ f.label }}
            <input v-model="form[f.key]" :placeholder="f.placeholder || f.label" />
          </template>
        </label>
        <div class="m2-actions">
          <button class="m8-primary" @click="saveForm">保存</button>
          <button @click="formOpen = false">取消</button>
        </div>
      </div>

      <p v-if="!simpleRows.length" class="m2-empty">暂无数据（演示数据为空）。</p>
      <div v-for="(row, i) in simpleRows" :key="keyOf(row) || i" class="m8-card">
        <div class="m8-card-head">
          <b>{{ titleOf(row) }}</b>
          <span v-if="row.enabled === false" class="m8-tag-off">已停用</span>
        </div>
        <div class="m8-kvs">
          <span v-for="f in currentCfg.fields.filter((x) => x.type !== 'bool' && x.key !== currentCfg.titleKey)" :key="f.key" class="m8-kv">
            {{ f.label }}：{{ text(row[f.key]) || '—' }}
          </span>
        </div>
        <div class="m2-actions">
          <button @click="openForm(row)">编辑</button>
          <button class="m8-danger" @click="removeRow(row)">删除</button>
        </div>
      </div>
    </template>

    <!-- 必填字段 -->
    <template v-else-if="activeTab === 'required-fields'">
      <p v-if="requiredLoading" class="m2-empty">加载中…</p>
      <details class="m8-fold" open>
        <summary class="m8-fold-title">当前规则（只读）</summary>
        <textarea class="m8-json" :value="pretty(requiredRules)" readonly rows="6"></textarea>
      </details>
      <div class="m8-inline m2-detail">
        <div class="m8-sub-title">当前配置（JSON 编辑）</div>
        <textarea v-model="requiredConfigText" class="m8-json" rows="8" placeholder="请输入 JSON 对象"></textarea>
        <div class="m2-actions">
          <button class="m8-primary" @click="saveRequired">保存配置</button>
          <button @click="loadRequired">重新加载</button>
        </div>
      </div>
    </template>

    <!-- 计划日历 -->
    <template v-else-if="activeTab === 'plan-calendar'">
      <div class="m8-toolbar m8-filters">
        <label>年份<input v-model="calendarYear" type="number" class="m8-year" /></label>
        <button @click="fetchGov">拉取政府日历</button>
        <button class="m8-danger" @click="removeCalendarYear">按年删除</button>
      </div>
      <div class="m8-toolbar">
        <button class="m8-primary" @click="openCalendar()">新增日历</button>
        <button @click="loadCalendar">刷新</button>
      </div>
      <div v-if="calendarFormOpen" class="m8-inline m2-detail">
        <div class="m8-sub-title">{{ calEditingId === null ? '新增' : '编辑' }}计划日历</div>
        <label>项目<input v-model="calForm.project" placeholder="请输入项目编码" /></label>
        <label>节假日（多个用逗号分隔）<input v-model="calForm.holidays" placeholder="如 2026-01-01，2026-01-02" /></label>
        <label>调休工作日（多个用逗号分隔）<input v-model="calForm.workdays" placeholder="如 2026-02-08" /></label>
        <label>每日工时<input v-model="calForm.hours_per_day" type="number" placeholder="选填" /></label>
        <div class="m2-actions">
          <button class="m8-primary" @click="saveCalendar">保存</button>
          <button @click="calendarFormOpen = false">取消</button>
        </div>
      </div>
      <p v-if="!calendars.length" class="m2-empty">暂无计划日历（演示数据为空）。</p>
      <div v-for="(row, i) in calendars" :key="text(row.id ?? row.project ?? i)" class="m8-card">
        <div class="m8-card-head"><b>{{ text(row.project) || '未命名日历' }}</b></div>
        <div class="m8-kvs">
          <span class="m8-kv">节假日：{{ text(row.holidays) || '—' }}</span>
          <span class="m8-kv">调休：{{ text(row.workdays) || '—' }}</span>
          <span class="m8-kv">每日工时：{{ text(row.hours_per_day ?? '—') }}</span>
        </div>
        <div class="m2-actions">
          <button @click="openCalendar(row)">编辑</button>
          <button class="m8-danger" @click="removeCalendar(row)">删除</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.m8-panel { width: 100%; }
.m8-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0; }
.m8-filters label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.m8-year { max-width: 120px; }
.m8-scroll-x { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.m8-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border, #eef0f3); margin: 8px 0; }
.m8-tab { flex: 0 0 auto; border: 0; background: transparent; padding: 8px 10px; font-size: 13px; color: var(--muted, #6b7280); white-space: nowrap; border-bottom: 2px solid transparent; }
.m8-tab--active { color: var(--accent, #2563eb); border-bottom-color: var(--accent, #2563eb); font-weight: 600; }

.m8-fold { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; margin: 8px 0; background: var(--surface, #fff); }
.m8-fold-title { padding: 8px 10px; font-size: 13px; font-weight: 600; color: var(--text, #374151); cursor: pointer; }
.m8-fold-body { padding: 0 10px 10px; border-top: 1px dashed var(--border, #e5e7eb); }
.m8-sub-title { font-size: 13px; font-weight: 600; margin: 8px 0 6px; }
.m8-inline { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; }
.m8-inline label { font-size: 12px; }
.m8-check { display: inline-flex; align-items: center; gap: 6px; }

.m8-card { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; background: var(--surface, #fff); }
.m8-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; margin-bottom: 4px; }
.m8-kvs { display: flex; flex-wrap: wrap; gap: 4px 12px; }
.m8-kv { font-size: 12px; color: var(--muted, #6b7280); line-height: 1.6; }
.m8-tag-off { font-size: 11px; padding: 1px 6px; border-radius: 10px; background: var(--surface2, #f3f4f6); color: var(--muted, #6b7280); }
.m8-app { background: var(--surface2, #fbfcff); }
.m8-json { width: 100%; font-size: 12px; font-family: monospace; line-height: 1.5; }
.m8-primary { background: var(--accent, #2563eb); border-color: var(--accent, #2563eb); color: #fff; }
.m8-danger { color: var(--red, #dc2626); }
</style>
