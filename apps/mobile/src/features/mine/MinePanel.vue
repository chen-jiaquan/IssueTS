<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api, logout } from '../../core/api'
import type { CurrentUser } from '../../core/dto'
import { secureStore, featureFlags } from '../../platform'

// 我的：当前用户、安全存储、个人主体能力边界说明。
const user = ref<CurrentUser | null>(null)
const message = ref('')

async function loadMe(): Promise<void> {
  try {
    user.value = await api.me()
    secureStore.set('last_user', user.value.username || '')
    message.value = '当前用户已加载'
  } catch (e) {
    message.value = `加载用户失败：${e instanceof Error ? e.message : String(e)}`
  }
}

async function doLogout(): Promise<void> {
  await logout()
  user.value = null
  message.value = '已退出登录'
}

onMounted(() => { void loadMe() })
</script>

<template>
  <div>
    <div class="panel-title">我的 / 平台能力</div>
    <p class="panel-note">
      <span class="chip">GET /api/auth/me</span>
      <span class="chip">POST /api/auth/logout</span>
    </p>
    <div class="m2-actions">
      <button @click="loadMe">刷新用户信息</button>
      <button @click="doLogout">退出登录</button>
    </div>
    <p v-if="user" class="panel-note">
      当前用户：{{ user.username }} · {{ user.person || '—' }} · {{ user.role || '—' }}
    </p>
    <p class="panel-note">{{ message }}</p>
    <p class="panel-note">个人主体边界：微信登录/支付、长期订阅、华为一键登录、企业卖家均为 false。</p>
    <p class="panel-note">当前：{{ featureFlags.wechatAppLogin ? '开启' : '关闭' }}微信登录 · {{ featureFlags.longTermSubscribe ? '开启' : '关闭' }}长期订阅。</p>
  </div>
</template>
