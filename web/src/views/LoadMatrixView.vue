<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import http from '@/api/http'
import { useAuthStore } from '@/store/auth'
import { getLoadMatrix } from '@/api/stats'
import { listPlans } from '@/api/projectPlans'
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const todayStr = () => new Date().toLocaleDateString('sv-SE')
const q = reactive({ from: '', to: '', granularity: 'month', dimension: 'owner', projects: [...auth.defaultProjects] })
watch(q.projects, (codes) => {
  if (!auth.isSystemAdmin && !codes.length && auth.defaultProjects.length) q.projects = [...auth.defaultProjects]
})
const parseProjectCodes = (v) => [...new Set(String(v || '').split(',').map((s) => s.trim()).filter(Boolean))]
const projectParam = () => q.projects.join(',')
const data = ref(null)
const loading = ref(false)
const projectOptions = ref([])

const granLabel = computed(() => ({ day: '日', week: '周', month: '月', quarter: '季度' })[q.granularity] || '月')
const dimensionLabel = computed(() => (q.dimension === 'owner_assistant' ? '按负责人+配合人' : '按负责人'))
const colLabel = (key) => (q.granularity === 'week' ? `${key} 起` : key)
const fmtHours = (value) => {
  const n = Number(value) || 0
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '')
}
const colSubLabel = (key) => {
  const hours = data.value?.colCapacity?.[key]
  const days = data.value?.colCapacityDays?.[key]
  if (!hours && !days) return ''
  return `${fmtHours(hours)}h/${days || 0}天`
}
const chartWidth = (rate) => `${Math.min(Math.max(Number(rate) || 0, 0), 200) / 2}%`
const chartValue = (cell) => (!cell || !cell.hours ? '—' : `${cell.rate}%`)

function cellClass(cell) {
  if (!cell || !cell.hours) return 'lv-none'
  if (cell.rate < 80) return 'lv-low'
  if (cell.rate <= 100) return 'lv-mid'
  if (cell.rate <= 150) return 'lv-high'
  return 'lv-over'
}
function cellText(cell) {
  if (!cell || !cell.hours) return '—'
  return `${cell.hours}h · ${cell.rate}%`
}

async function applyDefaultRange() {
  try {
    const plans = await listPlans(projectParam() ? { project: projectParam() } : {})
    const starts = plans.map((p) => p.start_date).filter(Boolean).sort()
    const ends = plans.map((p) => p.end_date).filter(Boolean).sort()
    q.from = starts[0] || todayStr()
    q.to = ends.at(-1) || todayStr()
  } catch { /* 读取计划失败时保留当前周期 */ }
}

async function load() {
  if (!q.from || !q.to) return ElMessage.warning('请选择统计周期')
  if (q.from > q.to) return ElMessage.warning('开始日期不能晚于结束日期')
  loading.value = true
  try {
    data.value = await getLoadMatrix({
      from: q.from, to: q.to, granularity: q.granularity, dimension: q.dimension, project: projectParam(),
    })
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}

async function onProjectChange() {
  await applyDefaultRange()
  await load()
}
function backToPlan() {
  const project = projectParam()
  router.push({ path: '/plan', query: project ? { project } : {} })
}

onMounted(async () => {
  try {
    const cfg = await http.get('/config/fields', { params: { scope: 1 } })
    projectOptions.value = (cfg.projects || []).map((p) => ({ code: p.code, name: p.name || p.code }))
  } catch { /* 项目下拉失败不影响查询 */ }
  const fromRoute = parseProjectCodes(route.query.project)
  q.projects = fromRoute.length ? fromRoute : [...auth.defaultProjects]
  await applyDefaultRange()
  await load()
})
watch(() => route.query.project, async (value) => {
  const next = parseProjectCodes(value)
  if (next.join(',') === q.projects.join(',')) return
  q.projects = next
  await onProjectChange()
})
</script>

<template>
  <div class="load-page" v-loading="loading">
    <div class="topbar">
      <el-button @click="backToPlan">返回项目计划</el-button>
      <span class="brand">人员负载矩阵</span>
      <el-select v-model="q.projects" multiple collapse-tags collapse-tags-tooltip :clearable="auth.isSystemAdmin"
        placeholder="全部项目" style="width: 240px" @change="onProjectChange">
        <el-option v-for="p in projectOptions" :key="p.code" :value="p.code" :label="p.name" />
      </el-select>
      <span class="ops-label">统计维度</span>
      <el-select v-model="q.dimension" style="width: 160px" @change="load">
        <el-option label="按负责人" value="owner" />
        <el-option label="按负责人+配合人" value="owner_assistant" />
      </el-select>
      <span class="ops-label">周期</span>
      <el-date-picker v-model="q.from" type="date" value-format="YYYY-MM-DD"
        placeholder="开始日期" style="width: 140px" @change="load" />
      <span class="ops-label">至</span>
      <el-date-picker v-model="q.to" type="date" value-format="YYYY-MM-DD"
        placeholder="结束日期" style="width: 140px" @change="load" />
      <span class="ops-label">粒度</span>
      <el-radio-group v-model="q.granularity" @change="load">
        <el-radio-button value="day">日</el-radio-button>
        <el-radio-button value="week">周</el-radio-button>
        <el-radio-button value="month">月</el-radio-button>
        <el-radio-button value="quarter">季</el-radio-button>
      </el-radio-group>
      <el-button type="primary" size="small" @click="load">查询</el-button>
    </div>

    <el-card shadow="never">
      <template #header>
        <div class="hd">
          <span>人 × {{ granLabel }}负载矩阵 · 格内为工时 / 利用率（按工作日产能）；列名小字为产能小时 / 工作日数</span>
          <span v-if="data" class="hint">{{ dimensionLabel }} · {{ data.from }} ~ {{ data.to }} · 共 {{ data.persons.length }} 人</span>
        </div>
      </template>

      <div v-if="data" class="matrix-wrap">
        <table class="matrix">
          <thead>
            <tr>
              <th class="row-hd">人员</th>
              <th v-for="c in data.cols" :key="c">
                <div>{{ colLabel(c) }}</div>
                <div v-if="colSubLabel(c)" class="col-sub">{{ colSubLabel(c) }}</div>
              </th>
              <th class="sum">合计</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="person in data.persons" :key="person">
              <td class="row-hd">{{ person }}</td>
              <td v-for="c in data.cols" :key="c" :class="cellClass(data.matrix[person][c])">
                {{ cellText(data.matrix[person][c]) }}
              </td>
              <td class="sum num">{{ data.rowTotals[person] }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td class="row-hd">合计</td>
              <td v-for="c in data.cols" :key="c" class="num">{{ data.colTotals[c] }}</td>
              <td class="sum num">{{ data.grandTotal }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div v-else class="empty">暂无数据</div>

      <div v-if="['month', 'quarter'].includes(q.granularity) && data" class="chart-card">
        <div class="chart-title">{{ granLabel }}负载图 · 柱长按 0~200% 映射，竖线为 100% 产能</div>
        <div class="chart-scroll">
          <div class="chart-grid" :style="{ '--cols': data.cols.length }">
            <div class="chart-row chart-head">
              <span class="chart-person">人员</span>
              <span v-for="c in data.cols" :key="c" class="chart-month">{{ colLabel(c) }}</span>
            </div>
            <div v-for="person in data.persons" :key="person" class="chart-row">
              <span class="chart-person" :title="person">{{ person }}</span>
              <span v-for="c in data.cols" :key="c" class="chart-cell">
                <span class="chart-track" :title="`${person} ${c}：${cellText(data.matrix[person][c])}`">
                  <i class="chart-mark"></i>
                  <i class="chart-bar" :class="cellClass(data.matrix[person][c])"
                    :style="{ width: chartWidth(data.matrix[person][c]?.rate) }"></i>
                </span>
                <em class="chart-value">{{ chartValue(data.matrix[person][c]) }}</em>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="legend">
        <span><i class="lv-low"></i>低于 80%</span>
        <span><i class="lv-mid"></i>80-100%</span>
        <span><i class="lv-high"></i>超 100-150%</span>
        <span><i class="lv-over"></i>严重超 150%</span>
        <span><i class="lv-none"></i>无排工</span>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.load-page { padding: 12px; }
.topbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.brand { font-size: 18px; font-weight: 700; }
.ops-label { font-size: 12px; color: var(--el-text-color-secondary); }
.hd { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.hint { font-size: 12px; color: var(--el-text-color-secondary); }
.empty { color: var(--el-text-color-disabled); font-size: 13px; padding: 16px 0; }
.matrix-wrap { overflow: auto; max-height: calc(100vh - 260px); border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.matrix {
  --matrix-head-bg: #e8f4ff;
  --matrix-label-bg: #f2f7fd;
  --matrix-total-bg: #dcebf9;
  --matrix-head-color: #3c5a75;
  border-collapse: separate; border-spacing: 0; width: 100%; font-size: 13px;
}
.matrix th, .matrix td { border-right: 1px solid var(--el-border-color-lighter); border-bottom: 1px solid var(--el-border-color-lighter); padding: 7px 10px; text-align: center; white-space: nowrap; }
.matrix thead th { background: var(--matrix-head-bg); color: var(--matrix-head-color); position: sticky; top: 0; z-index: 3; }
.matrix thead th .col-sub { font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); margin-top: 2px; }
.matrix .row-hd { position: sticky; left: 0; z-index: 2; background: var(--matrix-label-bg); color: var(--matrix-head-color); text-align: left; font-weight: 600; min-width: 90px; }
.matrix thead .row-hd { z-index: 4; }
.matrix tfoot td { background: var(--matrix-head-bg); color: var(--matrix-head-color); font-weight: 600; }
.matrix .sum { background: var(--matrix-total-bg); color: var(--matrix-head-color); }
.matrix .num { font-variant-numeric: tabular-nums; }
.matrix td.lv-low { background: #e8f4ff; color: #1f6feb; }
.matrix td.lv-mid { background: #fff4d6; color: #9a6700; }
.matrix td.lv-high { background: #ffe0b2; color: #a34e00; }
.matrix td.lv-over { background: #ffd6d6; color: #b42318; }
.matrix td.lv-none { background: #edf7f4; color: #5a9b8f; }
.chart-card { margin-top: 12px; padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.chart-title { margin-bottom: 8px; font-size: 12px; font-weight: 600; color: var(--el-text-color-primary); }
.chart-scroll { overflow-x: auto; }
.chart-grid { min-width: calc(90px + var(--cols) * 92px); }
.chart-row { display: grid; grid-template-columns: 90px repeat(var(--cols), minmax(86px, 1fr)); align-items: center; gap: 6px; margin-bottom: 6px; }
.chart-head { font-size: 11px; color: var(--el-text-color-secondary); }
.chart-month { text-align: center; white-space: nowrap; }
.chart-person { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.chart-cell { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.chart-track { position: relative; display: block; width: 100%; height: 12px; background: #f2f4f7; border-radius: 6px; overflow: hidden; }
.chart-mark { position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--el-text-color-secondary); opacity: .5; z-index: 2; }
.chart-bar { display: block; height: 100%; border-radius: 6px; min-width: 0; }
.chart-bar:not(.lv-none) { min-width: 3px; }
.chart-bar.lv-low { background: #1f6feb; }
.chart-bar.lv-mid { background: #e6a700; }
.chart-bar.lv-high { background: #ef8a17; }
.chart-bar.lv-over { background: #d92d20; }
.chart-bar.lv-none { background: transparent; }
.chart-value { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.legend { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 10px; font-size: 12px; color: var(--el-text-color-secondary); }
.legend i { display: inline-block; width: 12px; height: 12px; margin-right: 5px; vertical-align: -2px; border-radius: 2px; }
.legend i.lv-low { background: #e8f4ff; }
.legend i.lv-mid { background: #fff4d6; }
.legend i.lv-high { background: #ffe0b2; }
.legend i.lv-over { background: #ffd6d6; }
.legend i.lv-none { background: #edf7f4; border: 1px solid #a8d5cc; }
</style>
