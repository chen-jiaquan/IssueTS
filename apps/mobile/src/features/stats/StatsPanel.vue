<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { api } from '../../core/api'
import type { IssueFieldConfig } from '../../core/api'
import { STAT_TIME_FIELDS, STAT_GRANULARITIES } from '../../core/constants'
import type { PivotResult } from '../../core/dto'

// 统计菜单只保留 web 的「负责人统计」报表与对应过滤条件。
const PERSON_FIELDS = [
  { key: 'owner', label: '负责人' },
  { key: 'developer', label: '开发人员' },
  { key: 'reporter', label: '提交人' },
]
const pivot = ref<PivotResult>({ rows: [], cols: [], matrix: {}, rowTotals: {}, colTotals: {}, grandTotal: 0 })
const message = ref('')
const config = ref<IssueFieldConfig>({ fields: [], dicts: {}, personnel: [], projects: [], customFields: [] })
const params = reactive({
  personField: 'owner',
  timeField: 'planEnd',
  granularity: 'month',
  project: [] as string[],
  stage: [] as string[],
  status: ['未开始', '进行中'] as string[],
  dateFrom: '',
  dateTo: '',
})

function note(text: string) { message.value = text }

const projectOptions = computed(() => (config.value.projects || []).map((p) => ({ value: p.code, label: p.name || p.code })))
const stageOptions = computed(() => (config.value.dicts.stage || [])
  .filter((d) => !d.project_code || (params.project.length > 0 && params.project.includes(d.project_code)))
  .map((d) => ({ value: d.value, label: d.label || d.value })))
const statusOptions = computed(() => (config.value.dicts.status || []).map((d) => ({ value: d.value, label: d.label || d.value })))
const personLabel = computed(() => PERSON_FIELDS.find((f) => f.key === params.personField)?.label || '负责人')
const timeLabel = computed(() => STAT_TIME_FIELDS.find((f) => f.key === params.timeField)?.label || '预计完成')
const granLabel = computed(() => STAT_GRANULARITIES.find((g) => g.key === params.granularity)?.label || '月')

function colLabel(col: string): string {
  if (col === '（空）') return col
  if (params.granularity === 'month') return `${col}月`
  if (params.granularity === 'week') return `${col.slice(5)}周`
  return col.slice(5)
}

function toggle(list: string[], value: string): void {
  const index = list.indexOf(value)
  if (index >= 0) list.splice(index, 1)
  else list.push(value)
}
function toggleProject(value: string): void {
  toggle(params.project, value)
  const allowed = stageOptions.value.map((o) => o.value)
  params.stage = params.stage.filter((s) => allowed.includes(s))
  void loadPivot()
}

async function loadMeta(): Promise<void> {
  try {
    config.value = await api.issueFieldConfig()
    const loginProject = (await api.me().catch(() => null))?.projects?.[0]
      || (config.value.projects || [])[0]?.code
    if (loginProject && config.value.projects.some((p) => p.code === loginProject)) params.project = [loginProject]
  } catch (e) {
    note(`过滤项加载失败：${(e as Error).message}`)
  }
}

async function loadPivot(): Promise<void> {
  const query: Record<string, unknown> = {
    dim: 'owner',
    personField: params.personField,
    timeField: params.timeField,
    granularity: params.granularity,
  }
  if (params.project.length) query.project = params.project.join(',')
  if (params.stage.length) query.stage = params.stage.join(',')
  if (params.status.length) query.status = params.status.join(',')
  if (params.dateFrom) query.dateFrom = params.dateFrom
  if (params.dateTo) query.dateTo = params.dateTo
  try {
    pivot.value = await api.pivot(query)
    note(`负责人统计 ${pivot.value.rows.length} 行 × ${pivot.value.cols.length} 列 · 合计 ${pivot.value.grandTotal}`)
  } catch (e) {
    note(`统计加载失败：${(e as Error).message}`)
  }
}

async function drillDown(row: string, col: string): Promise<void> {
  const query: Record<string, unknown> = { project: params.project.join(',') || undefined }
  if (params.status.length) query.status = params.status.join(',')
  if (params.stage.length) query.stage = params.stage.join(',')
  if (params.dateFrom) query.dateFrom = params.dateFrom
  if (params.dateTo) query.dateTo = params.dateTo
  query[params.personField] = row
  try {
    const res = await api.listIssues(query)
    note(`下钻 ${row}/${colLabel(col)}：匹配 ${res.total} 条问题`)
  } catch (e) {
    note(`下钻失败：${(e as Error).message}`)
  }
}

onMounted(() => { void loadMeta().then(() => loadPivot()) })
</script>

<template>
  <div>
    <div class="panel-title">负责人统计</div>
    <p class="panel-note"><span class="chip">GET /api/stats/pivot</span></p>

    <div class="m2-filters">
      <select v-model="params.personField" @change="loadPivot">
        <option v-for="f in PERSON_FIELDS" :key="f.key" :value="f.key">{{ f.label }}</option>
      </select>
      <select v-model="params.timeField" @change="loadPivot">
        <option v-for="f in STAT_TIME_FIELDS" :key="f.key" :value="f.key">{{ f.label }}</option>
      </select>
      <select v-model="params.granularity" @change="loadPivot">
        <option v-for="g in STAT_GRANULARITIES" :key="g.key" :value="g.key">{{ g.label }}</option>
      </select>
      <input v-model="params.dateFrom" type="date" :placeholder="`${timeLabel}起`" @change="loadPivot" />
      <input v-model="params.dateTo" type="date" :placeholder="`${timeLabel}止`" @change="loadPivot" />
      <button @click="loadPivot">刷新</button>
    </div>

    <div class="stat-filter">
      <span class="stat-filter-label">项目（多选，留空为全部）</span>
      <div class="stat-chips">
        <button v-for="p in projectOptions" :key="p.value" type="button" class="stat-chip" :class="{ active: params.project.includes(p.value) }" @click="toggleProject(p.value)">{{ p.label }}</button>
      </div>
    </div>
    <div class="stat-filter">
      <span class="stat-filter-label">阶段（跟随项目过滤）</span>
      <div class="stat-chips">
        <button v-for="s in stageOptions" :key="s.value" type="button" class="stat-chip" :class="{ active: params.stage.includes(s.value) }" @click="toggle(params.stage, s.value); loadPivot()">{{ s.label }}</button>
      </div>
    </div>
    <div class="stat-filter">
      <span class="stat-filter-label">状态（默认未开始 / 进行中）</span>
      <div class="stat-chips">
        <button v-for="s in statusOptions" :key="s.value" type="button" class="stat-chip" :class="{ active: params.status.includes(s.value) }" @click="toggle(params.status, s.value); loadPivot()">{{ s.label }}</button>
      </div>
    </div>

    <div class="m3-section">
      <div class="panel-title">{{ personLabel }} × {{ timeLabel }}（{{ granLabel }}） · 合计 {{ pivot.grandTotal }} 条</div>
      <div class="m3-matrix-wrap">
        <table class="m3-matrix">
          <thead>
            <tr>
              <th>{{ personLabel }}</th>
              <th v-for="c in pivot.cols" :key="c">{{ colLabel(c) }}</th>
              <th>合计</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in pivot.rows" :key="r">
              <th>{{ r }}</th>
              <td v-for="c in pivot.cols" :key="c" @click="drillDown(r, c)">{{ pivot.matrix[r]?.[c] ?? 0 }}</td>
              <td>{{ pivot.rowTotals[r] ?? 0 }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>合计</th>
              <td v-for="c in pivot.cols" :key="c">{{ pivot.colTotals?.[c] ?? 0 }}</td>
              <td>{{ pivot.grandTotal }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p v-if="!pivot.rows.length" class="m2-empty">暂无统计数据</p>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>

<style scoped>
.stat-filter { margin: 8px 0; }
.stat-filter-label { display: block; font-size: 12px; color: var(--muted, #6b7280); margin-bottom: 4px; }
.stat-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.stat-chip { flex: 0 0 auto; border: 1px solid var(--border, #e5e7eb); border-radius: 14px; background: var(--surface, #fff); color: var(--muted, #6b7280); padding: 4px 10px; font-size: 12px; }
.stat-chip.active { background: var(--accent, #2563eb); border-color: var(--accent, #2563eb); color: #fff; }
</style>
