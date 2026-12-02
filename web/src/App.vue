<script setup>
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useThemeStore } from '@/store/theme'
import { useAuthStore } from '@/store/auth'
import { useBreakpoint } from '@/composables/useBreakpoint'

const theme = useThemeStore()
theme.init()
useBreakpoint()

const router = useRouter()
const auth = useAuthStore()
const IDLE_EVENTS = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart', 'wheel']
let idleTimer = null
let lastResetAt = 0

function resetIdleTimer() {
  const now = Date.now()
  if (now - lastResetAt < 1000) return
  lastResetAt = now
  clearTimeout(idleTimer)
  idleTimer = null
  if (!auth.isLoggedIn) return
  const minutes = Number(auth.idleTimeoutMinutes) || 30
  idleTimer = setTimeout(async () => {
    await auth.logout()
    ElMessage.warning('长时间未操作，已自动下线')
    router.push('/login')
  }, minutes * 60 * 1000)
}

watch(() => [auth.isLoggedIn, auth.idleTimeoutMinutes], resetIdleTimer, { immediate: true })
onMounted(() => IDLE_EVENTS.forEach((e) => window.addEventListener(e, resetIdleTimer, { passive: true })))
onBeforeUnmount(() => {
  clearTimeout(idleTimer)
  IDLE_EVENTS.forEach((e) => window.removeEventListener(e, resetIdleTimer))
})
</script>

<template>
  <el-config-provider>
    <div class="app-shell">
      <router-view />
    </div>
  </el-config-provider>
</template>
