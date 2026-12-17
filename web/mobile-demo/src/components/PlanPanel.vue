<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { api } from '../api/index.js'
import { STATUS_CODES } from '../mock/data.js'

const props = defineProps({
  project: { type: String, default: '' },
  projects: { type: Array, default: () => [] },
})
const emit = defineEmits(['update:project', 'notify'])

const plans = ref([])
const matrix = ref({ cols: [], persons: [], matrix: {} })
const showMatrix = ref(false)
const selectedPlan = ref(null)
const editing = ref(false)
const drill = ref(null)
const expanded = ref({})

const roots = computed(() => plans.value.filter((row) => !row.parent_id))
const childrenOf = (id) => plans.value.filter((row) => row.parent_id === id)

async function load() {
  plans.value = await api.listPlans(props.project)
  matrix.value = await api.loadMatrix({ project: props.project, granularity: 'week', dimension: 'owner' })
}

onMounted(load)
watch(() => props.project, load)

function statusTag(status) {
  if (status === '已解决' || status === '关闭') return 'tag-green'
  if (status === '进行中') return 'tag-blue'
  if (status === '暂停') return 'tag-orange'
  return 'tag-gray'
}

function cellClass(rate) {
  if (rate === 0) return 'cell-none'
  if (rate < 80) return 'cell-low'
  if (rate <= 100) return 'cell-mid'
  if (rate <= 150) return 'cell-high'
  return 'cell-over'
}

function cellRate(person, col) {
  return matrix.value.matrix?.[person]?.[col]?.rate ?? 0
}

function cellHours(person, col) {
  return matrix.value.matrix?.[person]?.[col]?.hours ?? 0
}

function openPlan(row) {
  selectedPlan.value = { ...row }
  editing.value = false
}

async function savePlan() {
  const saved = await api.savePlan(selectedPlan.value)
  const index = plans.value.findIndex((row) => row.id === saved.id)
  if (index >= 0) plans.value[index] = { ...plans.value[index], ...saved }
  editing.value = false
  emit('notify', '计划已保存（Mock · planBody 字段）')
}

function openDrill(person, col) {
  drill.value = {
    person,
    col,
    rate: cellRate(person, col),
    hours: cellHours(person, col),
  }
}
</script>

<template>
  <div class="page">
    <div class="panel">
      <div class="panel-title">
        <h2>项目计划</h2>
        <span class="hint">{{ plans.length }} 条</span>
      </div>
      <div class="row">
        <select
          class="grow"
          :value="project"
          @change="emit('update:project', $event.target.value)"
          style="border:1px solid var(--border);border-radius:10px;padding:9px;background:#fff"
        >
          <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name }}</option>
        </select>
        <button class="btn btn-soft" @click="showMatrix = !showMatrix">
          {{ showMatrix ? '看计划' : '负载矩阵' }}
        </button>
      </div>
    </div>

    <div v-if="!showMatrix" class="panel">
      <div v-if="!roots.length" class="empty">当前项目暂无计划（Mock）</div>
      <div v-for="row in roots" :key="row.id" style="margin-bottom: 12px">
        <div class="list-card plan-item" @click="openPlan(row)">
          <div class="row-between">
            <div class="list-title grow">{{ row.title }}</div>
            <span class="tag" :class="statusTag(row.status)">{{ row.status }}</span>
          </div>
          <div class="list-meta">
            <span>负责人：{{ row.owner }}</span>
            <span>{{ row.start_date }} ~ {{ row.end_date }}</span>
            <span>{{ row.hours }}h</span>
            <span>完成率 {{ row.completion_rate }}%</span>
          </div>
          <button class="btn btn-sm btn-soft" style="margin-top: 8px" @click.stop="expanded[row.id] = !expanded[row.id]">
            {{ expanded[row.id] ? '收起子项' : `展开子项 (${childrenOf(row.id).length})` }}
          </button>
        </div>
        <div v-if="expanded[row.id]" style="margin-top: 8px">
          <div
            v-for="child in childrenOf(row.id)"
            :key="child.id"
            class="list-card plan-item child"
            @click="openPlan(child)"
          >
            <div class="row-between">
              <div class="list-title grow">└ {{ child.title }}</div>
              <span class="tag" :class="statusTag(child.status)">{{ child.status }}</span>
            </div>
            <div class="list-meta">
              <span>{{ child.owner }}</span>
              <span>{{ child.start_date }} ~ {{ child.end_date }}</span>
              <span>{{ child.hours }}h</span>
              <span>完成率 {{ child.completion_rate }}%</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="panel">
      <div class="panel-title">
        <h2>负载矩阵</h2>
        <span class="hint">{{ matrix.granularity }} · {{ matrix.dimension }}</span>
      </div>
      <div class="matrix-wrap">
        <table class="matrix">
          <thead>
            <tr>
              <th>人员</th>
              <th v-for="col in matrix.cols" :key="col">{{ col }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="person in matrix.persons" :key="person">
              <td>{{ person }}</td>
              <td
                v-for="col in matrix.cols"
                :key="`${person}-${col}`"
                :class="cellClass(cellRate(person, col))"
                @click="openDrill(person, col)"
              >
                {{ cellRate(person, col) }}%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="chips" style="margin-top: 10px">
        <span class="tag tag-blue">&lt;80%</span>
        <span class="tag tag-green">80-100%</span>
        <span class="tag tag-warning">100-150%</span>
        <span class="tag tag-red">&gt;150%</span>
      </div>
      <div v-if="drill" class="notice" style="margin-top: 12px">
        {{ drill.person }} · {{ drill.col }} 负载 {{ drill.rate }}%（{{ drill.hours }}h）—— 点击下钻查看该人员该周期计划（正式版复用本接口参数）
      </div>
    </div>

    <div v-if="selectedPlan" class="overlay" @click.self="selectedPlan = null">
      <div class="sheet">
        <div class="sheet-head">
          <h3>计划详情</h3>
          <button class="btn icon-btn" @click="selectedPlan = null">×</button>
        </div>
        <div class="panel">
          <template v-if="!editing">
            <div class="list-title">{{ selectedPlan.title }}</div>
            <div class="list-meta">
              <span>负责人：{{ selectedPlan.owner }}</span>
              <span>{{ selectedPlan.start_date }} ~ {{ selectedPlan.end_date }}</span>
              <span>工时 {{ selectedPlan.hours }}h</span>
              <span>完成率 {{ selectedPlan.completion_rate }}%</span>
              <span :class="statusTag(selectedPlan.status)" class="tag">{{ selectedPlan.status }}</span>
            </div>
            <div class="notice" style="margin-top: 10px">
              字段：id / project / parent_id / owner_code / completion_rate / status（对齐 project_plans）
            </div>
            <button class="btn btn-primary btn-block" style="margin-top: 14px" @click="editing = true">编辑计划</button>
          </template>
          <template v-else>
            <label class="field">
              <span>标题 title</span>
              <input v-model="selectedPlan.title" />
            </label>
            <label class="field">
              <span>负责人 owner</span>
              <input v-model="selectedPlan.owner" />
            </label>
            <div class="row">
              <label class="field grow">
                <span>开始 start_date</span>
                <input v-model="selectedPlan.start_date" />
              </label>
              <label class="field grow">
                <span>结束 end_date</span>
                <input v-model="selectedPlan.end_date" />
              </label>
            </div>
            <label class="field">
              <span>完成率 completion_rate（%）</span>
              <input v-model.number="selectedPlan.completion_rate" type="number" min="0" max="100" />
            </label>
            <label class="field">
              <span>状态 status</span>
              <select v-model="selectedPlan.status">
                <option v-for="item in STATUS_CODES" :key="item">{{ item }}</option>
              </select>
            </label>
            <button class="btn btn-primary btn-block" @click="savePlan">保存</button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
