<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api, USE_MOCK, tokens } from '../../core/api'
import { ISSUE_WRITABLE_FIELDS, PRIORITY_CODES, STATUS_CODES } from '../../core/constants'
import { hasPermission, PERMISSIONS } from '../../core/auth'
import { platform } from '../../platform'
import type { Issue, IssueDetail, IssueList } from '../../core/dto'

// M2 问题跟踪闭环：列表筛选 → 详情 → 编辑 → 图片 → 日志 → 订阅。
// 字段沿用 ISSUE_WRITABLE_FIELDS（含 version 乐观锁、image_url、custom_fields）；权限由服务端裁决。
const list = ref<IssueList>({ list: [], total: 0, page: 1, pageSize: 50 })
const detail = ref<IssueDetail | null>(null)
const logs = ref<unknown[]>([])
const loading = ref(false)
const message = ref('')
const filters = reactive({ q: '', status: '', priority: '', project: '' })
const editing = reactive<Partial<Issue>>({})
const canCreate = () => hasPermission(tokens as unknown as { perms?: string[] }, PERMISSIONS.ISSUE_CREATE)

function note(text: string) { message.value = text }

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
    note(`问题 #${seq} 详情已加载，日志 ${logs.value.length} 条`)
  } catch (e) {
    note(`详情失败：${(e as Error).message}`)
  }
}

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

onMounted(() => { void loadIssues() })
void canCreate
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
      <select v-model="filters.status">
        <option value="">全部状态</option>
        <option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option>
      </select>
      <select v-model="filters.priority">
        <option value="">全部优先级</option>
        <option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option>
      </select>
      <button :disabled="loading" @click="loadIssues">筛选</button>
    </div>
    <p class="panel-note">共 {{ list.total }} 条 · 可写字段 {{ ISSUE_WRITABLE_FIELDS.length }} 项</p>
    <ul class="m2-list">
      <li v-for="issue in list.list" :key="issue.seq">
        <button class="m2-item" @click="openDetail(issue.seq)">
          <span>#{{ issue.seq }} [{{ issue.priority }}] {{ issue.desc }}</span>
          <small>{{ issue.status }} · {{ issue.owner || '未分配' }} · 日志 {{ (issue as unknown as { logs_count?: number }).logs_count ?? 0 }}</small>
        </button>
      </li>
      <li v-if="!list.list.length" class="m2-empty">暂无问题（USE_MOCK={{ USE_MOCK }}，真实数据需登录并配置后端）</li>
    </ul>
    <div v-if="detail" class="m2-detail">
      <div class="panel-title">#{{ detail.seq }} 详情 / 编辑</div>
      <label>描述 <input v-model="editing.desc" /></label>
      <label>状态
        <select v-model="editing.status"><option v-for="s in STATUS_CODES" :key="s" :value="s">{{ s }}</option></select>
      </label>
      <label>优先级
        <select v-model="editing.priority"><option v-for="p in PRIORITY_CODES" :key="p" :value="p">{{ p }}</option></select>
      </label>
      <label>负责人 <input v-model="editing.owner" /></label>
      <label>乐观锁 version <input v-model.number="editing.version" type="number" /></label>
      <div class="m2-actions">
        <button @click="saveEdit">保存编辑</button>
        <button @click="upload">上传图片</button>
        <button @click="subscribe">订阅进展</button>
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
    </div>
    <p class="panel-note m2-msg">{{ message }}</p>
  </div>
</template>
