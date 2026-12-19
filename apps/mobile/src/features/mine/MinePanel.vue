<script setup lang="ts">
import { api } from '../../core/api'
import { secureStore, featureFlags } from '../../platform'

// 我的：当前用户、安全存储、个人主体能力边界说明。
async function loadMe() {
  const user = await api.me()
  secureStore.set('last_user', user.username || '')
}
void loadMe
</script>

<template>
  <div>
    <div class="panel-title">我的 / 平台能力</div>
    <p class="panel-note">
      <span class="chip">GET /api/auth/me</span>
      <span class="chip">POST /api/auth/logout</span>
    </p>
    <p class="panel-note">个人主体边界：微信登录/支付、长期订阅、华为一键登录、企业卖家均为 false。</p>
    <p class="panel-note">当前：{{ featureFlags.wechatAppLogin ? '开启' : '关闭' }}微信登录 · {{ featureFlags.longTermSubscribe ? '开启' : '关闭' }}长期订阅。</p>
  </div>
</template>
