<script setup lang="ts">
import { inject, onMounted, reactive, ref, watch } from 'vue'
import { api, extendedApi, USE_MOCK, tokens } from '../../core/api'
import { mobileNavigationKey, type MobileNavigationTarget } from '../../core/navigation'
import { hasPermission, PERMISSIONS } from '../../core/auth'
import type { Plan, Project, LoadMatrix, PlanVersion, DictRecord } from '../../core/dto'

// M3 项目计划 + 负载矩阵：WBS 树（parent_id）、计划编辑、版本、负载矩阵与下钻。
const plans = ref<Plan[]>([])
const projects = ref<Project[]>([])
const tree = ref<Array<{ plan: Plan; depth: number }>>([])
const matrix = ref<LoadMatrix>({ project: null, persons: [], cols: [], matrix: {} })
const versions = ref<PlanVersion[]>([])
const message = ref('')
const editing = reactive<Partial<Plan>>({})
const planLogs = ref<DictRecord[]>([])
const versionCompare = ref<unknown>(null)
const selectedVersion = ref<string>('')
const params = reactive({
  from: '2026-11-01',
  to: '2027-02-28',
  granularity: 'month',
  dimension: 'owner',
})
const canSave = () => hasPermission(tokens as unknown as { perms?: string[] }, PERMISSIONS.PLAN_SAVE)

function note(text: string) { message.value = text }

let projectsPromise: Promise<void> | null = null
function ensureProjects(): Promise<void> {
  if (!projectsPromise) {
    projectsPromise = api.listProjects()
      .then((list) => { projects.value = Array.isArray(list) ? list : [] })
      .catch(() => { projects.value = [] })
  }
  return projectsPromise
}
function activeProject(): string {
  return tokens.loginProject || projects.value[0]?.code || ''
}
function requireProject(): string | null {
  const project = activeProject()
  if (!project) note('请先选择项目')
  return project || null
}

function buildTree(items: Plan[]): Array<{ plan: Plan; depth: number }> {
  const byParent = new Map<string | null, Plan[]>()
  for (const p of items) {
    const key = p.parent_id || null
    const arr = byParent.get(key) || []
    arr.push(p)
    byParent.set(key, arr)
  }
  const out: Array<{ plan: Plan; depth: number }> = []
  const walk = (parent: string | null, depth: number) => {
    for (const p of byParent.get(parent) || []) {
      out.push({ plan: p, depth })
      walk(p.id, depth + 1)
    }
  }
  walk(null, 0)
  // 孤立节点（父不存在）也要显示，避免丢数据。
  const seen = new Set(out.map((n) => n.plan.id))
  for (const p of items) if (!seen.has(p.id)) out.push({ plan: p, depth: 0 })
  return out
}

async function loadPlans() {
  try {
    plans.value = await api.listPlans()
    tree.value = buildTree(plans.value)
    note(`计划 ${plans.value.length} 条，WBS 节点 ${tree.value.length}`)
  } catch (e) {
    note(`计划加载失败：${(e as Error).message}`)
  }
}

let plansPromise: Promise<void> | null = null
function ensurePlans(): Promise<void> {
  if (!plansPromise) plansPromise = loadPlans()
  return plansPromise
}

async function loadMatrix() {
  await ensureProjects()
  const project = activeProject()
  try {
    matrix.value = await api.loadMatrix({ ...params, project })
    note(`负载矩阵：${matrix.value.persons.length} 人 × ${matrix.value.cols.length} 列`)
  } catch (e) {
    note(`负载矩阵失败：${(e as Error).message}`)
  }
}

async function loadVersions() {
  await ensureProjects()
  const project = requireProject()
  if (!project) return
  try {
    versions.value = await api.planVersions(project)
    note(`版本 ${versions.value.length} 个`)
  } catch (e) {
    note(`版本加载失败：${(e as Error).message}`)
  }
}

async function savePlan() {
  if (!editing.id) { note('请先从列表点选一条计划'); return }
  try {
    await api.savePlan(editing as Plan)
    note(`计划 ${editing.id} 保存成功`)
    plansPromise = null
    await ensurePlans()
  } catch (e) {
    note(`保存失败：${(e as Error).message}`)
  }
}

// 接收 App 广播的定位目标：待办/首页点“查看”后自动选中对应计划。
async function focusPlan(id: string | number): Promise<void> {
  await ensurePlans()
  const key = String(id)
  const found = plans.value.find((p) => String(p.id) === key || String(p.seq_no) === key)
  if (!found) {
    note(`未找到计划 ${key}`)
    return
  }
  Object.assign(editing, found)
  note(`已定位计划 ${found.id} ${found.title || ''}`.trim())
}

const navigation = inject(mobileNavigationKey) ?? ref<MobileNavigationTarget | null>(null)
watch(navigation, (target) => {
  if (!target || target.kind !== 'plan') return
  if (target.id === undefined || target.id === null) {
    note('已切换到项目计划，请从 WBS 树选择计划')
    return
  }
  void focusPlan(target.id)
}, { immediate: true })

async function drillDown(person: string, col: string) {
  try {
    const cell = matrix.value.matrix[person]?.[col]
    const res = await api.listIssues({ project: tokens.loginProject, owner: person, q: col })
    note(`下钻 ${person}/${col}：${res.total} 条问题（负载 ${cell?.hours ?? 0}h / ${cell?.rate ?? 0}%）`)
  } catch (e) {
    note(`下钻失败：${(e as Error).message}`)
  }
}

// 计划增强：日志 / 版本对比 / 版本变更。
async function loadPlanLogs() {
  if (!editing.id) { note('请先点选一条计划'); return }
  try {
    planLogs.value = await extendedApi.planLogs(editing.id)
    note(`计划 ${editing.id} 日志 ${planLogs.value.length} 条`)
  } catch (e) { note(`日志失败：${(e as Error).message}`) }
}
async function compareVersions() {
  await ensureProjects()
  const project = requireProject()
  if (!project) return
  if (!selectedVersion.value) { note('请先选择版本'); return }
  try {
    versionCompare.value = await extendedApi.comparePlanVersions({ project, ids: selectedVersion.value })
    note('版本对比已加载')
  } catch (e) { note(`版本对比失败：${(e as Error).message}`) }
}
async function versionAction(action: 'change' | 'save' | 'refresh' | 'cancel' | 'delete') {
  if (!selectedVersion.value) { note('请先选择版本'); return }
  await ensureProjects()
  try {
    const id = selectedVersion.value
    const project = requireProject()
    if (!project) return
    if (action === 'change') await extendedApi.changePlanVersion({ project, version_id: id })
    else if (action === 'save') await extendedApi.savePlanVersion(id)
    else if (action === 'refresh') await extendedApi.refreshPlanVersion(id)
    else if (action === 'cancel') await extendedApi.cancelPlanVersion(id)
    else await extendedApi.deletePlanVersions({ project, ids: id })
    note(`版本${action}成功`)
    await loadVersions()
  } catch (e) { note(`版本${action}失败：${(e as Error).message}`) }
}
onMounted(() => { void ensurePlans(); void loadMatrix() })
void canSave
void USE_MOCK
</script>

<template>
  <div>
    <div class="panel-title">项目计划 / 负载矩阵</div>
    <p class="panel-note">
      <span class="chip">GET /api/project-plans</span>
      <span class="chip">POST /api/project-plans</span>
      <span class="chip">GET /api/project-plans/versions</span>
      <span class="chip">GET /api/stats/load-matrix</span>
    </p>

    <div class="m3-section">
      <div class="panel-title">WBS 树（{{ tree.length }}）</div>
      <ul class="m3-tree">
        <li v-for="node in tree" :key="node.plan.id" :style="{ paddingLeft: node.depth * 14 + 'px' }">
          <button class="m3-item" @click="Object.assign(editing, node.plan)">
            {{ node.plan.seq_no || '·' }} {{ node.plan.title }}
            <small>{{ node.plan.owner }} · {{ node.plan.completion_rate }}% · {{ node.plan.start_date }}~{{ node.plan.end_date }}</small>
          </button>
        </li>
        <li v-if="!tree.length" class="m2-empty">暂无计划（USE_MOCK={{ USE_MOCK }}）</li>
      </ul>
      <div v-if="editing.id" class="m2-detail">
        <label>标题 <input v-model="editing.title" /></label>
        <label>负责人编码 <input v-model="editing.owner_code" /></label>
        <label>完成率 <input v-model.number="editing.completion_rate" type="number" min="0" max="100" /></label>
        <label>会议看板 <input v-model="editing.meeting_board" type="checkbox" /></label>
        <button @click="savePlan">保存计划</button>
        <button @click="loadPlanLogs">查看日志</button>
      </div>
      <div v-if="planLogs.length" class="m2-logs">
        <div class="panel-title">计划日志（{{ planLogs.length }}）</div>
        <ul><li v-for="(log, i) in planLogs" :key="i">{{ JSON.stringify(log) }}</li></ul>
      </div>
    </div>

    <div class="m3-section">
      <div class="panel-title">版本管理</div>
      <div class="m2-filters">
        <select v-model="selectedVersion">
          <option value="">选择版本</option>
          <option v-for="v in versions" :key="String(v.id)" :value="String(v.id)">#{{ v.id }} {{ v.name || '' }}</option>
        </select>
        <button @click="loadVersions">刷新版本</button>
        <button @click="compareVersions">对比</button>
        <button @click="versionAction('change')">切换</button>
        <button @click="versionAction('save')">另存</button>
        <button @click="versionAction('refresh')">刷新快照</button>
        <button @click="versionAction('cancel')">取消变更</button>
        <button @click="versionAction('delete')">删除</button>
      </div>
      <pre v-if="versionCompare" class="m3-json">{{ JSON.stringify(versionCompare, null, 2) }}</pre>
    </div>

    <div class="m3-section">
      <div class="panel-title">负载矩阵</div>
      <div class="m2-filters">
        <input v-model="params.from" placeholder="from YYYY-MM-DD" />
        <input v-model="params.to" placeholder="to YYYY-MM-DD" />
        <select v-model="params.granularity">
          <option value="day">日</option><option value="week">周</option>
          <option value="month">月</option><option value="quarter">季</option>
        </select>
        <select v-model="params.dimension">
          <option value="owner">按负责人</option><option value="owner_assistant">按负责人+配合人</option>
        </select>
        <button @click="loadMatrix">加载</button>
        <button @click="loadVersions">版本</button>
      </div>
      <div class="m3-matrix-wrap">
        <table class="m3-matrix">
          <thead><tr><th>人员</th><th v-for="c in matrix.cols" :key="c">{{ c }}</th></tr></thead>
          <tbody>
            <tr v-for="p in matrix.persons" :key="p">
              <th>{{ p }}</th>
              <td v-for="c in matrix.cols" :key="c" @click="drillDown(p, c)">
                <template v-if="matrix.matrix[p]?.[c]">{{ matrix.matrix[p][c].hours }}h / {{ matrix.matrix[p][c].rate }}%</template>
                <template v-else>-</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="versions.length" class="panel-note">历史版本 {{ versions.length }} 个（切换写操作受 PLAN_VERSION_CHANGE 权限控制）</p>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>
