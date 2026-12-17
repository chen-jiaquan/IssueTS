<script setup>
import { ref } from 'vue'

const props = defineProps({
  projects: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'login', 'notify'])

const mode = ref('login')
const step = ref(1)
const showPayload = ref(false)
const form = ref({
  // POST /api/auth/login
  username: 'demo',
  password: 'demo123',
  company: '个人版',
  project: props.projects[0]?.code || '',
  // POST /api/auth/register（registrationRules）
  name: '',
  role: '开发',
  company_name: '个人版',
  phone: '',
  email: '',
  group: '',
  // POST /api/project-applications（projectApplicationRules）
  applyName: '',
  applicant: '',
  manager_name: '',
  manager_phone: '',
  manager_email: '',
})

function switchMode(next) {
  mode.value = next
  step.value = 1
  showPayload.value = false
}

const payload = () => {
  if (mode.value === 'login') {
    return {
      username: form.value.username,
      password: form.value.password,
      project: form.value.project || null,
      company: form.value.company || null,
    }
  }
  if (mode.value === 'register') {
    return {
      name: form.value.name,
      password: form.value.password,
      role: form.value.role,
      company_name: form.value.company_name,
      phone: form.value.phone,
      email: form.value.email,
      group: form.value.group || null,
      projects: form.value.project ? [form.value.project] : [],
    }
  }
  return {
    name: form.value.applyName,
    company_name: form.value.company_name,
    applicant: form.value.applicant || null,
    manager_name: form.value.manager_name,
    manager_phone: form.value.manager_phone,
    manager_email: form.value.manager_email,
    password: form.value.password,
  }
}

function submitLogin() {
  if (!form.value.username || !form.value.password) {
    emit('notify', '请输入账号 username 和密码 password')
    return
  }
  emit('login', payload())
}

function nextStep() {
  if (step.value === 1 && !form.value.applyName) {
    emit('notify', '请填写项目名称 name')
    return
  }
  step.value += 1
}

function submitForm() {
  if (mode.value === 'login') return submitLogin()
  const data = payload()
  if (mode.value === 'register') {
    if (!data.name || !data.phone || !data.email) {
      emit('notify', '注册需填写 name / phone / email')
      return
    }
  } else if (!data.manager_name || !data.manager_phone || !data.manager_email) {
    emit('notify', '项目申请需填写 manager_name / manager_phone / manager_email')
    return
  }
  showPayload.value = true
  const message = mode.value === 'register'
    ? '注册申请已提交：状态为“申请中”，待审核后生成账号'
    : '项目申请已提交：状态为“申请中”，待管理员审核'
  emit('notify', message)
}
</script>

<template>
  <div class="sheet full">
    <div class="sheet-head">
      <h3>{{ mode === 'login' ? '登录 Demo' : mode === 'register' ? '用户注册' : '项目申请' }}</h3>
      <button class="btn icon-btn" @click="emit('close')">×</button>
    </div>

    <div v-if="mode === 'login'">
      <div class="login-hero">
        <div class="login-logo">IT</div>
        <h2>IssueTS 移动端</h2>
        <p>个人主体版 · 四端同源原型</p>
      </div>

      <div class="panel">
        <label class="field">
          <span>账号 username</span>
          <input v-model="form.username" placeholder="用户编码或姓名" />
        </label>
        <label class="field">
          <span>密码 password</span>
          <input v-model="form.password" type="password" placeholder="演示密码 demo123" />
        </label>
        <label class="field">
          <span>公司 company（可选）</span>
          <input v-model="form.company" />
        </label>
        <label class="field">
          <span>登录项目 project</span>
          <select v-model="form.project">
            <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name }}</option>
          </select>
        </label>
        <button class="btn btn-primary btn-block" @click="submitLogin">登录并体验</button>

        <div class="row" style="margin-top: 12px">
          <button class="btn btn-soft grow" @click="switchMode('register')">用户注册</button>
          <button class="btn btn-soft grow" @click="switchMode('apply')">项目申请</button>
          <button class="btn grow" @click="showPayload = !showPayload">提交字段</button>
        </div>
        <pre v-if="showPayload" class="payload">{{ JSON.stringify(payload(), null, 2) }}</pre>
      </div>

      <div class="notice">
        个人版边界：App 端暂不展示微信登录；小程序使用 wx.login 绑定；鸿蒙使用普通华为账号登录；不支持微信支付和长期订阅。
      </div>
    </div>

    <div v-else-if="mode === 'register'">
      <div class="panel">
        <div class="stepper">
          <div class="step active" />
        </div>
        <label class="field">
          <span>姓名 name</span>
          <input v-model="form.name" placeholder="请输入真实姓名" />
        </label>
        <label class="field">
          <span>登录密码 password</span>
          <input v-model="form.password" type="password" placeholder="6-64 位" />
        </label>
        <label class="field">
          <span>手机号 phone</span>
          <input v-model="form.phone" placeholder="用于审核后绑定账号" />
        </label>
        <label class="field">
          <span>邮箱 email</span>
          <input v-model="form.email" type="email" placeholder="name@example.com" />
        </label>
        <label class="field">
          <span>岗位 role</span>
          <select v-model="form.role">
            <option>项目经理</option>
            <option>开发</option>
            <option>测试</option>
            <option>其他</option>
          </select>
        </label>
        <label class="field">
          <span>所属公司 company_name</span>
          <input v-model="form.company_name" />
        </label>
        <label class="field">
          <span>所属组 group（可选）</span>
          <input v-model="form.group" />
        </label>
        <label class="field">
          <span>所属项目 projects（单选）</span>
          <select v-model="form.project">
            <option v-for="p in projects" :key="p.code" :value="p.code">{{ p.name }}</option>
          </select>
        </label>
        <button class="btn btn-primary btn-block" @click="submitForm">提交注册申请</button>
        <button class="btn btn-block" style="margin-top: 10px" @click="switchMode('login')">返回登录</button>
        <pre v-if="showPayload" class="payload">{{ JSON.stringify(payload(), null, 2) }}</pre>
      </div>
    </div>

    <div v-else>
      <div class="panel">
        <div class="stepper">
          <div v-for="n in 2" :key="n" class="step" :class="{ active: n <= step }" />
        </div>

        <template v-if="step === 1">
          <label class="field">
            <span>项目名称 name</span>
            <input v-model="form.applyName" placeholder="例如：IssueTS 移动版" />
          </label>
          <label class="field">
            <span>所属公司 company_name</span>
            <input v-model="form.company_name" />
          </label>
          <button class="btn btn-primary btn-block" @click="nextStep">下一步：负责人信息</button>
        </template>

        <template v-else>
          <label class="field">
            <span>申请人 applicant（可选）</span>
            <input v-model="form.applicant" />
          </label>
          <label class="field">
            <span>项目经理 manager_name</span>
            <input v-model="form.manager_name" placeholder="项目负责人" />
          </label>
          <label class="field">
            <span>手机号 manager_phone</span>
            <input v-model="form.manager_phone" />
          </label>
          <label class="field">
            <span>邮箱 manager_email</span>
            <input v-model="form.manager_email" type="email" />
          </label>
          <label class="field">
            <span>登录密码 password</span>
            <input v-model="form.password" type="password" placeholder="6-64 位" />
          </label>
          <button class="btn btn-primary btn-block" @click="submitForm">确认提交申请</button>
          <button class="btn btn-block" style="margin-top: 10px" @click="step = 1">上一步</button>
          <pre v-if="showPayload" class="payload">{{ JSON.stringify(payload(), null, 2) }}</pre>
        </template>
      </div>
    </div>
  </div>
</template>
