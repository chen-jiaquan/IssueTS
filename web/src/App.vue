<script setup>
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useThemeStore } from '@/store/theme'
import { useAuthStore } from '@/store/auth'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { heartbeat } from '@/api/auth'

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
  heartbeat().catch(() => { /* 心跳失败不影响本地 idle 计时 */ })
  const minutes = Number(auth.idleTimeoutMinutes) || 30
  idleTimer = setTimeout(async () => {
    await auth.logout()
    ElMessage.warning('长时间未操作，已自动下线')
    router.push('/login')
  }, minutes * 60 * 1000)
}

function onAutoLogout(event) {
  clearTimeout(idleTimer)
  idleTimer = null
  ElMessage.warning(event.detail?.message || '登录状态已失效，请重新登录')
  if (router.currentRoute.value.name !== 'login') router.push('/login')
}

// 首次登录强制改密：未改密前业务接口由后端拦截；弹窗不可通过遮罩/ESC/右上角关闭，但可取消返回登录页。
const pwdForm = reactive({ old: '', next: '', confirm: '' })
const pwdSaving = ref(false)
const pwdCancelling = ref(false)
async function submitPasswordChange() {
  if (pwdForm.next !== pwdForm.confirm) return ElMessage.warning('两次输入的新密码不一致')
  if (pwdForm.next.length < 6) return ElMessage.warning('新密码至少 6 位')
  pwdSaving.value = true
  try {
    await auth.changePassword(pwdForm.old, pwdForm.next)
    ElMessage.success('密码已修改，请继续使用')
    if (router.currentRoute.value.name === 'login') router.push('/home')
    pwdForm.old = ''
    pwdForm.next = ''
    pwdForm.confirm = ''
  } catch (e) {
    ElMessage.error(e.message || '修改密码失败')
  } finally {
    pwdSaving.value = false
  }
}
async function cancelPasswordChange() {
  if (pwdCancelling.value) return
  pwdCancelling.value = true
  try {
    await auth.logout()
    pwdForm.old = ''
    pwdForm.next = ''
    pwdForm.confirm = ''
    ElMessage.info('已取消修改，下次登录仍会提示修改密码')
    router.replace('/login')
  } catch (e) {
    ElMessage.error(e.message || '退出登录失败，请重试')
  } finally {
    pwdCancelling.value = false
  }
}

watch(() => [auth.isLoggedIn, auth.idleTimeoutMinutes], resetIdleTimer, { immediate: true })
onMounted(() => {
  window.addEventListener('auth:auto-logout', onAutoLogout)
  IDLE_EVENTS.forEach((e) => window.addEventListener(e, resetIdleTimer, { passive: true }))
})
onBeforeUnmount(() => {
  clearTimeout(idleTimer)
  window.removeEventListener('auth:auto-logout', onAutoLogout)
  IDLE_EVENTS.forEach((e) => window.removeEventListener(e, resetIdleTimer))
})
</script>

<template>
  <el-config-provider>
    <div class="app-shell">
      <router-view />
    </div>
    <el-dialog :model-value="auth.mustChangePassword" title="首次登录请修改初始密码" width="440px" align-center
      :close-on-click-modal="false" :close-on-press-escape="false" :show-close="false">
      <el-alert type="warning" :closable="false" show-icon style="margin-bottom:16px"
        title="为保障账号安全，请先设置自己的密码后再使用系统；取消将返回登录页，下次登录仍会提示修改" />
      <el-form label-width="90px">
        <el-form-item label="原密码">
          <el-input v-model="pwdForm.old" type="password" show-password autocomplete="current-password" />
        </el-form-item>
        <el-form-item label="新密码">
          <el-input v-model="pwdForm.next" type="password" show-password autocomplete="new-password" />
        </el-form-item>
        <el-form-item label="确认新密码">
          <el-input v-model="pwdForm.confirm" type="password" show-password autocomplete="new-password" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :loading="pwdCancelling" :disabled="pwdSaving" @click="cancelPasswordChange">取消，返回登录</el-button>
        <el-button type="primary" :loading="pwdSaving" :disabled="pwdCancelling" @click="submitPasswordChange">确认修改</el-button>
      </template>
    </el-dialog>
  </el-config-provider>
</template>
