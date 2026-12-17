<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { api } from '../api/index.js'
import { platform } from '../platform/index.js'
import { PRIORITY_CODES, PRIORITY_LABELS, STATUS_CODES } from '../mock/data.js'

const props = defineProps({
  project: { type: String, default: '' },
  projects: { type: Array, default: () => [] },
})
const emit = defineEmits(['notify', 'drill'])

const issues = ref([])
const keyword = ref('')
const status = ref('全部')
const statuses = ['全部', ...STATUS_CODES]
const showCreate = ref(false)
const selected = ref(null)
const editing = ref(false)
const subscribeInfo = ref(null)

const form = ref({
  project: props.project,
  desc: '',
  priority: 'M',
  status: '未开始',
  owner: '',
  owner_code: '',
  plan_end: '',
  image_url: '',
})

const imageUrls = (value) => String(value || '').split(',').filter(Boolean)
const priorityLabel = (code) => PRIORITY_LABELS[code] || code

const filtered = computed(() => issues.value.filter((row) => {
  const matchStatus = status.value === '全部' || row.status === status.value
  const text = `${row.desc}${row.code}${row.owner}`.toLowerCase()
  return matchStatus && text.includes(keyword.value.toLowerCase())
}))

async function load() {
  issues.value = await api.listIssues(props.project)
}

onMounted(load)
watch(() => props.project, load)

function priorityTag(value) {
  if (value === 'C') return 'tag-red'
  if (value === 'H') return 'tag-orange'
  if (value === 'M') return 'tag-blue'
  return 'tag-gray'
}

function statusTag(value) {
  if (value === '已解决' || value === '关闭') return 'tag-green'
  if (value === '进行中') return 'tag-blue'
  if (value === '暂停') return 'tag-orange'
  return 'tag-gray'
}

async function upload(file) {
  if (!file?.target?.files?.length) return
  const result = await platform.uploadImage({ name: file.target.files[0].name })
  const urls = imageUrls(form.value.image_url)
  urls.push(result.url)
  form.value.image_url = urls.join(',')
  emit('notify', '图片已上传（Mock · 写入 image_url）')
}

async function submitIssue() {
  if (!form.value.desc) {
    emit('notify', '请填写问题描述 desc')
    return
  }
  const saved = await api.saveIssue({
    ...form.value,
    reporter: '演示用户',
    reported_at: new Date().toISOString().slice(0, 10),
  })
  issues.value.unshift(saved)
  showCreate.value = false
  form.value = {
    project: props.project, desc: '', priority: 'M', status: '未开始',
    owner: '', owner_code: '', plan_end: '', image_url: '',
  }
  emit('notify', `问题 ${saved.code} 已登记（Mock）`)
}

async function saveDetail() {
  const saved = await api.saveIssue(selected.value)
  const index = issues.value.findIndex((row) => row.seq === saved.seq)
  if (index >= 0) issues.value[index] = saved
  editing.value = false
  emit('notify', '问题已保存（Mock · version 递增）')
}

async function subscribe() {
  const template = await api.subscribeTemplate()
  const result = await platform.requestSubscribe(template.id)
  subscribeInfo.value = result
  emit('notify', result.mode === 'once' ? '已获得一次下发额度' : '已订阅')
}

function drill() {
  emit('drill', '问题列表')
}
</script>

<template>
  <div class="page">
    <div class="panel">
      <div class="panel-title">
        <h2>问题跟踪</h2>
        <button class="btn btn-primary btn-sm" @click="showCreate = true">登记问题</button>
      </div>
      <label class="field" style="margin-bottom: 8px">
        <input v-model="keyword" placeholder="搜索描述 desc、编码 code、负责人 owner" />
      </label>
      <div class="chips">
        <button
          v-for="item in statuses"
          :key="item"
          class="chip"
          :class="{ active: status === item }"
          @click="status = item"
        >{{ item }}</button>
      </div>
    </div>

    <div class="card-list">
      <div v-if="!filtered.length" class="empty">暂无匹配问题（Mock）</div>
      <div v-for="row in filtered" :key="row.seq" class="list-card" @click="selected = { ...row }">
        <div class="row-between">
          <div class="list-title grow">{{ row.desc }}</div>
          <span class="tag" :class="priorityTag(row.priority)">{{ row.priority }} {{ priorityLabel(row.priority) }}</span>
        </div>
        <div class="list-meta">
          <span>{{ row.code }}</span>
          <span class="tag" :class="statusTag(row.status)">{{ row.status }}</span>
          <span>负责人：{{ row.owner || '待分配' }}</span>
          <span>预计完成：{{ row.plan_end }}</span>
          <span v-if="imageUrls(row.image_url).length">图 {{ imageUrls(row.image_url).length }}</span>
        </div>
      </div>
    </div>

    <div v-if="selected" class="overlay" @click.self="selected = null">
      <div class="sheet">
        <div class="sheet-head">
          <h3>{{ selected.code }} 详情</h3>
          <button class="btn icon-btn" @click="selected = null">×</button>
        </div>
        <div class="panel">
          <template v-if="!editing">
            <div class="list-title">{{ selected.desc }}</div>
            <div class="list-meta">
              <span class="tag" :class="priorityTag(selected.priority)">{{ selected.priority }} {{ priorityLabel(selected.priority) }}</span>
              <span class="tag" :class="statusTag(selected.status)">{{ selected.status }}</span>
              <span>{{ selected.project }}</span>
              <span>模块：{{ selected.module }}</span>
              <span>负责人：{{ selected.owner || '待分配' }}</span>
              <span>预计完成：{{ selected.plan_end }}</span>
              <span>version {{ selected.version }}</span>
            </div>
            <div class="section-label">图片 image_url</div>
            <div v-if="!imageUrls(selected.image_url).length" class="empty">暂无图片</div>
            <div v-else class="row wrap">
              <span v-for="img in imageUrls(selected.image_url)" :key="img" class="tag tag-blue">{{ img.split('/').pop() }}</span>
            </div>
            <div class="notice" style="margin-top: 10px">
              字段：desc / priority(C,H,M,L) / status / owner_code / plan_end / image_url / version（对齐 ISSUE_FIELDS）
            </div>
            <div class="row" style="margin-top: 14px">
              <button class="btn btn-soft grow" @click="editing = true">编辑</button>
              <button class="btn grow" @click="subscribe">订阅进展</button>
            </div>
            <div v-if="subscribeInfo" class="notice" style="margin-top: 10px">
              订阅结果：{{ subscribeInfo.mode === 'once' ? '一次性，额度 1 次' : '长期' }}；正式环境由服务端扣减额度后发送。
            </div>
          </template>
          <template v-else>
            <label class="field">
              <span>问题描述 desc</span>
              <textarea v-model="selected.desc" />
            </label>
            <div class="row">
              <label class="field grow">
                <span>状态 status</span>
                <select v-model="selected.status">
                  <option v-for="item in STATUS_CODES" :key="item">{{ item }}</option>
                </select>
              </label>
              <label class="field grow">
                <span>优先级 priority</span>
                <select v-model="selected.priority">
                  <option v-for="code in PRIORITY_CODES" :key="code" :value="code">{{ code }} {{ PRIORITY_LABELS[code] }}</option>
                </select>
              </label>
            </div>
            <label class="field">
              <span>负责人 owner</span>
              <input v-model="selected.owner" />
            </label>
            <label class="field">
              <span>预计完成 plan_end</span>
              <input v-model="selected.plan_end" placeholder="2026-12-20" />
            </label>
            <button class="btn btn-primary btn-block" @click="saveDetail">保存</button>
          </template>
        </div>
      </div>
    </div>

    <div v-if="showCreate" class="overlay" @click.self="showCreate = false">
      <div class="sheet full">
        <div class="sheet-head">
          <h3>登记问题</h3>
          <button class="btn icon-btn" @click="showCreate = false">×</button>
        </div>
        <div class="panel">
          <label class="field">
            <span>项目 project</span>
            <select v-model="form.project">
              <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name }}</option>
            </select>
          </label>
          <label class="field">
            <span>问题描述 desc</span>
            <textarea v-model="form.desc" placeholder="请描述问题现象" />
          </label>
          <div class="row">
            <label class="field grow">
              <span>优先级 priority</span>
              <select v-model="form.priority">
                <option v-for="code in PRIORITY_CODES" :key="code" :value="code">{{ code }} {{ PRIORITY_LABELS[code] }}</option>
              </select>
            </label>
            <label class="field grow">
              <span>预计完成 plan_end</span>
              <input v-model="form.plan_end" placeholder="2026-12-20" />
            </label>
          </div>
          <label class="field">
            <span>负责人 owner</span>
            <input v-model="form.owner" />
          </label>
          <label class="field">
            <span>负责人编码 owner_code</span>
            <input v-model="form.owner_code" placeholder="P0002" />
          </label>
          <label class="field">
            <span>图片 image_url（Mock 上传）</span>
            <input type="file" accept="image/*" @change="upload" />
          </label>
          <div v-if="form.image_url" class="notice">已选择 {{ imageUrls(form.image_url).length }} 张图片</div>
          <button class="btn btn-primary btn-block" style="margin-top: 12px" @click="submitIssue">提交</button>
        </div>
      </div>
    </div>
  </div>
</template>
