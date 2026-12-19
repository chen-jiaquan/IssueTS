<script setup lang="ts">
import { ref } from 'vue'
import LoginPanel from './features/login/LoginPanel.vue'
import HomePanel from './features/home/HomePanel.vue'
import TodoPanel from './features/todo/TodoPanel.vue'
import IssuePanel from './features/issues/IssuePanel.vue'
import PlanPanel from './features/plans/PlanPanel.vue'
import StatsPanel from './features/stats/StatsPanel.vue'
import ArchivesPanel from './features/archives/ArchivesPanel.vue'
import SecurityPanel from './features/security/SecurityPanel.vue'
import MinePanel from './features/mine/MinePanel.vue'
import { TARGETS } from './platform'

// 全量迁移：网页端 9 个一级入口全部接入手机端。
// 顺序：工作台 → 待办 → 核心业务（问题/计划/统计）→ 管理后台（档案/系统）→ 登录/我的。
const tabs = [
  { key: 'home', label: '首页', comp: HomePanel },
  { key: 'todo', label: '待办', comp: TodoPanel },
  { key: 'issue', label: '问题', comp: IssuePanel },
  { key: 'plan', label: '计划', comp: PlanPanel },
  { key: 'stats', label: '统计', comp: StatsPanel },
  { key: 'archives', label: '档案', comp: ArchivesPanel },
  { key: 'security', label: '系统', comp: SecurityPanel },
  { key: 'login', label: '登录', comp: LoginPanel },
  { key: 'mine', label: '我的', comp: MinePanel },
] as const

const active = ref<string>('home')
const current = () => tabs.find((t) => t.key === active.value)?.comp ?? HomePanel
</script>

<template>
  <div class="app">
    <div class="app__header">
      IssueTS 移动端
      <div class="app__head-meta">编译目标：{{ TARGETS.filter((t) => t !== 'ios').join(' / ') }} · iOS DEFERRED</div>
    </div>
    <div class="app__tabs app__tabs--scroll">
      <div
        v-for="tab in tabs"
        :key="tab.key"
        class="app__tab"
        :class="{ 'app__tab--active': active === tab.key }"
        @click="active = tab.key"
      >{{ tab.label }}</div>
    </div>
    <div class="app__body">
      <component :is="current()" />
    </div>
  </div>
</template>
