<script setup lang="ts">
import { ref } from 'vue'
import LoginPanel from './features/login/LoginPanel.vue'
import IssuePanel from './features/issues/IssuePanel.vue'
import PlanPanel from './features/plans/PlanPanel.vue'
import StatsPanel from './features/stats/StatsPanel.vue'
import MinePanel from './features/mine/MinePanel.vue'
import { TARGETS } from './platform'

const tabs = [
  { key: 'login', label: '登录', comp: LoginPanel },
  { key: 'issue', label: '问题', comp: IssuePanel },
  { key: 'plan', label: '计划', comp: PlanPanel },
  { key: 'stats', label: '统计', comp: StatsPanel },
  { key: 'mine', label: '我的', comp: MinePanel },
] as const

const active = ref<string>('issue')
const current = () => tabs.find((t) => t.key === active.value)?.comp ?? IssuePanel
</script>

<template>
  <div class="app">
    <div class="app__header">
      IssueTS 移动端骨架
      <div class="app__head-meta">编译目标：{{ TARGETS.filter((t) => t !== 'ios').join(' / ') }} · iOS DEFERRED</div>
    </div>
    <div class="app__tabs">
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
