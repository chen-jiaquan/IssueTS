<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api, USE_MOCK, tokens } from '../../core/api'
import { STAT_DIMS, STAT_TIME_FIELDS, STAT_GRANULARITIES } from '../../core/constants'
import { hasPermission, PERMISSIONS } from '../../core/auth'
import type { HomeSummary, PivotResult, HomeAlert } from '../../core/dto'

// M4 报表统计：KPI、预警、透视/趋势（colTotals）、下钻、导出。
const summary = ref<HomeSummary>({ issueTotal: 0, byStatus: {}, byPriority: {}, overdueCount: 0 })
const alerts = ref<HomeAlert[]>([])
const pivot = ref<PivotResult>({ rows: [], cols: [], matrix: {}, rowTotals: {}, colTotals: {}, grandTotal: 0 })
const message = ref('')
const params = reactive({ dim: 'owner', timeField: 'planEnd', granularity: 'month', personField: 'owner' })
const canExport = () => hasPermission(tokens as unknown as { perms?: string[] }, PERMISSIONS.DATA_EXPORT)

function note(text: string) { message.value = text }

async function loadSummary() {
  try {
    summary.value = await api.summary()
    alerts.value = await api.homeAlerts()
    note(`KPI 问题总数 ${summary.value.issueTotal}，逾期 ${summary.value.overdueCount}；预警 ${alerts.value.length} 条`)
  } catch (e) {
    note(`KPI 加载失败：${(e as Error).message}`)
  }
}

async function loadPivot() {
  try {
    pivot.value = await api.pivot(params)
    note(`透视 ${pivot.value.rows.length} 行 × ${pivot.value.cols.length} 列，合计 ${pivot.value.grandTotal}`)
  } catch (e) {
    note(`透视失败：${(e as Error).message}`)
  }
}

async function drillDown(row: string, col: string) {
  try {
    const query: Record<string, unknown> = { project: tokens.loginProject }
    if (params.dim === 'owner') query.owner = row
    else if (params.dim === 'status') query.status = row
    else if (params.dim === 'priority') query.priority = row
    const res = await api.listIssues(query)
    note(`下钻 ${row}/${col}：匹配 ${res.total} 条问题（透视值 ${pivot.value.matrix[row]?.[col] ?? 0}）`)
  } catch (e) {
    note(`下钻失败：${(e as Error).message}`)
  }
}

function alertJump(alert: HomeAlert) {
  note(alert.module === 'issue'
    ? `跳转问题 #${alert.issueSeq ?? '-'}（${alert.project}）`
    : `跳转计划 ${alert.planId ?? '-'}（${alert.project}）`)
}

async function exportStats() {
  try {
    await api.exportStats({ project: tokens.loginProject, ...params })
    note('导出请求已提交（受 DATA_EXPORT 权限控制；移动端内存受限时可跳转 Web 下载）')
  } catch (e) {
    note(`导出失败：${(e as Error).message}`)
  }
}

onMounted(() => { void loadSummary(); void loadPivot() })
void canExport
void USE_MOCK
</script>

<template>
  <div>
    <div class="panel-title">报表统计</div>
    <p class="panel-note">
      <span class="chip">GET /api/home/summary</span>
      <span class="chip">GET /api/home/alerts</span>
      <span class="chip">GET /api/stats/pivot</span>
      <span class="chip">POST /api/stats/export</span>
    </p>

    <div class="m4-kpis">
      <div class="m4-kpi"><b>{{ summary.issueTotal }}</b><small>问题总数</small></div>
      <div class="m4-kpi"><b>{{ summary.overdueCount }}</b><small>逾期</small></div>
      <div class="m4-kpi"><b>{{ alerts.length }}</b><small>预警</small></div>
    </div>
    <p class="panel-note">
      状态：
      <span v-for="(n, s) in summary.byStatus" :key="s" class="chip">{{ s }} {{ n }}</span>
    </p>
    <p class="panel-note">
      优先级：
      <span v-for="(n, p) in summary.byPriority" :key="p" class="chip">{{ p }} {{ n }}</span>
    </p>

    <div v-if="alerts.length" class="m3-section">
      <div class="panel-title">预警事项</div>
      <ul class="m2-list">
        <li v-for="(a, i) in alerts" :key="i">
          <button class="m2-item" @click="alertJump(a)">
            <span>[{{ a.level }}] {{ a.text }}</span>
            <small>{{ a.module }} · {{ a.project }}</small>
          </button>
        </li>
      </ul>
    </div>

    <div class="m3-section">
      <div class="panel-title">透视 / 趋势（列合计）</div>
      <div class="m2-filters">
        <select v-model="params.dim">
          <option v-for="d in STAT_DIMS" :key="d.key" :value="d.key">{{ d.label }}</option>
        </select>
        <select v-model="params.timeField">
          <option v-for="f in STAT_TIME_FIELDS" :key="f.key" :value="f.key">{{ f.label }}</option>
        </select>
        <select v-model="params.granularity">
          <option v-for="g in STAT_GRANULARITIES" :key="g.key" :value="g.key">{{ g.label }}</option>
        </select>
        <button @click="loadPivot">刷新</button>
        <button @click="exportStats">导出</button>
      </div>
      <p class="panel-note">趋势（colTotals）：<span v-for="(n, c) in pivot.colTotals" :key="c" class="chip">{{ c }} {{ n }}</span></p>
      <div class="m3-matrix-wrap">
        <table class="m3-matrix">
          <thead><tr><th>行</th><th v-for="c in pivot.cols" :key="c">{{ c }}</th><th>合计</th></tr></thead>
          <tbody>
            <tr v-for="r in pivot.rows" :key="r">
              <th>{{ r }}</th>
              <td v-for="c in pivot.cols" :key="c" @click="drillDown(r, c)">{{ pivot.matrix[r]?.[c] ?? 0 }}</td>
              <td>{{ pivot.rowTotals[r] ?? 0 }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!pivot.rows.length" class="m2-empty">暂无透视数据（USE_MOCK={{ USE_MOCK }}）</p>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>
