<script setup>
import { onMounted, ref } from 'vue'
import { api } from './api/index.js'
import { platform } from './platform/index.js'
import LoginPanel from './components/LoginPanel.vue'
import PlanPanel from './components/PlanPanel.vue'
import IssuePanel from './components/IssuePanel.vue'
import StatsPanel from './components/StatsPanel.vue'
import MinePanel from './components/MinePanel.vue'

const authed = ref(false)
const showLogin = ref(true)
const activeTab = ref('plan')
const project = ref('')
const projects = ref([])
const user = ref({})
const toast = ref('')
let toastTimer = null

const tabs = [
  { key: 'plan', label: '计划' },
  { key: 'issue', label: '问题' },
  { key: 'stats', label: '报表' },
  { key: 'mine', label: '我的' },
]

onMounted(async () => {
  const [me, list] = await Promise.all([api.me(), api.listProjects()])
  user.value = me
  projects.value = list
  project.value = list[0]?.code || ''
})

function notify(message) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2600)
}

function login(data) {
  authed.value = true
  showLogin.value = false
  project.value = data.project || project.value
  activeTab.value = 'plan'
  notify(`已进入 Demo：${data.company || '个人版'} / ${data.project || project.value}`)
}

function logout() {
  authed.value = false
  showLogin.value = true
  activeTab.value = 'plan'
  notify('已退出 Demo')
}

function handleDrill(info) {
  activeTab.value = 'issue'
  notify('已跳转到问题列表，正式版按维度参数下钻')
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <div>
        <h1>IssueTS 移动端 Demo</h1>
        <div class="subtitle">个人主体 · 0.8 原型 / 0.5a 验证</div>
      </div>
      <div class="header-actions">
        <span class="header-chip">{{ platform.target }}</span>
        <span class="header-chip" v-if="authed">{{ project }}</span>
      </div>
    </header>

    <main v-if="authed">
      <PlanPanel
        v-if="activeTab === 'plan'"
        :project="project"
        :projects="projects"
        @update:project="project = $event"
        @notify="notify"
      />
      <IssuePanel
        v-else-if="activeTab === 'issue'"
        :project="project"
        :projects="projects"
        @notify="notify"
        @drill="handleDrill"
      />
      <StatsPanel v-else-if="activeTab === 'stats'" @notify="notify" @drill="handleDrill" />
      <MinePanel
        v-else
        :user="user"
        :target="platform.target"
        :feature-flags="platform.featureFlags"
        @logout="logout"
        @notify="notify"
      />
    </main>

    <main v-else class="page">
      <div class="panel">
        <div class="panel-title">
          <h2>欢迎使用 IssueTS 移动端</h2>
          <span class="hint">可点击原型</span>
        </div>
        <p class="small muted" style="line-height:1.7">
          本 Demo 覆盖登录/注册/项目申请、项目计划与负载矩阵、问题跟踪、报表统计四个模块。
          全部使用 Mock 数据，不依赖后端、域名备案或平台资质。
        </p>
        <div class="chips" style="margin-top: 10px">
          <span class="chip active">Android/iOS</span>
          <span class="chip active">微信小程序</span>
          <span class="chip active">鸿蒙 NEXT</span>
        </div>
        <button class="btn btn-primary btn-block" style="margin-top: 16px" @click="showLogin = true">进入登录</button>
      </div>
      <div class="notice">
        当前为 0.8/0.5a 阶段：只验证界面、交互和工程结构；真机签名、微信登录、推送、域名白名单属于 0A/0.5b。
      </div>
    </main>

    <nav v-if="authed" class="bottom-nav">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        class="nav-item"
        :class="{ active: activeTab === tab.key }"
        @click="activeTab = tab.key"
      >
        <span class="nav-dot" />
        <span>{{ tab.label }}</span>
      </button>
    </nav>

    <LoginPanel
      v-if="showLogin"
      :projects="projects"
      @close="showLogin = false"
      @login="login"
      @notify="notify"
    />

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>
