<script setup>
import { computed, h, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAuthStore } from '@/store/auth'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { loginProjects } from '@/api/auth'
import { submitProjectApplication } from '@/api/projectApplications'
import { getRegistrationOptions, registerUser, checkPersonnelDuplicate } from '@/api/registration'
import { getRegistrationTexts } from '@/api/license'

const router = useRouter()
const auth = useAuthStore()
const loading = ref(false)
const formRef = ref()
const form = reactive({ username: '', password: '', company: '', project: '' })
// 未输完账号和密码前，公司与项目下拉不可用；账号密码就绪后才加载可选项。
const credentialsReady = computed(() => Boolean(form.username.trim() && form.password))
const rules = {
  username: [{ required: true, message: '请输入用户编码或姓名', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
}
const projectOptions = ref([])
const isAdminLogin = ref(false)
const companyOptions = computed(() =>
  [...new Set(projectOptions.value.map((p) => p.company_name).filter(Boolean))])
const filteredProjectOptions = computed(() =>
  form.company ? projectOptions.value.filter((p) => p.company_name === form.company) : projectOptions.value)
const registrationTexts = reactive({
  project_registration: '提交后项目档案将标记为“申请中”，管理员审核通过后生效',
  user_registration: '名称、岗位、所属公司、手机号、邮箱、所属项目必填；人员编码由系统自动生成，提交后进入人员档案待审核，通过后生成用户账号',
})
let lastOptionsKey = ''
let optionsTimer = null

onMounted(async () => {
  try {
    Object.assign(registrationTexts, await getRegistrationTexts())
  } catch { /* 使用默认说明，不影响登录页 */ }
})
// 账号密码输入后才加载项目与公司，且只展示该账号有权限的数据。
async function loadProjectOptions() {
  if (!form.username || !form.password) {
    projectOptions.value = []
    form.company = ''
    form.project = ''
    isAdminLogin.value = false
    return
  }
  const key = `${form.username}\u0000${form.password}`
  if (key === lastOptionsKey) return
  lastOptionsKey = key
  try {
    const res = await loginProjects(form.username, form.password)
    // 兼容尚未重启的后端：旧接口直接返回项目数组，新接口返回 { is_admin, projects }。
    const payload = res && !Array.isArray(res) ? res : null
    const list = Array.isArray(payload?.projects) ? payload.projects : (Array.isArray(res) ? res : [])
    const isAdmin = Boolean(payload?.is_admin)
    // 公司按项目列表顺序去重，项目按公司过滤；
    // 普通用户多个公司/项目时默认带出排在最前的项；管理员保持为空，按需选择。
    const companyNames = [...new Set(list.map((p) => String(p.company_name || '').trim()).filter(Boolean))]
    projectOptions.value = list
    isAdminLogin.value = isAdmin
    if (isAdmin) {
      form.company = ''
      form.project = ''
      return
    }
    if (!form.company && form.project) {
      const selected = list.find((p) => p.code === form.project)
      if (selected?.company_name) form.company = String(selected.company_name).trim()
    }
    if (!form.company || !companyOptions.value.includes(form.company)) form.company = companyNames[0] || ''
    if (!form.project || !filteredProjectOptions.value.some((p) => p.code === form.project)) {
      form.project = filteredProjectOptions.value.length ? String(filteredProjectOptions.value[0].code || '') : ''
    }
  } catch {
    projectOptions.value = []
    form.company = ''
    form.project = ''
    isAdminLogin.value = false
  }
}
watch(() => [form.username, form.password], () => {
  clearTimeout(optionsTimer)
  optionsTimer = setTimeout(loadProjectOptions, 300)
})
watch(() => form.company, () => {
  if (isAdminLogin.value) { form.project = ''; return }
  const list = filteredProjectOptions.value
  if (form.project && list.some((p) => p.code === form.project)) return
  form.project = list.length ? String(list[0].code || '') : ''
})

// 演示账号一键填充：仅开发环境提供；生产构建移除，避免公开管理员口令。
// 管理员可不选公司和项目。
const demo = import.meta.env.DEV ? [
  { label: '管理员', u: 'admin', p: 'Admin@2026', project: '' },
  { label: '项目经理', u: 'pm.zhang', p: 'Pm@123456', project: 'DMS-2026' },
  { label: '交付顾问', u: 'chen.yongk', p: 'Chen@2026', project: 'DMS-2026' },
  { label: '开发人员', u: 'chen.chao', p: 'Dev@2026', project: 'DMS-2026' },
  { label: '客户测试', u: 'wenqian', p: 'Test@2026', project: 'DMS-2026' },
] : []
const fill = (d) => {
  form.username = d.u
  form.password = d.p
  form.company = ''
  form.project = d.project || ''
}

async function doLogin(forceLogout = false) {
  await auth.login(form.username, form.password, form.project, form.company, forceLogout)
  // 首次登录由 App.vue 的强制改密弹窗接管，改密成功后再进入首页。
  if (auth.mustChangePassword) return
  ElMessage.success(`欢迎，${auth.user.person || auth.user.username}`)
  router.push('/home')
}

async function submit() {
  await formRef.value.validate()
  loading.value = true
  try {
    await doLogin()
  } catch (err) {
    const detail = err.body?.details
    if (detail?.code !== 'SESSION_CONFLICT') {
      ElMessage.error(String(err?.message || '').includes('用户名或密码错误')
        ? '用户名或密码错误，请重新输入'
        : (err.message || '登录失败'))
    } else {
      const lines = (detail.sessions || []).map((s) =>
        `项目：${s.project || 'ALL'}，登录时间：${new Date(s.login_at).toLocaleString('zh-CN', { hour12: false })}`)
      try {
        await ElMessageBox.confirm(
          `账号 ${form.username} 已在其他位置在线，是否强制下线后继续登录？\n${lines.join('\n')}`,
          '重复登录提示',
          { type: 'warning', confirmButtonText: '强制下线并登录', cancelButtonText: '取消' },
        )
      } catch { return }
      try {
        await doLogin(true)
      } catch (e) {
        ElMessage.error(e.message || '登录失败')
      }
    }
  } finally {
    loading.value = false
  }
}

// ---------- 项目申请（无需登录）：项目信息 → 负责人信息 → 确认提交 ----------
const applyVisible = ref(false)
const applyLoading = ref(false)
const applyStep = ref(0)
const applyFormRef = ref()
const managerFormRef = ref()
const applyForm = reactive({
  name: '', company_name: '', applied_at: '',
  manager_name: '', manager_phone: '', manager_email: '', password: '',
})
const applyRules = {
  name: [{ required: true, message: '请输入项目名称', trigger: 'blur' }],
  company_name: [{ required: true, message: '请输入公司名称', trigger: 'blur' }],
  applied_at: [{ required: true, message: '请选择申请时间', trigger: 'change' }],
}
const managerRules = {
  manager_name: [{ required: true, message: '请输入项目经理', trigger: 'blur' }],
  password: [
    { required: true, message: '请输入登录密码', trigger: 'blur' },
    { min: 6, max: 64, message: '密码须为 6-64 位', trigger: 'blur' },
  ],
  manager_phone: [{ required: true, message: '请输入手机号', trigger: 'blur' }],
  manager_email: [
    { required: true, message: '请输入邮箱', trigger: 'blur' },
    { type: 'email', message: '请输入正确的邮箱地址', trigger: 'blur' },
  ],
}
const localNow = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
// 项目注册时"公司+姓名"重复：询问是否使用已有人员做项目经理。
async function confirmExistingManager(companyName, name) {
  const dup = await checkPersonnelDuplicate(companyName, name)
  if (!dup.exists) return false
  try {
    await ElMessageBox.confirm(
      `姓名「${name}」在人员档案中已存在，是否使用已有人员做项目经理？填写的密码仅用于新建账号，复用已有人员时保留原登录密码。`,
      '姓名已存在',
      { type: 'warning', confirmButtonText: '使用已有人员', cancelButtonText: '修改姓名' },
    )
    return true
  } catch (e) {
    if (e === 'cancel' || e === 'close') {
      ElMessage.warning('不允许使用同名人员，请修改项目经理姓名后继续')
      return null
    }
    throw e
  }
}
function openApply() {
  Object.assign(applyForm, {
    name: '', company_name: '', applied_at: localNow(),
    manager_name: '', manager_phone: '', manager_email: '', password: '',
  })
  applyStep.value = 0
  applyFormRef.value?.clearValidate()
  managerFormRef.value?.clearValidate()
  applyVisible.value = true
}
async function nextApplyStep() {
  const target = applyStep.value === 0 ? applyFormRef.value : managerFormRef.value
  if (target) await target.validate()
  applyStep.value += 1
}
async function submitApply() {
  try {
    const updateExisting = await confirmExistingManager(applyForm.company_name, applyForm.manager_name)
    if (updateExisting === null) {
      applyStep.value = 1
      return
    }
    applyLoading.value = true
    const data = await submitProjectApplication({ ...applyForm, update_existing: updateExisting })
    applyVisible.value = false
    ElMessage.success(`申请已提交，项目编码：${data.code}，项目经理编码：${data.manager_code}`)
  } catch (err) {
    ElMessage.error(err.message || '提交失败')
  } finally {
    applyLoading.value = false
  }
}

// ---------- 用户注册（无需登录） ----------
const registerVisible = ref(false)
const registerLoading = ref(false)
const registerFormRef = ref()
const registerForm = reactive({ name: '', password: '', role: '', company_name: '', group: '', phone: '', email: '', project: '' })
const registerOptions = reactive({ roles: [], projects: [] })
// 所属项目单选：选中项目后自动带出所属公司，可手动修改。
watch(() => registerForm.project, (code) => {
  registerForm.company_name = registerOptions.projects.find((p) => p.code === code)?.company_name || ''
})
const registerRules = {
  name: [{ required: true, message: '请输入名称', trigger: 'blur' }],
  password: [
    { required: true, message: '请输入登录密码', trigger: 'blur' },
    { min: 6, max: 64, message: '密码须为 6-64 位', trigger: 'blur' },
  ],
  role: [{ required: true, message: '请选择岗位', trigger: 'change' }],
  company_name: [{ required: true, message: '请输入所属公司', trigger: 'blur' }],
  phone: [{ required: true, message: '请输入手机号', trigger: 'blur' }],
  email: [
    { required: true, message: '请输入邮箱', trigger: 'blur' },
    { type: 'email', message: '请输入正确的邮箱地址', trigger: 'blur' },
  ],
  project: [{ required: true, message: '请选择所属项目', trigger: 'change' }],
}
async function openRegister() {
  Object.assign(registerForm, { name: '', password: '', role: '', company_name: '', group: '', phone: '', email: '', project: '' })
  registerFormRef.value?.clearValidate()
  registerVisible.value = true
  try {
    const opts = await getRegistrationOptions()
    registerOptions.roles = opts.roles
    registerOptions.projects = opts.projects
  } catch (err) {
    ElMessage.error(err.message || '选项加载失败')
  }
}
async function submitRegister() {
  await registerFormRef.value.validate()
  try {
    registerLoading.value = true
    const { project, ...rest } = registerForm
    const data = await registerUser({ ...rest, projects: [project] })
    registerVisible.value = false
    const lines = [
      h('div', null, `注册编码：${data.code}`),
      h('div', null, `登录账号：${data.username}`),
      h('div', null, '注册信息已同步至人员档案，当前状态为“申请中”。'),
      h('div', null, '登录密码已设置，待账号生成后即可使用。'),
      h('div', { style: 'color:#e6a23c' }, '待项目经理或管理员审核通过后，才会生成用户账号并生效。'),
    ]
    await ElMessageBox.alert(
      h('div', { style: 'line-height:1.8' }, lines),
      '提交成功', { confirmButtonText: '知道了', type: 'success' },
    )
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error(err.message || '注册失败')
  } finally {
    registerLoading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <div class="theme-corner"><ThemeSwitcher /></div>
    <el-card class="login-card">
      <h2>问题跟踪系统</h2>
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" @keyup.enter="submit">
        <el-form-item label="用户编码或姓名" prop="username">
          <el-input v-model="form.username" placeholder="用户编码或姓名" />
        </el-form-item>
        <el-form-item label="密码" prop="password">
          <el-input v-model="form.password" type="password" placeholder="password" show-password />
        </el-form-item>
        <el-form-item label="公司">
          <el-select v-model="form.company" clearable filterable style="width:100%"
            :disabled="!credentialsReady"
            placeholder="输入编码/姓名和密码后选择公司（管理员可不选）">
            <el-option v-for="name in companyOptions" :key="name" :value="name" :label="name" />
          </el-select>
        </el-form-item>
        <el-form-item label="项目">
          <el-select v-model="form.project" clearable filterable style="width:100%"
            :disabled="!credentialsReady"
            placeholder="输入编码/姓名和密码后选择项目（管理员可不选）">
            <el-option v-for="p in filteredProjectOptions" :key="p.code" :value="p.code" :label="`${p.code} ${p.name}`" />
          </el-select>
        </el-form-item>
        <el-button type="primary" style="width:100%" :loading="loading" @click="submit">登 录</el-button>
        <div class="entry-links">
          <el-button link type="primary" @click="openApply">项目申请</el-button>
          <el-button link type="primary" @click="openRegister">用户注册</el-button>
          <el-button link type="primary" tag="a" href="/m/" target="_blank" rel="noopener">手机端</el-button>
        </div>
      </el-form>
      <div class="demo" v-if="demo.length">
        <span>演示账号：</span>
        <el-button v-for="d in demo" :key="d.u" size="small" link type="primary" @click="fill(d)">
          {{ d.label }}
        </el-button>
      </div>
    </el-card>

    <el-dialog v-model="applyVisible" title="项目申请" width="540px" destroy-on-close>
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
        :title="registrationTexts.project_registration" />
      <el-steps class="apply-steps" :active="applyStep" align-center simple finish-status="success" style="margin-bottom:16px">
        <el-step title="项目信息" />
        <el-step title="负责人信息" />
        <el-step title="确认提交" />
      </el-steps>

      <el-form v-if="applyStep === 0" ref="applyFormRef" :model="applyForm" :rules="applyRules" label-width="90px">
        <el-form-item label="项目编码">
          <el-input :model-value="'提交后按系统编码规则自动生成'" disabled />
        </el-form-item>
        <el-form-item label="项目名称" prop="name">
          <el-input v-model="applyForm.name" maxlength="128" placeholder="请输入项目名称" />
        </el-form-item>
        <el-form-item label="公司名称" prop="company_name">
          <el-input v-model="applyForm.company_name" maxlength="128" placeholder="请输入公司名称" />
        </el-form-item>
        <el-form-item label="申请时间" prop="applied_at">
          <el-date-picker v-model="applyForm.applied_at" type="datetime" style="width:100%"
            format="YYYY-MM-DD HH:mm:ss" value-format="YYYY-MM-DDTHH:mm:ss" placeholder="选择申请时间" />
        </el-form-item>
      </el-form>

      <el-form v-else-if="applyStep === 1" ref="managerFormRef" :model="applyForm" :rules="managerRules" label-width="90px">
        <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
          title="请填写项目负责人信息，人员编码由系统自动生成" />
        <el-form-item label="项目经理" prop="manager_name">
          <el-input v-model="applyForm.manager_name" maxlength="64" placeholder="请输入项目经理姓名" />
        </el-form-item>
        <el-form-item label="登录密码" prop="password">
          <el-input v-model="applyForm.password" type="password" maxlength="64" show-password
            placeholder="请输入登录密码（6-64 位）" />
        </el-form-item>
        <el-form-item label="手机号" prop="manager_phone">
          <el-input v-model="applyForm.manager_phone" maxlength="32" placeholder="请输入手机号" />
        </el-form-item>
        <el-form-item label="邮箱" prop="manager_email">
          <el-input v-model="applyForm.manager_email" maxlength="128" placeholder="请输入邮箱" />
        </el-form-item>
      </el-form>

      <el-descriptions v-else :column="1" border size="small">
        <el-descriptions-item label="项目编码">提交后按系统编码规则自动生成</el-descriptions-item>
        <el-descriptions-item label="项目名称">{{ applyForm.name }}</el-descriptions-item>
        <el-descriptions-item label="公司名称">{{ applyForm.company_name }}</el-descriptions-item>
        <el-descriptions-item label="申请时间">{{ applyForm.applied_at }}</el-descriptions-item>
        <el-descriptions-item label="项目经理">{{ applyForm.manager_name }}（编码由系统自动生成）</el-descriptions-item>
        <el-descriptions-item label="登录密码">已设置</el-descriptions-item>
        <el-descriptions-item label="手机号">{{ applyForm.manager_phone }}</el-descriptions-item>
        <el-descriptions-item label="邮箱">{{ applyForm.manager_email }}</el-descriptions-item>
      </el-descriptions>

      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button v-if="applyStep > 0" @click="applyStep--">上一步</el-button>
        <el-button v-if="applyStep < 2" type="primary" @click="nextApplyStep">下一步</el-button>
        <el-button v-else type="primary" :loading="applyLoading" @click="submitApply">提交</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="registerVisible" title="用户注册" width="480px" destroy-on-close>
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
        :title="registrationTexts.user_registration" />
      <el-form ref="registerFormRef" :model="registerForm" :rules="registerRules" label-width="90px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="registerForm.name" maxlength="64" placeholder="请输入姓名" />
        </el-form-item>
        <el-form-item label="登录密码" prop="password">
          <el-input v-model="registerForm.password" type="password" maxlength="64" show-password
            placeholder="请输入登录密码（6-64 位）" />
        </el-form-item>
        <el-form-item label="岗位" prop="role">
          <el-select v-model="registerForm.role" placeholder="请选择岗位" style="width:100%">
            <el-option v-for="r in registerOptions.roles" :key="r.code" :value="r.code" :label="r.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="所属项目" prop="project">
          <el-select v-model="registerForm.project" placeholder="请选择所属项目" style="width:100%">
            <el-option v-for="p in registerOptions.projects" :key="p.code" :value="p.code"
              :label="`${p.code} ${p.name}`" />
          </el-select>
        </el-form-item>
        <el-form-item label="所属公司" prop="company_name">
          <el-input v-model="registerForm.company_name" maxlength="128" placeholder="根据所选项目自动带出，可修改" />
        </el-form-item>
        <el-form-item label="所属组">
          <el-input v-model="registerForm.group" maxlength="64" placeholder="选填" />
        </el-form-item>
        <el-form-item label="手机号" prop="phone">
          <el-input v-model="registerForm.phone" maxlength="32" placeholder="请输入手机号" />
        </el-form-item>
        <el-form-item label="邮箱" prop="email">
          <el-input v-model="registerForm.email" maxlength="128" placeholder="请输入邮箱" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="registerVisible = false">取消</el-button>
        <el-button type="primary" :loading="registerLoading" @click="submitRegister">注册</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.login-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; position: relative; }
.theme-corner { position: absolute; top: 18px; right: 22px; }
.login-card { width: 380px; }
.login-card h2 { margin: 4px 0 16px; text-align: center; }
.entry-links { display: flex; justify-content: space-between; margin-top: 8px; }
.demo { margin-top: 14px; font-size: 12px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 2px; align-items: center; }
.apply-steps :deep(.el-step__title) { white-space: nowrap; }
</style>
