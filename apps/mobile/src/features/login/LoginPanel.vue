<script setup lang="ts">
import { computed, reactive, ref, onMounted, watch } from 'vue'
import { api, USE_MOCK, tokens, logout, ApiError } from '../../core/api'
import type { LoginInput, RegistrationInput, ProjectApplicationInput, Project } from '../../core/api'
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

// 登录可选项目/公司：与 web 一致，账号密码就绪后按人员匹配，项目按公司过滤。
const credentialsReady = computed(() => Boolean(login.username.trim() && login.password))
const loginProjectOptions = ref<Project[]>([])
const loginIsAdmin = ref(false)
const loginCompanyOptions = computed(() =>
  [...new Set(loginProjectOptions.value.map((p) => String(p.company_name || '').trim()).filter(Boolean))])
const filteredLoginProjects = computed(() =>
  login.company
    ? loginProjectOptions.value.filter((p) => String(p.company_name || '').trim() === login.company)
    : loginProjectOptions.value)
const loginOptionsMessage = ref('')
const loginOptionsError = ref(false)
const CREDENTIALS_HINT = '用户名或密码错误，请重新输入'
function isCredentialsError(err: unknown): boolean {
  return String((err as Error)?.message || '').includes('用户名或密码错误')
}
let lastOptionsKey = ''
let optionsTimer: ReturnType<typeof setTimeout> | null = null

// 兼容尚未重启的后端：账号大小写不一致导致“用户名或密码错误”时，用小写回退一次；
// 密码仍由服务端严格校验，成功后回写规范化账号，避免后续登录再次失败。
async function withCaseFallback<T>(
  username: string, password: string, call: (name: string) => Promise<T>,
): Promise<{ data: T; username: string }> {
  const trimmed = username.trim()
  const lower = trimmed.toLowerCase()
  try {
    return { data: await call(trimmed), username: trimmed }
  } catch (err) {
    if (lower !== trimmed && String((err as Error)?.message || '').includes('用户名或密码错误')) {
      return { data: await call(lower), username: lower }
    }
    throw err
  }
}

async function loadLoginProjects(): Promise<void> {
  const username = login.username.trim()
  const password = login.password
  if (!username || !password) {
    login.company = ''
    login.project = ''
    loginProjectOptions.value = []
    loginIsAdmin.value = false
    loginOptionsMessage.value = ''
    loginOptionsError.value = false
    return
  }
  const key = `${username}\u0000${password}`
  if (key === lastOptionsKey) return
  lastOptionsKey = key
  try {
    const { data: res, username: resolved } = await withCaseFallback(username, password,
      (name) => api.loginProjects({ username: name, password }))
    if (resolved !== username) {
      login.username = resolved
      lastOptionsKey = `${resolved}\u0000${password}`
    }
    // 兼容尚未重启的后端：旧接口直接返回项目数组，新接口返回 { is_admin, projects }。
    const payload = res && !Array.isArray(res) ? (res as { is_admin?: boolean; projects?: Project[] }) : null
    const all = Array.isArray(payload?.projects) ? payload.projects : (Array.isArray(res) ? res : [])
    const isAdmin = Boolean(payload?.is_admin)
    // 与 web 一致：公司按项目列表顺序去重，项目按所选公司过滤；
    // 普通用户默认自动带出排在最前的项；管理员保持公司与项目为空，按需选择。
    const companyNames = [...new Set(all.map((p) => String(p.company_name || '').trim()).filter(Boolean))]
    loginProjectOptions.value = all
    loginIsAdmin.value = isAdmin
    let company = isAdmin ? '' : String(login.company || '')
    let project = isAdmin ? '' : String(login.project || '')
    if (!isAdmin) {
      if (!company && project) {
        const selected = all.find((p) => String(p.code || '') === project)
        if (selected?.company_name) company = String(selected.company_name).trim()
      }
      if (!company || !companyNames.includes(company)) company = companyNames[0] || ''
      const filtered = company ? all.filter((p) => String(p.company_name || '').trim() === company) : all
      if (!project || !filtered.some((p) => String(p.code || '') === project)) {
        project = filtered.length ? String(filtered[0].code || '') : ''
      }
    }
    login.company = company
    login.project = project
    loginOptionsError.value = false
    loginOptionsMessage.value = all.length
      ? (isAdmin
        ? `已匹配 ${companyNames.length} 家公司 / ${all.length} 个项目，管理员可不选公司和项目`
        : `已匹配 ${companyNames.length} 家公司 / ${all.length} 个项目，已默认带出首项`)
      : '该账号暂无可选项目'
  } catch (err) {
    const badCredentials = isCredentialsError(err)
    login.company = ''
    login.project = ''
    loginProjectOptions.value = []
    loginIsAdmin.value = false
    loginOptionsError.value = badCredentials
    loginOptionsMessage.value = badCredentials ? CREDENTIALS_HINT : `可选项目加载失败：${(err as Error).message}`
  }
}
watch(() => [login.username, login.password], () => {
  if (optionsTimer) clearTimeout(optionsTimer)
  optionsTimer = setTimeout(() => { void loadLoginProjects() }, 300)
})
watch(() => login.company, () => {
  if (loginIsAdmin.value) { login.project = ''; return }
  const list = filteredLoginProjects.value
  if (login.project && list.some((p) => p.code === login.project)) return
  login.project = list.length ? String(list[0].code || '') : ''
})
function onLoginProjectChange(): void {
  if (!loginIsAdmin.value && !login.company && login.project) {
    const selected = loginProjectOptions.value.find((p) => p.code === login.project)
    if (selected?.company_name) login.company = String(selected.company_name).trim()
  }
}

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

const messageError = ref(false)
function handleError(err: unknown, retry?: () => Promise<void>) {
  const e = err as ApiError
  const badCredentials = isCredentialsError(err)
  messageError.value = badCredentials
  message.value = badCredentials ? CREDENTIALS_HINT : (e?.message || '操作失败')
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
  messageError.value = false
  loginOptionsMessage.value = ''
  loginOptionsError.value = false
  sessionConflict.value = false
  try {
    const { data: result, username: resolved } = await withCaseFallback(login.username, login.password,
      (name) => api.login({ ...login, username: name, forceLogout }))
    login.username = resolved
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
      <input v-model="login.username" placeholder="用户编码或姓名" />
      <input v-model="login.password" type="password" placeholder="密码" />
      <select v-model="login.company" :disabled="!credentialsReady">
        <option value="">{{ credentialsReady ? '请选择公司（管理员可不选）' : '输入编码/姓名和密码后选择公司' }}</option>
        <option v-for="name in loginCompanyOptions" :key="name" :value="name">{{ name }}</option>
      </select>
      <select v-model="login.project" :disabled="!credentialsReady" @change="onLoginProjectChange">
        <option value="">{{ credentialsReady ? '请选择项目（管理员可不选）' : '输入编码/姓名和密码后选择项目' }}</option>
        <option v-for="p in filteredLoginProjects" :key="p.code" :value="p.code">{{ p.code }} {{ p.name }}</option>
      </select>
      <p v-if="loginOptionsMessage" class="panel-note" :class="{ 'm2-msg-error': loginOptionsError }">{{ loginOptionsMessage }}</p>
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

    <p v-if="message" class="panel-note" :class="{ 'm2-msg-error': messageError }">{{ message }}</p>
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
.m2-msg-error { color: var(--red, #dc2626); font-weight: 600; }
</style>
