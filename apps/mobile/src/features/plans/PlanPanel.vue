<script setup lang="ts">
// 计划菜单：仅展示人员负载矩阵与对应过滤条件。
import { computed, onMounted, reactive, ref } from 'vue'
import { api, USE_MOCK, tokens } from '../../core/api'
import type { LoadMatrix, Project } from '../../core/dto'

const projects = ref<Project[]>([])
const matrix = ref<LoadMatrix>({ project: null, persons: [], cols: [], matrix: {} })
const message = ref('')
const params = reactive({
  from: '2026-11-01',
  to: '2027-02-28',
  granularity: 'month',
  dimension: 'owner',
  project: '',
})

const rows = computed(() => matrix.value.persons.map((person) => ({
  person,
  cells: matrix.value.cols.map((col) => {
    const cell = matrix.value.matrix[person]?.[col]
    return { col, hours: cell?.hours ?? 0, rate: cell?.rate ?? 0 }
  }),
})))

function note(text: string): void { message.value = text }

async function loadProjects(): Promise<void> {
  try {
    const list = await api.listProjects()
    projects.value = Array.isArray(list) ? list : []
    params.project = tokens.loginProject || projects.value[0]?.code || ''
  } catch (e) { note(`项目列表加载失败：${(e as Error).message}`) }
}

async function loadMatrix(): Promise<void> {
  if (!params.from || !params.to) { note('请选择统计周期'); return }
  if (params.from > params.to) { note('开始日期不能晚于结束日期'); return }
  try {
    const query: Record<string, unknown> = { ...params }
    if (!query.project) delete query.project
    matrix.value = await api.loadMatrix(query)
    note(`人员 ${matrix.value.persons.length} · 周期 ${matrix.value.cols.length}${USE_MOCK ? '（Mock）' : ''}`)
  } catch (e) { note(`负载矩阵失败：${(e as Error).message}`) }
}

onMounted(() => { void loadProjects().then(() => loadMatrix()) })
</script>

<template>
  <div>
    <div class="panel-title">人员负载</div>
    <p class="panel-note">
      <span class="chip">GET /api/stats/load-matrix</span>
    </p>
    <div class="m2-filters">
      <select v-model="params.project">
        <option value="">全部项目</option>
        <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
      </select>
      <input v-model="params.from" placeholder="开始日期 YYYY-MM-DD" />
      <input v-model="params.to" placeholder="结束日期 YYYY-MM-DD" />
      <select v-model="params.granularity">
        <option value="day">日</option>
        <option value="week">周</option>
        <option value="month">月</option>
        <option value="quarter">季</option>
      </select>
      <select v-model="params.dimension">
        <option value="owner">按负责人</option>
        <option value="owner_assistant">按负责人+配合人</option>
      </select>
      <button @click="loadMatrix">查询</button>
    </div>
    <p class="panel-note">共 {{ matrix.persons.length }} 人 · {{ matrix.cols.length }} 个周期</p>
    <div class="m3-matrix-wrap">
      <table class="m3-matrix">
        <thead>
          <tr><th>人员</th><th v-for="c in matrix.cols" :key="c">{{ c }}</th></tr>
        </thead>
        <tbody>
          <tr v-if="!rows.length"><td :colspan="matrix.cols.length + 1">暂无负载数据</td></tr>
          <tr v-for="row in rows" :key="row.person">
            <th>{{ row.person }}</th>
            <td v-for="cell in row.cells" :key="cell.col">{{ cell.hours }}h / {{ cell.rate }}%</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>
