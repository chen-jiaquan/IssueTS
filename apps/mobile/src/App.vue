<script setup lang="ts">
import { provide, ref } from 'vue'
import { mobileNavigationKey, type MobileNavigationRequest, type MobileNavigationTarget } from './core/navigation'
import LoginPanel from './features/login/LoginPanel.vue'
import HomePanel from './features/home/HomePanel.vue'
import TodoPanel from './features/todo/TodoPanel.vue'
import IssuePanel from './features/issues/IssuePanel.vue'
import PlanPanel from './features/plans/PlanPanel.vue'
import StatsPanel from './features/stats/StatsPanel.vue'
import MinePanel from './features/mine/MinePanel.vue'
import { TARGETS } from './platform'
import ThemeSwitcher from './ui/ThemeSwitcher.vue'

// 手机端保留 7 个一级入口：工作台 → 待办 → 核心业务（问题/计划/统计）→ 登录/我的。
// 档案与系统管理暂不提供给手机端；对应面板代码保留，后续需要再单独开启。
const tabs = [
  { key: 'home', label: '首页', comp: HomePanel },
  { key: 'todo', label: '待办', comp: TodoPanel },
  { key: 'issue', label: '问题', comp: IssuePanel },
  { key: 'plan', label: '计划', comp: PlanPanel },
  { key: 'stats', label: '统计', comp: StatsPanel },
  { key: 'login', label: '登录', comp: LoginPanel },
  { key: 'mine', label: '我的', comp: MinePanel },
] as const

const active = ref<string>('home')
const current = () => tabs.find((t) => t.key === active.value)?.comp ?? HomePanel

// 待办/首页等面板只发出导航请求，由 App 统一切页签并广播定位目标。
const navigationTarget = ref<MobileNavigationTarget | null>(null)
provide(mobileNavigationKey, navigationTarget)
function handleNavigate(payload: MobileNavigationRequest): void {
  navigationTarget.value = { ...payload, token: Date.now() }
  if (payload.kind === 'issue' || payload.kind === 'plan' || payload.kind === 'todo') {
    active.value = payload.kind
  }
}
</script>

<template>
  <div class="app">
    <div class="app__header">
      <div class="app__head-title">
        IssueTS 移动端
        <div class="app__head-meta">编译目标：{{ TARGETS.filter((t) => t !== 'ios').join(' / ') }} · iOS DEFERRED</div>
      </div>
      <ThemeSwitcher />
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
      <component :is="current()" @navigate="handleNavigate" />
    </div>
  </div>
</template>
