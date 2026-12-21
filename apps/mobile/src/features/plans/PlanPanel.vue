<script setup lang="ts">
// 计划菜单：仅展示人员负载矩阵与对应过滤条件；项目/日期/配色口径与 web LoadMatrixView 对齐。
import { computed, onMounted, reactive, ref } from 'vue'
import { api, USE_MOCK, tokens, type IssueFieldConfig } from '../../core/api'
import type { LoadMatrix, LoadMatrixCell, Plan, Project } from '../../core/dto'

const projects = ref<Project[]>([])
const selectedProjects = ref<string[]>([])
const matrix = ref<LoadMatrix>({ project: null, persons: [], cols: [], matrix: {} })
const message = ref('')
const params = reactive({ from: '', to: '', granularity: 'month', dimension: 'owner' })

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
function toggleProject(code: string): void {
  const next = [...selectedProjects.value]
  const i = next.indexOf(code)
  if (i >= 0) next.splice(i, 1)
  else next.push(code)
  selectedProjects.value = next
  void onProjectChange()
}
function clearProjects(): void {
  selectedProjects.value = []
  void onProjectChange()
}

onMounted(async () => {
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
      <div class="m3-project-filter">
        <span class="m3-filter-label">项目（多选）</span>
        <div class="m3-chips">
          <button type="button" class="m3-chip" :class="{ active: !selectedProjects.length }" @click="clearProjects">全部项目</button>
          <button
            v-for="p in projects"
            :key="p.code"
            type="button"
            class="m3-chip"
            :class="{ active: selectedProjects.includes(p.code) }"
            @click="toggleProject(p.code)"
          >{{ p.name || p.code }}</button>
        </div>
      </div>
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
  </div>
</template>

<style scoped>
.m3-project-filter { flex: 1 1 100%; }
.m3-filter-label { display: block; font-size: 12px; color: var(--text-muted, #6b7280); }
.m3-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 8px; }
.m3-chip { padding: 4px 10px; border: 1px solid var(--border, #e5e7eb); border-radius: 999px; background: transparent; font-size: 12px; }
.m3-chip.active { background: var(--primary, #2563eb); border-color: var(--primary, #2563eb); color: #fff; }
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
</style>
