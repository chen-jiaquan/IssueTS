<script setup lang="ts">
// 计划菜单：仅展示人员负载矩阵与对应过滤条件；项目/日期/配色口径与 web LoadMatrixView 对齐。
import { computed, inject, onMounted, reactive, ref, watch } from 'vue'
import { api, USE_MOCK, tokens, type IssueFieldConfig } from '../../core/api'
import { mobileNavigationKey, type MobileNavigationTarget } from '../../core/navigation'
import type { CurrentUser, LoadMatrix, LoadMatrixCell, Plan, Project } from '../../core/dto'

const projects = ref<Project[]>([])
const selectedProjects = ref<string[]>([])
const matrix = ref<LoadMatrix>({ project: null, persons: [], cols: [], matrix: {} })
const message = ref('')
const params = reactive({ from: '', to: '', granularity: 'month', dimension: 'owner' })
const profile = ref<CurrentUser | null>(null)
const planEditOpen = ref(false)
const planEditLoading = ref(false)
const planEditMessage = ref('')
const planEditOriginal = ref<Plan | null>(null)
const planEditForm = reactive({
  id: '' as string | number,
  project: '',
  seq_no: '',
  title: '',
  owner: '',
  owner_code: '',
  status: '未开始',
  start_date: '',
  end_date: '',
  hours: 0,
  man_days: 0,
  completion_rate: 0,
  note: '',
  meeting_board: false,
})

const projectParam = computed(() => selectedProjects.value.join(','))
const projectLabel = computed(() => selectedProjects.value.length
  ? selectedProjects.value.map((code) => projects.value.find((p) => p.code === code)?.name || code).join('、')
  : '全部项目')
const todayStr = (): string => new Date().toLocaleDateString('sv-SE')
const granLabel = computed(() => ({ day: '日', week: '周', month: '月', quarter: '季度' })[params.granularity] || '月')

function fmtHours(value: unknown): string {
  const n = Number(value) || 0
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '')
}
function colLabel(key: string): string { return params.granularity === 'week' ? `${key} 起` : key }
function colSubLabel(key: string): string {
  const hours = matrix.value.colCapacity?.[key]
  const days = matrix.value.colCapacityDays?.[key]
  if (!hours && !days) return ''
  return `${fmtHours(hours)}h/${days || 0}天`
}
function cellClass(cell?: LoadMatrixCell): string {
  if (!cell || !cell.hours) return 'lv-none'
  if (cell.rate < 80) return 'lv-low'
  if (cell.rate <= 100) return 'lv-mid'
  if (cell.rate <= 150) return 'lv-high'
  return 'lv-over'
}
function cellText(cell?: LoadMatrixCell): string {
  if (!cell || !cell.hours) return '—'
  return `${fmtHours(cell.hours)}h · ${cell.rate}%`
}

const displayCols = computed(() => matrix.value.cols.map((key) => ({
  key,
  label: colLabel(key),
  sub: colSubLabel(key),
  total: matrix.value.colTotals?.[key] ?? 0,
})))
const rows = computed(() => matrix.value.persons.map((person) => ({
  person,
  total: matrix.value.rowTotals?.[person] ?? 0,
  cells: matrix.value.cols.map((col) => {
    const raw = matrix.value.matrix[person]?.[col]
    return { col, raw, text: cellText(raw) }
  }),
})))

function note(text: string): void { message.value = text }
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
function fmtDate(v: unknown): string {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v as string)
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function loadProjects(): Promise<void> {
  try {
    const cfg: IssueFieldConfig = await api.issueFieldConfig()
    projects.value = Array.isArray(cfg.projects) ? cfg.projects : []
  } catch {
    try {
      projects.value = await api.listProjects()
    } catch (e) {
      note(`项目列表加载失败：${(e as Error).message}`)
    }
  }
  selectedProjects.value = tokens.loginProject ? [tokens.loginProject] : []
}

async function applyDefaultRange(): Promise<void> {
  try {
    const plans: Plan[] = await api.listPlans(projectParam.value || undefined)
    const starts = plans.map((p) => p.start_date).filter(Boolean).sort()
    const ends = plans.map((p) => p.end_date).filter(Boolean).sort()
    params.from = starts[0] || todayStr()
    params.to = ends[ends.length - 1] || todayStr()
  } catch (e) {
    note(`计划日期读取失败，保留当前周期：${(e as Error).message}`)
  }
}

async function loadMatrix(): Promise<void> {
  if (!params.from || !params.to) { note('请选择统计周期'); return }
  if (params.from > params.to) { note('开始日期不能晚于结束日期'); return }
  try {
    const query: Record<string, unknown> = { ...params, project: projectParam.value }
    if (!query.project) delete query.project
    matrix.value = await api.loadMatrix(query)
    note(`项目 ${projectLabel.value} · 人员 ${matrix.value.persons.length} · 周期 ${matrix.value.cols.length}${USE_MOCK ? '（Mock）' : ''}`)
  } catch (e) { note(`负载矩阵失败：${(e as Error).message}`) }
}

async function onProjectChange(): Promise<void> {
  await applyDefaultRange()
  await loadMatrix()
}
function onProjectSelect(): void {
  const values = selectedProjects.value.filter(Boolean)
  selectedProjects.value = values
  void onProjectChange()
}

// 从待办聚合“编辑”进入时，加载对应计划并打开最小编辑表单；其余字段沿用原记录。
async function openPlanEdit(id?: string | number | null): Promise<void> {
  if (id === undefined || id === null) { note('该待办缺少计划编号'); return }
  if (!hasPerm('PLAN_SAVE')) { note('当前账号无计划编辑权限'); return }
  planEditOpen.value = true
  planEditLoading.value = true
  planEditMessage.value = '计划详情加载中…'
  try {
    const findPlan = (list: Plan[]): Plan | undefined => list.find((p) => String(p.id) === String(id))
    let plans = await api.listPlans(projectParam.value || undefined)
    let plan = findPlan(plans)
    if (!plan) {
      plans = await api.listPlans()
      plan = findPlan(plans)
    }
    if (!plan) {
      planEditMessage.value = '未找到该计划，可能无权限或已被删除'
      return
    }
    planEditOriginal.value = plan
    Object.assign(planEditForm, {
      id: plan.id,
      project: plan.project || '',
      seq_no: plan.seq_no || '',
      title: plan.title || '',
      owner: plan.owner || '',
      owner_code: plan.owner_code || '',
      status: plan.status || '未开始',
      start_date: fmtDate(plan.start_date),
      end_date: fmtDate(plan.end_date),
      hours: Number(plan.hours) || 0,
      man_days: Number(plan.man_days) || 0,
      completion_rate: Number(plan.completion_rate) || 0,
      note: plan.note || '',
      meeting_board: !!plan.meeting_board,
    })
    planEditMessage.value = ''
  } catch (e) {
    planEditMessage.value = `计划详情加载失败：${(e as Error).message}`
  } finally {
    planEditLoading.value = false
  }
}

function closePlanEdit(): void {
  planEditOpen.value = false
  planEditLoading.value = false
  planEditMessage.value = ''
  planEditOriginal.value = null
}

async function savePlanEdit(): Promise<void> {
  const title = planEditForm.title.trim()
  if (!title) { note('计划名称必填'); return }
  if (!planEditForm.project) { note('项目必填'); return }
  if (planEditForm.start_date && planEditForm.end_date && planEditForm.end_date < planEditForm.start_date) {
    note('结束日期不能早于开始日期')
    return
  }
  const payload: Record<string, unknown> = {
    ...((planEditOriginal.value || {}) as unknown as Record<string, unknown>),
    id: planEditForm.id,
    project: planEditForm.project,
    seq_no: planEditForm.seq_no,
    title,
    owner: planEditForm.owner,
    owner_code: planEditForm.owner_code,
    status: planEditForm.status || '未开始',
    start_date: planEditForm.start_date || null,
    end_date: planEditForm.end_date || null,
    hours: Number(planEditForm.hours) || 0,
    man_days: Number(planEditForm.man_days) || 0,
    completion_rate: Number(planEditForm.completion_rate) || 0,
    note: planEditForm.note,
    meeting_board: !!planEditForm.meeting_board,
  }
  if (payload.parent_id === '__root__') payload.parent_id = null
  if (Array.isArray(payload.predecessor)) payload.predecessor = payload.predecessor.join(',')
  planEditMessage.value = '保存中…'
  try {
    await api.updatePlan(planEditForm.id, payload as unknown as Plan)
    closePlanEdit()
    note('计划已保存')
    await loadMatrix()
  } catch (e) {
    planEditMessage.value = `保存失败：${(e as Error).message}`
  }
}

const navigation = inject(mobileNavigationKey) ?? ref<MobileNavigationTarget | null>(null)
watch(navigation, (target) => {
  if (!target || target.kind !== 'plan' || target.mode !== 'edit') return
  void openPlanEdit(target.id)
}, { immediate: true })

onMounted(async () => {
  profile.value = await api.me().catch(() => null)
  await loadProjects()
  await applyDefaultRange()
  await loadMatrix()
})
</script>

<template>
  <div>
    <div class="panel-title">人员负载</div>
    <p class="panel-note">
      <span class="chip">GET /api/stats/load-matrix</span>
      <span class="chip">GET /api/project-plans</span>
    </p>
    <div class="m2-filters">
      <label class="m3-project-filter">
        <span>项目（多选）</span>
        <select v-model="selectedProjects" multiple @change="onProjectSelect">
          <option value="">全部项目</option>
          <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
        </select>
      </label>
      <input v-model="params.from" type="date" placeholder="开始日期" @change="loadMatrix" />
      <input v-model="params.to" type="date" placeholder="结束日期" @change="loadMatrix" />
      <select v-model="params.granularity" @change="loadMatrix">
        <option value="day">日</option>
        <option value="week">周</option>
        <option value="month">月</option>
        <option value="quarter">季</option>
      </select>
      <select v-model="params.dimension" @change="loadMatrix">
        <option value="owner">按负责人</option>
        <option value="owner_assistant">按负责人+配合人</option>
      </select>
      <button @click="loadMatrix">查询</button>
    </div>
    <p class="panel-note">项目 {{ projectLabel }} · {{ granLabel }}负载 · {{ params.from }} ~ {{ params.to }} · {{ matrix.persons.length }} 人</p>
    <div class="m3-matrix-wrap">
      <table class="m3-matrix m3-load-matrix">
        <thead>
          <tr>
            <th class="m3-row-head">人员</th>
            <th v-for="c in displayCols" :key="c.key">
              <div>{{ c.label }}</div>
              <div v-if="c.sub" class="m3-col-sub">{{ c.sub }}</div>
            </th>
            <th class="m3-sum">合计</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!rows.length"><td :colspan="displayCols.length + 2">暂无负载数据</td></tr>
          <tr v-for="row in rows" :key="row.person">
            <th class="m3-row-head">{{ row.person }}</th>
            <td v-for="cell in row.cells" :key="cell.col" :class="cellClass(cell.raw)">{{ cell.text }}</td>
            <td class="m3-sum">{{ fmtHours(row.total) }}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td class="m3-row-head">合计</td>
            <td v-for="c in displayCols" :key="c.key" class="m3-sum">{{ fmtHours(c.total) }}</td>
            <td class="m3-sum">{{ fmtHours(matrix.grandTotal || 0) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <div class="m3-legend">
      <span><i class="lv-low"></i>低于 80%</span>
      <span><i class="lv-mid"></i>80-100%</span>
      <span><i class="lv-high"></i>超 100-150%</span>
      <span><i class="lv-over"></i>严重超 150%</span>
      <span><i class="lv-none"></i>无排工</span>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>

    <div v-if="planEditOpen" class="m2-detail m3-plan-edit">
      <div class="panel-title">编辑计划</div>
      <p v-if="planEditLoading" class="panel-note">{{ planEditMessage }}</p>
      <template v-else>
        <label>任务名称 *<input v-model="planEditForm.title" placeholder="请输入任务名称" /></label>
        <label>编号<input v-model="planEditForm.seq_no" placeholder="WBS 编号" /></label>
        <label>负责人<input v-model="planEditForm.owner" placeholder="负责人姓名" /></label>
        <label>状态<input v-model="planEditForm.status" placeholder="未开始" /></label>
        <label>开始日期<input v-model="planEditForm.start_date" type="date" /></label>
        <label>结束日期<input v-model="planEditForm.end_date" type="date" /></label>
        <label>工时<input v-model.number="planEditForm.hours" type="number" min="0" /></label>
        <label>人天<input v-model.number="planEditForm.man_days" type="number" min="0" /></label>
        <label>完成率（%）<input v-model.number="planEditForm.completion_rate" type="number" min="0" max="100" /></label>
        <label>备注<textarea v-model="planEditForm.note" rows="2" /></label>
        <label class="m7-check"><input v-model="planEditForm.meeting_board" type="checkbox" /> 会议看板</label>
        <p v-if="planEditMessage" class="panel-note">{{ planEditMessage }}</p>
        <div class="m2-actions">
          <button @click="savePlanEdit">保存</button>
          <button @click="closePlanEdit">取消</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.m3-project-filter { display: flex; flex: 1 1 160px; flex-direction: column; gap: 2px; min-width: 0; font-size: 12px; color: var(--text-muted, #6b7280); }
.m3-project-filter select { width: 100%; min-height: 76px; }
.m3-load-matrix { border-collapse: separate; border-spacing: 0; min-width: max-content; font-size: 12px; }
.m3-load-matrix th, .m3-load-matrix td { border-right: 1px solid var(--border, #e5e7eb); border-bottom: 1px solid var(--border, #e5e7eb); padding: 6px 8px; text-align: center; white-space: nowrap; }
.m3-load-matrix thead th, .m3-load-matrix tfoot td { background: #e8f4ff; color: #3c5a75; font-weight: 600; }
.m3-load-matrix thead th { position: sticky; top: 0; z-index: 2; }
.m3-load-matrix .m3-row-head { position: sticky; left: 0; z-index: 1; background: #f2f7fd; color: #3c5a75; text-align: left; }
.m3-load-matrix thead .m3-row-head { z-index: 3; }
.m3-load-matrix .m3-sum { background: #dcebf9; color: #3c5a75; font-weight: 600; }
.m3-col-sub { font-size: 10px; font-weight: 400; color: var(--text-muted, #6b7280); }
.m3-load-matrix td.lv-none { background: #edf7f4; color: #5a9b8f; }
.m3-load-matrix td.lv-low { background: #e8f4ff; color: #1f6feb; }
.m3-load-matrix td.lv-mid { background: #fff4d6; color: #9a6700; }
.m3-load-matrix td.lv-high { background: #ffe0b2; color: #a34e00; }
.m3-load-matrix td.lv-over { background: #ffd6d6; color: #b42318; }
.m3-legend { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; font-size: 11px; color: var(--text-muted, #6b7280); }
.m3-legend i { display: inline-block; width: 10px; height: 10px; margin-right: 4px; vertical-align: -1px; border-radius: 2px; }
.m3-legend i.lv-none { background: #edf7f4; border: 1px solid #a8d5cc; }
.m3-legend i.lv-low { background: #e8f4ff; }
.m3-legend i.lv-mid { background: #fff4d6; }
.m3-legend i.lv-high { background: #ffe0b2; }
.m3-legend i.lv-over { background: #ffd6d6; }
.m3-plan-edit { margin-top: 12px; }
.m3-plan-edit label { font-size: 12px; }
.m3-plan-edit .m7-check { flex-direction: row !important; align-items: center; gap: 6px !important; }
</style>
