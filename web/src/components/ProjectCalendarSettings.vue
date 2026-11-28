<script setup>
// 基础档案 - 项目计划日历：全局仅管理员维护；项目日历由该项目可见用户维护。
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import http from '@/api/http'
import { useAuthStore } from '@/store/auth'
import {
  listProjectPlanCalendars, saveProjectPlanCalendar, deleteProjectPlanCalendar,
  deleteProjectPlanCalendarYear, fetchProjectPlanCalendarGov,
} from '@/api/archives'
import { calendarData } from '@/utils/statutoryHolidays'
import { GLOBAL_CALENDAR_PROJECT } from '@/utils/workCalendar'

const props = defineProps({
  projects: { type: Array, default: () => [] },
  canManageGlobal: { type: Boolean, default: false },
})
const auth = useAuthStore()

const rows = ref([])
const loading = ref(false)
const saving = ref(false)
const scope = ref(auth.defaultProject || GLOBAL_CALENDAR_PROJECT)
const calendarYear = ref(new Date().getFullYear())
const calendarForm = reactive({ holidays: [], workdays: [], hours_per_day: 8 })
const dirty = ref(false)
const govNames = ref({})
const localProjects = ref([])
const weekNames = ['一', '二', '三', '四', '五', '六', '日']
const calendarMonths = Array.from({ length: 12 }, (_, i) => i + 1)
const pad2 = (n) => String(n).padStart(2, '0')
const dateKey = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`

const availableProjects = computed(() => (props.projects.length ? props.projects : localProjects.value)
  .filter((p) => p.enabled !== false))
const scopeOptions = computed(() => [
  { key: GLOBAL_CALENDAR_PROJECT, label: '全局日历（默认）' },
  ...availableProjects.value.map((p) => ({ key: p.code, label: `${p.code} ${p.name || ''}`.trim() })),
])
// 选择具体项目后只展示该项目下新建的日历，不再混入全局日历。
const scopedRows = computed(() => rows.value.filter((c) => c.project === scope.value))
const years = computed(() => [...new Set(scopedRows.value.map((c) => Number(c.year)))].sort((a, b) => a - b))
const activeCalendar = computed(() => scopedRows.value.find((c) => Number(c.year) === Number(calendarYear.value)))
const canEdit = computed(() => props.canManageGlobal
  || (scope.value !== GLOBAL_CALENDAR_PROJECT && availableProjects.value.some((p) => p.code === scope.value)))
const hasOverride = computed(() => scope.value !== GLOBAL_CALENDAR_PROJECT
  && scopedRows.value.some((c) => Number(c.year) === Number(calendarYear.value)))
const festivalNames = computed(() => ({ ...calendarData(calendarYear.value).names, ...govNames.value }))

function syncForm() {
  const c = activeCalendar.value
  calendarForm.holidays = [...(c?.holidays || [])]
  calendarForm.workdays = [...(c?.workdays || [])]
  calendarForm.hours_per_day = Number(c?.hours_per_day ?? 8)
  govNames.value = {}
  dirty.value = false
}

async function load() {
  loading.value = true
  try {
    rows.value = await listProjectPlanCalendars()
    if (years.value.length && !years.value.includes(Number(calendarYear.value))) {
      calendarYear.value = years.value.at(-1)
    }
    syncForm()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
async function loadProjects() {
  try {
    const cfg = await http.get('/config/fields', { params: { scope: 1 } })
    localProjects.value = (cfg.projects || []).map((p) => ({ code: p.code, name: p.name || p.code }))
  } catch { /* 项目选项加载失败不影响日历查看 */ }
}
onMounted(async () => {
  await Promise.allSettled([load(), loadProjects()])
})
watch(scope, () => {
  if (years.value.length && !years.value.includes(Number(calendarYear.value))) {
    calendarYear.value = years.value.at(-1)
  }
  syncForm()
})
watch(calendarYear, syncForm)

function selectYear(year) {
  calendarYear.value = Number(year)
}
function monthCells(m) {
  const y = Number(calendarYear.value)
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const cells = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= total; d += 1) cells.push({ day: d, key: dateKey(y, m, d) })
  while (cells.length % 7) cells.push(null)
  return cells
}
function dateKind(key) {
  if (!key) return ''
  if (calendarForm.holidays.includes(key)) return 'holiday'
  if (calendarForm.workdays.includes(key)) return 'workday'
  return ''
}
function toggleDate(cell) {
  if (!canEdit.value || !cell) return
  const key = cell.key
  const hi = calendarForm.holidays.indexOf(key)
  const wi = calendarForm.workdays.indexOf(key)
  if (hi >= 0) {
    calendarForm.holidays.splice(hi, 1)
    calendarForm.workdays.push(key)
  } else if (wi >= 0) {
    calendarForm.workdays.splice(wi, 1)
  } else {
    calendarForm.holidays.push(key)
  }
  calendarForm.holidays.sort()
  calendarForm.workdays.sort()
  dirty.value = true
}

async function loadOnlineCalendar(year) {
  try {
    const data = await fetchProjectPlanCalendarGov(year)
    govNames.value = data.names || {}
    return { ...data, online: true }
  } catch (e) {
    govNames.value = {}
    ElMessage.warning(`政府网数据获取失败，已使用内置数据：${e.message}`)
    return { ...calendarData(year), online: false }
  }
}
async function syncHolidays() {
  if (!canEdit.value) return
  const data = await loadOnlineCalendar(calendarYear.value)
  if (!data.holidays.length) return ElMessage.warning('该年份暂无假期数据，请在月份中手动标注')
  calendarForm.holidays = [...data.holidays]
  calendarForm.workdays = calendarForm.workdays.filter((d) => !data.holidays.includes(d))
  dirty.value = true
  ElMessage.success(`已从${data.online ? '中国政府网' : '内置数据'}同步全年 ${data.holidays.length} 天假期，请保存生效`)
}
async function syncWorkdays() {
  if (!canEdit.value) return
  const data = await loadOnlineCalendar(calendarYear.value)
  if (!data.workdays.length) {
    return ElMessage.warning(data.online ? '政府网该年通知未列出调休上班日' : '该年份暂无内置调休安排，请在月份中手动标注')
  }
  calendarForm.workdays = [...data.workdays]
  calendarForm.holidays = calendarForm.holidays.filter((d) => !data.workdays.includes(d))
  dirty.value = true
  ElMessage.success(`已从${data.online ? '中国政府网' : '内置数据'}同步全年 ${data.workdays.length} 天调休，请保存生效`)
}
async function addYear() {
  if (!canEdit.value) return
  try {
    const suggestion = years.value.length ? Math.max(...years.value) + 1 : new Date().getFullYear()
    const { value } = await ElMessageBox.prompt('请输入要新增的年份', '新增年份', {
      inputValue: String(suggestion), inputPattern: /^20\d{2}$/,
      inputErrorMessage: '请输入 2000-2099 之间的年份',
    })
    const year = Number(value)
    if (scopedRows.value.some((c) => Number(c.year) === year)) throw new Error(`${year} 年${scope.value === GLOBAL_CALENDAR_PROJECT ? '' : '在该项目下'}已存在`)
    const data = await loadOnlineCalendar(year)
    await persist(year, {
      holidays: data.holidays, workdays: data.workdays, hours_per_day: 8,
    })
    calendarYear.value = year
    syncForm()
    ElMessage.success(`已新增 ${year} 年，同步全年 ${data.holidays.length} 天假期、${data.workdays.length} 天调休（${data.online ? '中国政府网' : '内置数据'}）`)
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  }
}
async function persist(year, data) {
  const saved = await saveProjectPlanCalendar(year, { project: scope.value, ...data })
  const idx = rows.value.findIndex((c) => c.project === saved.project && Number(c.year) === Number(saved.year))
  if (idx >= 0) rows.value.splice(idx, 1, saved)
  else rows.value.push(saved)
  rows.value.sort((a, b) => a.project.localeCompare(b.project) || a.year - b.year)
  dirty.value = false
}
async function save() {
  if (!canEdit.value || !dirty.value) return
  saving.value = true
  try {
    await persist(calendarYear.value, { ...calendarForm })
    ElMessage.success(scope.value === GLOBAL_CALENDAR_PROJECT ? '全局日历已保存' : '项目日历已保存')
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}
async function restoreGlobal() {
  if (!canEdit.value || scope.value === GLOBAL_CALENDAR_PROJECT || !hasOverride.value) return
  try {
    await ElMessageBox.confirm(
      `确认删除 ${calendarYear.value} 年的项目专属日历？删除后该项目将沿用全局日历。`,
      '恢复全局日历', { type: 'warning' },
    )
    await deleteProjectPlanCalendar(scope.value, calendarYear.value)
    rows.value = rows.value.filter((c) => !(c.project === scope.value && Number(c.year) === Number(calendarYear.value)))
    syncForm()
    ElMessage.success('已恢复继承全局日历')
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  }
}
async function deleteYear() {
  if (!props.canManageGlobal || scope.value !== GLOBAL_CALENDAR_PROJECT) return
  const year = Number(calendarYear.value)
  try {
    await ElMessageBox.confirm(
      `确认删除 ${year} 年的全局日历？删除后该年份将恢复为默认 8 小时工作制。`,
      '删除年份', { type: 'warning' },
    )
    await deleteProjectPlanCalendarYear(year)
    rows.value = rows.value.filter((c) => !(c.project === GLOBAL_CALENDAR_PROJECT && Number(c.year) === year))
    if (Number(calendarYear.value) === year) {
      calendarYear.value = rows.value.length ? Math.max(...rows.value.map((c) => Number(c.year))) : new Date().getFullYear()
    }
    syncForm()
    ElMessage.success(`${year} 年全局日历已删除`)
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  }
}
</script>

<template>
  <div class="calendar-settings" v-loading="loading">
    <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
      :title="scope === GLOBAL_CALENDAR_PROJECT
        ? '全局日历仅系统管理员可新增、修改和删除；其他角色只读。'
        : (canEdit
          ? '仅显示本项目下已创建的日历；有权限用户可新增、修改和删除，未配置年份自动沿用全局日历参与计算。'
          : '仅显示本项目下已创建的日历；当前为只读查看，如需维护请联系有权限人员。')" />
    <div class="toolbar">
      <el-select v-model="scope" placeholder="日历范围" style="width:220px">
        <el-option v-for="o in scopeOptions" :key="o.key" :value="o.key" :label="o.label" />
      </el-select>
      <el-tag v-if="scope === GLOBAL_CALENDAR_PROJECT" size="small" type="warning" effect="plain">全局默认</el-tag>
      <el-tag v-else-if="hasOverride" size="small" type="success" effect="plain">当前项目已单独配置</el-tag>
      <el-tag v-else size="small" type="info" effect="plain">当前项目暂无日历</el-tag>
      <template v-if="canEdit">
        <el-button size="small" @click="addYear">新增年份</el-button>
        <el-button v-if="scope === GLOBAL_CALENDAR_PROJECT && years.length" size="small" type="danger" plain
          @click="deleteYear">删除年份</el-button>
        <el-button v-if="scope !== GLOBAL_CALENDAR_PROJECT && hasOverride" size="small"
          @click="restoreGlobal">恢复全局日历</el-button>
        <el-button type="primary" size="small" :loading="saving" :disabled="!dirty || !years.length"
          @click="save">保存</el-button>
      </template>
      <el-tag v-else size="small" type="info" effect="plain">只读</el-tag>
    </div>

    <div class="calendar-layout">
      <aside class="calendar-years">
        <div class="year-list">
          <div v-for="y in years" :key="y" class="year-item"
            :class="{ active: Number(calendarYear) === y }" @click="selectYear(y)">
            {{ y }} 年
            <el-tag v-if="scope !== GLOBAL_CALENDAR_PROJECT
              && scopedRows.some((c) => Number(c.year) === y)" size="small" type="success" effect="plain">专属</el-tag>
          </div>
          <div v-if="!years.length" class="year-empty">暂无年份，点击上方新增</div>
        </div>
      </aside>
      <section v-if="years.length" class="calendar-main">
        <div class="calendar-toolbar">
          <template v-if="canEdit">
            <el-button size="small" type="primary" plain @click="syncHolidays">同步假期</el-button>
            <el-button size="small" type="success" plain @click="syncWorkdays">同步调休</el-button>
          </template>
          <span class="hint">每日工时</span>
          <el-input-number v-model="calendarForm.hours_per_day" :min="0.5" :max="24" :step="0.5"
            size="small" style="width:110px" :disabled="!canEdit" @change="dirty = true" />
          <span class="hint">{{ canEdit
            ? '数据源：中国政府网公开通知（失败时回退内置数据）；点击日期可在“休 / 班”间切换，保存后生效'
            : '只读模式：日期与工时仅供查看，不能修改' }}</span>
        </div>
        <div class="months-grid">
          <div v-for="m in calendarMonths" :key="m" class="month-card">
            <div class="month-title">{{ calendarYear }} 年 {{ m }} 月</div>
            <div class="calendar-grid">
              <div v-for="w in weekNames" :key="w" class="week-head">{{ w }}</div>
              <div v-for="(cell, i) in monthCells(m)" :key="i" class="day-cell"
                :class="[{ readonly: !canEdit }, dateKind(cell && cell.key)]" @click="toggleDate(cell)">

                <template v-if="cell">
                  <span class="day-num">{{ cell.day }}</span>
                  <span v-if="festivalNames[cell.key]" class="festival">{{ festivalNames[cell.key] }}</span>
                  <span v-if="dateKind(cell.key)" class="day-badge" :class="dateKind(cell.key)">
                    {{ dateKind(cell.key) === 'holiday' ? '休' : '班' }}
                  </span>
                </template>
              </div>
            </div>
          </div>
        </div>
        <div class="calendar-legend">
          <span><i class="dot holiday" />假期</span>
          <span><i class="dot workday" />调休上班</span>
          <span class="hint">全局日历对所有项目生效；项目专属日历仅覆盖所选项目</span>
        </div>
      </section>
      <section v-else class="calendar-main calendar-empty">{{ canEdit ? '请先新增一个年份' : '暂无年份' }}</section>
    </div>
  </div>
</template>

<style scoped>
.calendar-settings { padding: 4px 0; }
.toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.calendar-layout { display: flex; gap: 16px; min-height: 60vh; }
.calendar-years { width: 150px; flex-shrink: 0; border-right: 1px solid var(--el-border-color-lighter); padding-right: 12px; }
.year-list { display: flex; flex-direction: column; gap: 4px; }
.year-item { padding: 8px 10px; border-radius: 6px; cursor: pointer; font-size: 14px;
  display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.year-item:hover { background: var(--el-fill-color-light); }
.year-item.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 600; }
.year-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 10px 4px; }
.calendar-main { flex: 1; min-width: 0; overflow-y: auto; padding-right: 4px; }
.calendar-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.months-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.month-card { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px; }
.month-title { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.calendar-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; }
.week-head { text-align: center; font-size: 11px; color: var(--el-text-color-secondary); padding: 2px 0; }
.day-cell { position: relative; height: 34px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer;
  font-size: 12px; background: var(--el-bg-color); overflow: hidden; }
.day-cell:hover { border-color: var(--el-color-primary); }
.day-cell.readonly, .day-cell.readonly:hover { cursor: default; border-color: var(--el-border-color-lighter); }
.day-cell.holiday { background: #fef0f0; border-color: #fbc4c4; color: #f56c6c; }
.day-cell.workday { background: #f0f9eb; border-color: #c2e7b0; color: #67c23a; }
.festival { font-size: 9px; line-height: 1; color: #f56c6c; }
.day-badge { position: absolute; top: 0; right: 0; font-size: 9px; line-height: 1.2; padding: 0 2px;
  border-radius: 0 4px 0 4px; color: #fff; }
.day-badge.holiday { background: #f56c6c; }
.day-badge.workday { background: #409eff; }
.calendar-legend { display: flex; align-items: center; gap: 14px; margin-top: 12px; font-size: 12px; }
.calendar-legend .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
.calendar-legend .dot.holiday { background: #f56c6c; }
.calendar-legend .dot.workday { background: #409eff; }
.calendar-empty { display: flex; align-items: center; justify-content: center; color: var(--el-text-color-secondary); }
.hint { font-size: 12px; color: var(--el-text-color-secondary); }
@media (max-width: 1200px) {
  .months-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
