<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '../api/index.js'
import { STAT_DIMS, STAT_TIME_FIELDS, STAT_GRANULARITIES } from '../mock/data.js'

const emit = defineEmits(['notify', 'drill'])

const summary = ref({ projectCount: 0, issueTotal: 0, byStatus: {}, byPriority: {}, overdueCount: 0 })
const pivot = ref({ rows: [], cols: [], matrix: {}, rowTotals: {}, colTotals: {}, grandTotal: 0 })
const dim = ref('owner')
const timeField = ref('planEnd')
const granularity = ref('week')
const expanded = ref(true)

const unresolved = computed(() => {
  const done = (summary.value.byStatus?.['已解决'] || 0) + (summary.value.byStatus?.['关闭'] || 0)
  return Math.max(0, (summary.value.issueTotal || 0) - done)
})

const kpiCards = computed(() => [
  { key: 'issueTotal', label: '问题总数 issueTotal', value: summary.value.issueTotal || 0 },
  { key: 'unresolved', label: '未关闭（byStatus 推算）', value: unresolved.value },
  { key: 'overdueCount', label: '逾期 overdueCount', value: summary.value.overdueCount || 0 },
  { key: 'projectCount', label: '项目数 projectCount', value: summary.value.projectCount || 0 },
])

const trend = computed(() => (pivot.value.cols || []).map((col) => ({
  label: col,
  value: pivot.value.colTotals?.[col] || 0,
})))

const maxValue = computed(() => Math.max(1, ...trend.value.map((item) => item.value)))

const dimLabel = computed(() => STAT_DIMS.find((item) => item.key === dim.value)?.label || dim.value)
const timeFieldLabel = computed(() => STAT_TIME_FIELDS.find((item) => item.key === timeField.value)?.label || timeField.value)

function cellValue(row, col) {
  return pivot.value.matrix?.[row]?.[col] ?? 0
}

onMounted(async () => {
  const [s, p] = await Promise.all([api.summary(), api.pivot()])
  summary.value = s
  pivot.value = p
  dim.value = p.dim || 'owner'
  timeField.value = p.timeField || 'planEnd'
  granularity.value = p.granularity || 'week'
})

function drill(rowIndex, colIndex) {
  const row = pivot.value.rows[rowIndex]
  const col = pivot.value.cols[colIndex]
  const value = cellValue(row, col)
  emit('notify', `下钻：${dimLabel.value}=${row} · ${col} · ${value} 条`)
  emit('drill', { dim: dim.value, row, col, value })
}
</script>

<template>
  <div class="page">
    <div class="panel">
      <div class="panel-title">
        <h2>报表统计</h2>
        <span class="hint">字段对齐 summary / pivot</span>
      </div>
      <div class="row wrap">
        <label class="field grow">
          <span>维度 dim</span>
          <select v-model="dim">
            <option v-for="item in STAT_DIMS" :key="item.key" :value="item.key">{{ item.key }} · {{ item.label }}</option>
          </select>
        </label>
        <label class="field grow">
          <span>粒度 granularity</span>
          <select v-model="granularity">
            <option v-for="item in STAT_GRANULARITIES" :key="item.key" :value="item.key">{{ item.key }} · {{ item.label }}</option>
          </select>
        </label>
      </div>
      <label class="field" style="margin-top: 12px">
        <span>时间字段 timeField</span>
        <select v-model="timeField">
          <option v-for="item in STAT_TIME_FIELDS" :key="item.key" :value="item.key">{{ item.key }} · {{ item.label }}</option>
        </select>
      </label>
      <div class="chips">
        <span class="chip active">字段值均为后端 key</span>
        <span class="chip">Mock 返回固定样例</span>
      </div>
    </div>

    <div class="kpi-grid">
      <div v-for="item in kpiCards" :key="item.key" class="kpi-card">
        <div class="kpi-label">{{ item.label }}</div>
        <div class="kpi-value">{{ item.value }}</div>
      </div>
    </div>

    <div class="panel" style="margin-top: 12px">
      <div class="panel-title">
        <h2>问题趋势（colTotals）</h2>
        <span class="hint">{{ granularity }} · {{ timeFieldLabel }}</span>
      </div>
      <div class="bars">
        <div v-for="item in trend" :key="item.label" class="bar-col">
          <div class="bar" :style="{ height: `${Math.round((item.value / maxValue) * 88)}px` }" />
          <div class="bar-label">{{ item.label }}</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">
        <h2>透视统计（pivot.matrix）</h2>
        <button class="btn btn-sm" @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }}</button>
      </div>
      <div v-if="expanded" class="pivot-wrap">
        <table class="pivot">
          <thead>
            <tr>
              <th>{{ dimLabel }}</th>
              <th v-for="col in pivot.cols" :key="col">{{ col }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rowIndex) in pivot.rows" :key="row">
              <td>{{ row }}</td>
              <td
                v-for="(col, colIndex) in pivot.cols"
                :key="col"
                @click="drill(rowIndex, colIndex)"
              >{{ cellValue(row, col) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="notice" style="margin-top: 10px">点击透视表数字下钻到问题列表；正式版复用 /api/issues 筛选参数。</div>
    </div>
  </div>
</template>
