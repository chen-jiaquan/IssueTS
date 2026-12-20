<script setup lang="ts">
import { inject, onMounted, reactive, ref, watch } from 'vue'
import { api, extendedApi, USE_MOCK, tokens } from '../../core/api'
import { mobileNavigationKey, type MobileNavigationTarget } from '../../core/navigation'
import { ISSUE_WRITABLE_FIELDS, PRIORITY_CODES, STATUS_CODES } from '../../core/constants'
import { hasPermission, PERMISSIONS } from '../../core/auth'
import { platform } from '../../platform'
import type { Issue, IssueDetail, IssueList, DictRecord, Project } from '../../core/dto'

// M2 问题跟踪闭环：列表筛选 → 详情 → 编辑 → 图片 → 日志 → 订阅。
// 字段沿用 ISSUE_WRITABLE_FIELDS（含 version 乐观锁、image_url、custom_fields）；权限由服务端裁决。
const list = ref<IssueList>({ list: [], total: 0, page: 1, pageSize: 50 })
const detail = ref<IssueDetail | null>(null)
const logs = ref<unknown[]>([])
const loading = ref(false)
const message = ref('')
const filters = reactive({ q: '', status: '', priority: '', project: '' })
const editing = reactive<Partial<Issue>>({})
const selected = ref<number[]>([])
const batchPatch = reactive<Partial<Issue>>({ status: '', priority: '' })
const track = ref<DictRecord[]>([])
const canCreate = () => hasPermission(tokens as unknown as { perms?: string[] }, PERMISSIONS.ISSUE_CREATE)
const canEdit = () => hasPermission(tokens as unknown as { perms?: string[] }, PERMISSIONS.ISSUE_EDIT)
const projects = ref<Project[]>([])
const createOpen = ref(false)
const newIssue = reactive({ project: '', desc: '', priority: 'M', status: '未开始', owner: '', solution: '' })
const editMode = ref(false)

function note(text: string) { message.value = text }

async function loadProjects(): Promise<void> {
  try {
    projects.value = await api.listProjects()
  } catch (e) { note(`项目列表加载失败：${(e as Error).message}`) }
}

function openCreate(): void {
  newIssue.project = filters.project || tokens.loginProject || ''
  newIssue.desc = ''
  newIssue.priority = 'M'
  newIssue.status = '未开始'
  newIssue.owner = ''
  newIssue.solution = ''
  createOpen.value = true
}

async function submitCreate(): Promise<void> {
  if (!newIssue.project) { note('请选择项目'); return }
  if (!newIssue.desc.trim()) { note('请填写需求描述'); return }
  const body: Partial<Issue> = {
    project: newIssue.project,
    desc: newIssue.desc.trim(),
    priority: newIssue.priority,
    status: newIssue.status,
  }
  if (newIssue.owner.trim()) body.owner = newIssue.owner.trim()
  if (newIssue.solution.trim()) body.solution = newIssue.solution.trim()
  try {
    const created = await api.createIssue(body)
    note(`问题 ${created.code || `#${created.seq}`} 已登记`)
    createOpen.value = false
    await loadIssues()
  } catch (e) { note(`登记失败：${(e as Error).message}`) }
}

function toggleSelected(seq: number) {
  const i = selected.value.indexOf(seq)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(seq)
}

// 批量修改 / 批量删除（权限由服务端裁决）。
async function batchUpdate() {
  if (!selected.value.length) { note('请先勾选问题'); return }
  const patch: Partial<Issue> = {}
  if (batchPatch.status) patch.status = batchPatch.status
  if (batchPatch.priority) patch.priority = batchPatch.priority
  if (!Object.keys(patch).length) { note('请填写要批量修改的字段'); return }
  try {
    await api.batchUpdateIssues(selected.value, patch)
    note(`批量修改 ${selected.value.length} 条成功`)
    selected.value = []
    await loadIssues()
  } catch (e) { note(`批量修改失败：${(e as Error).message}`) }
}
async function batchDelete() {
  if (!selected.value.length) { note('请先勾选问题'); return }
  try {
    await api.batchDeleteIssues(selected.value)
    note(`批量删除 ${selected.value.length} 条成功`)
    selected.value = []
    await loadIssues()
  } catch (e) { note(`批量删除失败：${(e as Error).message}`) }
}

async function copyIssue() {
  if (!detail.value) return
  const text = `${detail.value.code || `#${detail.value.seq}`} ${detail.value.desc || ''}`.trim()
  try {
    await navigator.clipboard.writeText(text)
    note('问题编号与描述已复制到剪贴板')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.readOnly = true
    ta.style.cssText = 'position:fixed;left:10px;right:10px;top:10px;z-index:9999;min-height:80px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    ta.addEventListener('blur', () => ta.remove(), { once: true })
    note('已选中内容，请按 Ctrl+C 复制')
  }
}

async function loadTrack() {
  if (!detail.value) return
  try {
    track.value = await extendedApi.issueTrack(detail.value.seq)
    note(`跟踪记录 ${track.value.length} 条`)
  } catch (e) { note(`跟踪记录失败：${(e as Error).message}`) }
}

async function loadIssues() {
  loading.value = true
  try {
    const query: Record<string, unknown> = { page: list.value.page, pageSize: list.value.pageSize }
    if (filters.q) query.q = filters.q
    if (filters.status) query.status = filters.status
    if (filters.priority) query.priority = filters.priority
    if (filters.project) query.project = filters.project
    list.value = await api.listIssues(query)
    note(`列表加载 ${list.value.list.length} 条 / 共 ${list.value.total}`)
  } catch (e) {
    note(`加载失败：${(e as Error).message}`)
  } finally {
    loading.value = false
  }
}

async function openDetail(seq: number) {
  try {
    detail.value = await api.getIssue(seq)
    // 详情内已含 logs 聚合；issueLogs 单独接口作为按需刷新入口。
    logs.value = detail.value.logs || []
    Object.assign(editing, detail.value)
    editMode.value = false
    note(`问题 #${seq} 详情已加载，日志 ${logs.value.length} 条`)
  } catch (e) {
    note(`详情失败：${(e as Error).message}`)
  }
}

async function openEdit(seq: number) {
  await openDetail(seq)
  if (detail.value) editMode.value = true
}

// 接收 App 广播的定位目标：待办/首页点“查看”后自动打开对应问题详情。
const navigation = inject(mobileNavigationKey) ?? ref<MobileNavigationTarget | null>(null)
watch(navigation, (target) => {
  if (!target || target.kind !== 'issue') return
  if (target.status !== undefined) filters.status = target.status
  if (target.priority !== undefined) filters.priority = target.priority
  if (target.id === undefined || target.id === null) {
    note('已切换到问题跟踪，请从列表选择问题')
    return
  }
  const seq = Number(target.id)
  if (!Number.isFinite(seq)) {
    note(`无法定位问题：${String(target.id)}`)
    return
  }
  void openDetail(seq)
}, { immediate: true })

async function saveEdit() {
  if (!detail.value) return
  try {
    const seq = detail.value.seq
    const result = await api.updateIssue(seq, editing)
    note(`保存成功，变更字段：${result.changed.join('、') || '无'}`)
    await loadIssues()
  } catch (e) {
    note(`保存失败：${(e as Error).message}`)
  }
}

async function upload() {
  try {
    // H5 端用最小合法 PNG（1x1）演示；真实端由平台适配层选择图片后传入 Blob。
    const png = new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], { type: 'image/png' })
    const res = await api.uploadImage(png, 'issue.png')
    editing.image_url = res.url
    note(`图片上传成功：${res.url}（${res.size} bytes）`)
  } catch (e) {
    note(`上传失败：${(e as Error).message}`)
  }
}

async function subscribe() {
  try {
    const res = await api.subscribe(platform.target === 'mp-weixin' ? 'M2_ISSUE_PROGRESS' : undefined)
    note(res.ok ? `订阅授权成功（${res.mode || 'once'}）` : `未授权：${res.reason}`)
  } catch (e) {
    note(`订阅失败：${(e as Error).message}`)
  }
}

onMounted(() => {
  void loadProjects()
  void loadIssues()
})
void ISSUE_WRITABLE_FIELDS
void PRIORITY_CODES
void STATUS_CODES
void USE_MOCK
</script>

<template>
  <div>
    <div class="panel-title">问题跟踪</div>
    <p class="panel-note">
      <span class="chip">GET /api/issues</span>
      <span class="chip">GET :seq</span>
      <span class="chip">PUT :seq</span>
      <span class="chip">POST /api/upload/image</span>
      <span class="chip">GET :seq/logs</span>
    </p>
    <div class="m2-filters">
      <input v-model="filters.q" placeholder="关键字（desc）" @keyup.enter="loadIssues" />
      <select v-model="filters.project">
        <option value="">全部项目</option>
        <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
      </select>
      <select v-model="filters.status">
        <option value="">全部状态</option>
        <option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option>
      </select>
      <select v-model="filters.priority">
        <option value="">全部优先级</option>
        <option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option>
      </select>
      <button :disabled="loading" @click="loadIssues">筛选</button>
      <button v-if="canCreate()" @click="openCreate">登记问题</button>
    </div>
    <p class="panel-note">共 {{ list.total }} 条 · 可写字段 {{ ISSUE_WRITABLE_FIELDS.length }} 项</p>
    <div class="m2-batch">
      <span>批量（已选 {{ selected.length }}）：</span>
      <select v-model="batchPatch.status"><option value="">状态不变</option><option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option></select>
      <select v-model="batchPatch.priority"><option value="">优先级不变</option><option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option></select>
      <button @click="batchUpdate">批量改</button>
      <button @click="batchDelete">批量删</button>
    </div>
    <ul class="m2-list">
      <li v-for="issue in list.list" :key="issue.seq" class="m2-row">
        <input type="checkbox" :checked="selected.includes(issue.seq)" @change="toggleSelected(issue.seq)" />
        <button class="m2-item" @click="openDetail(issue.seq)">
          <span>#{{ issue.seq }} [{{ issue.priority }}] {{ issue.desc }}</span>
          <small>{{ issue.status }} · {{ issue.owner || '未分配' }} · 日志 {{ (issue as unknown as { logs_count?: number }).logs_count ?? 0 }}</small>
        </button>
        <button class="m2-act" @click="openDetail(issue.seq)">查看</button>
        <button v-if="canEdit()" class="m2-act" @click="openEdit(issue.seq)">编辑</button>
      </li>
      <li v-if="!list.list.length" class="m2-empty">暂无问题（USE_MOCK={{ USE_MOCK }}，真实数据需登录并配置后端）</li>
    </ul>
    <div v-if="detail" class="m2-detail">
      <div class="panel-title">#{{ detail.seq }} {{ editMode ? '编辑' : '详情' }}</div>
      <label>描述 <input v-model="editing.desc" :disabled="!editMode" /></label>
      <label>状态
        <select v-model="editing.status" :disabled="!editMode"><option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option></select>
      </label>
      <label>优先级
        <select v-model="editing.priority" :disabled="!editMode"><option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option></select>
      </label>
      <label>负责人 <input v-model="editing.owner" :disabled="!editMode" /></label>
      <label>乐观锁 version <input v-model.number="editing.version" type="number" :disabled="!editMode" /></label>
      <div class="m2-actions">
        <button v-if="!editMode && canEdit()" @click="editMode = true">编辑</button>
        <button v-if="editMode" @click="saveEdit">保存编辑</button>
        <button @click="upload">上传图片</button>
        <button @click="subscribe">订阅进展</button>
        <button @click="copyIssue">复制</button>
        <button @click="loadTrack">跟踪记录</button>
      </div>
      <p v-if="editing.image_url" class="panel-note">图片：{{ editing.image_url }}</p>
      <div class="m2-logs">
        <div class="panel-title">修改日志（{{ logs.length }}）</div>
        <ul>
          <li v-for="(log, i) in logs" :key="i">
            {{ (log as { field_label?: string }).field_label || '字段' }}:
            {{ String((log as { before_value?: unknown }).before_value ?? '') }} →
            {{ String((log as { after_value?: unknown }).after_value ?? '') }}
          </li>
        </ul>
      </div>
      <div v-if="track.length" class="m2-logs">
        <div class="panel-title">跟踪记录（{{ track.length }}）</div>
        <ul><li v-for="(t, i) in track" :key="i">{{ JSON.stringify(t) }}</li></ul>
      </div>
    </div>
    <div v-if="createOpen" class="m2-detail">
      <div class="panel-title">登记问题</div>
      <label>项目
        <select v-model="newIssue.project">
          <option value="">请选择项目</option>
          <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name || p.code }}</option>
        </select>
      </label>
      <label>需求描述 <input v-model="newIssue.desc" placeholder="必填" /></label>
      <label>优先级
        <select v-model="newIssue.priority"><option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option></select>
      </label>
      <label>状态
        <select v-model="newIssue.status"><option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option></select>
      </label>
      <label>负责人 <input v-model="newIssue.owner" placeholder="可选" /></label>
      <label>解决方案 <input v-model="newIssue.solution" placeholder="可选" /></label>
      <div class="m2-actions">
        <button @click="submitCreate">提交登记</button>
        <button @click="createOpen = false">取消</button>
      </div>
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>

<style scoped>
.m2-act { margin-left: 6px; padding: 4px 8px; font-size: 12px; }
</style>
