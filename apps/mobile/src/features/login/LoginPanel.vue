<script setup lang="ts">
import { reactive, ref, onMounted } from 'vue'
import { api, USE_MOCK, tokens, logout, ApiError } from '../../core/api'
import type { LoginInput, RegistrationInput, ProjectApplicationInput } from '../../core/api'
type Mode = 'login' | 'register' | 'apply'
const mode = ref<Mode>('login')
const message = ref('')
const busy = ref(false)

const login = reactive<LoginInput>({ username: '', password: '', project: '', company: '', forceLogout: false })
const register = reactive<RegistrationInput>({
  name: '', password: '', role: '', company_name: '', phone: '', email: '', group: '', projects: [],
})
const apply = reactive<ProjectApplicationInput>({
  name: '', company_name: '', applicant: '', manager_name: '', manager_phone: '', manager_email: '', password: '',
})

// 强制改密弹窗状态：40301 时弹出，取消则登出返回登录页（不清除 must_change_password）。
const changePwd = reactive({ old_password: '', new_password: '' })
const needChangePwd = ref(false)

const options = ref<{ roles: Array<{ code: string; name: string }>; projects: Array<{ code: string; name: string; company_name?: string }> }>({ roles: [], projects: [] })

async function refreshOptions() {
  try {
    const data = await api.registrationOptions() as typeof options.value
    options.value = data || { roles: [], projects: [] }
  } catch (err) {
    message.value = (err as Error).message || '加载选项失败'
  }
}
void refreshOptions
onMounted(() => { void refreshOptions() })

function handleError(err: unknown, retry?: () => Promise<void>) {
  const e = err as ApiError
  message.value = e?.message || '操作失败'
  if (e?.isSessionConflict) {
    // 409：提示“强制下线并登录”，由用户确认后以 forceLogout=true 重试。
    if (retry) {
      message.value = '该账号已在其他位置登录，点击“强制下线并登录”继续'
      pendingRetry.value = retry
      sessionConflict.value = true
    } else {
      message.value = '该账号已在其他位置登录，请返回登录页重试'
    }
  } else if (e?.isChangePasswordRequired) {
    needChangePwd.value = true
  }
}
const sessionConflict = ref(false)
const pendingRetry = ref<(() => Promise<void>) | null>(null)

async function doLogin(forceLogout = false) {
  busy.value = true
  message.value = ''
  sessionConflict.value = false
  try {
    const result = await api.login({ ...login, forceLogout })
    tokens.save(result.accessToken)
    tokens.saveLoginProject(result.loginProject)
    tokens.saveLoginCompany(login.company || null)
    if (result.mustChangePassword) needChangePwd.value = true
    else message.value = '登录成功'
  } catch (err) {
    handleError(err, () => doLogin(true))
  } finally {
    busy.value = false
  }
}

function forceLogoutAndLogin() {
  sessionConflict.value = false
  const retry = pendingRetry.value
  pendingRetry.value = null
  void retry?.()
}

async function doChangePassword() {
  busy.value = true
  try {
    await api.changePassword({ old_password: changePwd.old_password, new_password: changePwd.new_password })
    needChangePwd.value = false
    message.value = '密码已修改'
  } catch (err) {
    handleError(err)
  } finally {
    busy.value = false
  }
}

async function cancelChangePassword() {
  // 取消改密：调用 logout 清除登录态并返回登录页，不清除 must_change_password。
  await logout()
  needChangePwd.value = false
  mode.value = 'login'
}

async function doRegister() {
  busy.value = true
  message.value = ''
  try {
    const dup = await api.registrationDuplicate(register.company_name, register.name)
    if (dup.exists) {
      message.value = '该公司下同名人员已存在，如需沿用请申请项目'
      return
    }
    await api.register({ ...register })
    message.value = '注册信息已提交，待审核'
  } catch (err) {
    handleError(err)
  } finally {
    busy.value = false
  }
}

async function doApply() {
  busy.value = true
  message.value = ''
  try {
    await api.submitProjectApplication({ ...apply })
    message.value = '项目申请已提交，待管理员审核'
  } catch (err) {
    handleError(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <div class="panel-title">登录 / 注册 / 项目申请</div>
    <div class="app__tabs">
      <div class="app__tab" :class="{ 'app__tab--active': mode === 'login' }" @click="mode = 'login'">登录</div>
      <div class="app__tab" :class="{ 'app__tab--active': mode === 'register' }" @click="mode = 'register'">注册</div>
      <div class="app__tab" :class="{ 'app__tab--active': mode === 'apply' }" @click="mode = 'apply'">项目申请</div>
    </div>

    <div v-if="mode === 'login'" class="form">
      <input v-model="login.username" placeholder="用户名" />
      <input v-model="login.password" type="password" placeholder="密码" />
      <input v-model="login.project" placeholder="项目编码（可选）" />
      <input v-model="login.company" placeholder="公司名称（可选）" />
      <button :disabled="busy" @click="doLogin(false)">登录</button>
    </div>

    <div v-else-if="mode === 'register'" class="form">
      <input v-model="register.name" placeholder="姓名" />
      <input v-model="register.password" type="password" placeholder="登录密码（6-64 位）" />
      <select v-model="register.role">
        <option value="">选择岗位</option>
        <option v-for="r in options.roles" :key="r.code" :value="r.code">{{ r.name }}</option>
      </select>
      <input v-model="register.company_name" placeholder="所属公司" />
      <input v-model="register.phone" placeholder="手机号" />
      <input v-model="register.email" placeholder="邮箱" />
      <select v-model="register.projects[0]">
        <option value="">选择所属项目</option>
        <option v-for="p in options.projects" :key="p.code" :value="p.code">{{ p.name }}</option>
      </select>
      <button :disabled="busy" @click="doRegister">提交注册</button>
    </div>

    <div v-else class="form">
      <input v-model="apply.name" placeholder="项目名称" />
      <input v-model="apply.company_name" placeholder="公司名称" />
      <input v-model="apply.manager_name" placeholder="项目经理" />
      <input v-model="apply.manager_phone" placeholder="手机号" />
      <input v-model="apply.manager_email" placeholder="邮箱" />
      <input v-model="apply.password" type="password" placeholder="登录密码（6-64 位）" />
      <button :disabled="busy" @click="doApply">提交项目申请</button>
    </div>

    <p v-if="message" class="panel-note">{{ message }}</p>
    <p v-if="sessionConflict && pendingRetry" class="panel-note"><button @click="forceLogoutAndLogin">强制下线并登录</button></p>

    <div v-if="needChangePwd" class="form">
      <p class="panel-title">首次登录需修改密码</p>
      <input v-model="changePwd.old_password" type="password" placeholder="原密码" />
      <input v-model="changePwd.new_password" type="password" placeholder="新密码（6-64 位）" />
      <button :disabled="busy" @click="doChangePassword">确认改密</button>
      <button @click="cancelChangePassword">取消，返回登录</button>
    </div>

    <p class="panel-note">USE_MOCK={{ USE_MOCK }}。登录/注册/项目申请闭环已接入；409 强制下线、40301 强制改密按后端契约处理。</p>
  </div>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.form input, .form select { padding: 10px; border: 1px solid var(--border, #e5e7eb); border-radius: 6px; font-size: 14px; }
.form button { padding: 10px; background: var(--accent, #2563eb); color: #fff; border: none; border-radius: 6px; font-size: 14px; }
.panel-note button { padding: 6px 10px; background: var(--red, #dc2626); color: #fff; border: none; border-radius: 6px; }
.panel-title { font-size: 15px; font-weight: 600; margin-bottom: 8px; }
</style>
