<script setup lang="ts">
// 用户与权限（手机端）：8 个页签，横向滚动 + 卡片/折叠面板，复杂矩阵与 JSON 用 textarea 编辑。
// mock 下 API 返回空数组/空对象，各页签均给出友好空态；所有操作 try/catch + 提示。
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { extendedApi } from '../../core/api'
import { platform } from '../../platform'
import type { DictRecord } from '../../core/dto'

type TabKey = 'users' | 'roles' | 'permissions' | 'role-perms' | 'action-perms'
  | 'alerts' | 'settings' | 'user-monitor'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'users', label: '用户管理' },
  { key: 'roles', label: '角色' },
  { key: 'permissions', label: '权限位' },
  { key: 'role-perms', label: '角色权限' },
  { key: 'action-perms', label: '按钮权限' },
  { key: 'alerts', label: '预警规则' },
  { key: 'settings', label: '系统设置' },
  { key: 'user-monitor', label: '用户监控' },
]
const SETTING_KEYS = [
  'issue-export-limit', 'plan-export-limit', 'report-export-limit',
  'default-user-password', 'code-rules', 'todo-due-days', 'todo-statuses', 'idle-timeout',
]
const ALERT_MODULES = ['issue', 'plan']

const activeTab = ref<TabKey>('users')
const loading = ref(false)
const message = ref('')

function note(text: string): void {
  message.value = text
  platform.notify(text)
}
function fail(prefix: string, e: unknown): void {
  note(`${prefix}失败：${e instanceof Error ? e.message : String(e)}`)
}
function text(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (Array.isArray(v)) return v.map(text).join('、')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
function pretty(v: unknown): string {
  try { return JSON.stringify(v ?? {}, null, 2) } catch { return '{}' }
}
function parseJson(raw: string, label: string): DictRecord | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      note(`${label}须为 JSON 对象`)
      return null
    }
    return parsed as DictRecord
  } catch {
    note(`${label}不是合法 JSON`)
    return null
  }
}
function jsonKeys(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.keys(parsed as Record<string, unknown>).slice(0, 24)
    }
  } catch { /* JSON 尚未填写完成时忽略 */ }
  return []
}
function splitList(raw: string): string[] {
  return String(raw || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)
}
function rowId(row: DictRecord): string | number {
  return row.id ?? row.code ?? row.key ?? row.username ?? ''
}

// ---------- 1. 用户管理 ----------
const users = ref<DictRecord[]>([])
const userFormOpen = ref(false)
const userEditId = ref<string | number | null>(null)
const userForm = reactive({ username: '', person: '', role: '', projects: '', password: '' })
async function loadUsers(): Promise<void> {
  loading.value = true
  try { users.value = ((await extendedApi.listUsers()) ?? []) as DictRecord[] }
  catch (e) { fail('用户加载失败', e) }
  finally { loading.value = false }
}
function openUser(row?: DictRecord): void {
  userEditId.value = row ? rowId(row) : null
  userForm.username = row ? text(row.username) : ''
  userForm.person = row ? text(row.person) : ''
  userForm.role = row ? text(row.role ?? row.role_code) : ''
  userForm.projects = row ? text(row.projects) : ''
  userForm.password = ''
  userFormOpen.value = true
}
async function saveUser(): Promise<void> {
  if (!userForm.username.trim()) { note('用户名必填'); return }
  if (!userForm.role.trim()) { note('角色必填'); return }
  const payload: DictRecord = {
    username: userForm.username.trim(),
    person: userForm.person.trim(),
    role: userForm.role.trim(),
    projects: splitList(userForm.projects),
  }
  if (userForm.password) payload.password = userForm.password
  try {
    if (userEditId.value !== null) await extendedApi.updateUser(userEditId.value, payload)
    else await extendedApi.createUser(payload)
    note('用户已保存')
    userFormOpen.value = false
    await loadUsers()
  } catch (e) {
    fail('保存失败', e)
  }
}
async function removeUser(row: DictRecord): Promise<void> {
  const id = rowId(row)
  if (!id) { note('缺少标识，无法删除'); return }
  try {
    await extendedApi.deleteUser(id)
    note('用户已删除')
    await loadUsers()
  } catch (e) {
    fail('删除失败', e)
  }
}
const resetTarget = ref<DictRecord | null>(null)
const resetPasswordText = ref('')
async function resetPassword(): Promise<void> {
  const row = resetTarget.value
  if (!row) return
  if (resetPasswordText.value.length < 6) { note('新密码至少 6 位'); return }
  try {
    await extendedApi.resetUserPassword(rowId(row), { password: resetPasswordText.value })
    note(`${text(row.username) || '用户'} 密码已重置`)
    resetTarget.value = null
    resetPasswordText.value = ''
  } catch (e) {
    fail('重置密码失败', e)
  }
}

// ---------- 2. 角色（字典档案） ----------
const roles = ref<DictRecord[]>([])
const roleFormOpen = ref(false)
const roleEditKey = ref<string | number | null>(null)
const roleForm = reactive({ key: '', value: '', label: '' })
async function loadRoles(): Promise<void> {
  try { roles.value = ((await extendedApi.listDict('roles')) ?? []) as DictRecord[] }
  catch (e) { fail('角色加载失败', e) }
}
function openRole(row?: DictRecord): void {
  roleEditKey.value = row ? (row.key ?? row.id ?? null) : null
  roleForm.key = row ? text(row.key ?? row.code) : ''
  roleForm.value = row ? text(row.value) : ''
  roleForm.label = row ? text(row.label ?? row.name) : ''
  roleFormOpen.value = true
}
async function saveRole(): Promise<void> {
  if (!roleForm.key.trim()) { note('角色编码必填'); return }
  const payload: DictRecord = { key: roleForm.key.trim(), value: roleForm.value.trim(), label: roleForm.label.trim() }
  try {
    if (roleEditKey.value !== null) await extendedApi.updateDict('roles', roleEditKey.value, payload)
    else await extendedApi.createDict('roles', payload)
    note('角色已保存')
    roleFormOpen.value = false
    await loadRoles()
  } catch (e) {
    fail('保存失败', e)
  }
}
async function removeRole(row: DictRecord): Promise<void> {
  const key = row.key ?? row.id ?? row.code
  if (key === undefined || key === null) { note('缺少标识，无法删除'); return }
  try {
    await extendedApi.deleteDict('roles', key)
    note('角色已删除')
    await loadRoles()
  } catch (e) {
    fail('删除失败', e)
  }
}
function roleOptions(): string[] {
  const opts = roles.value.map((r) => text(r.code ?? r.key ?? r.name)).filter(Boolean)
  return opts.length ? opts : ['admin', 'manager', 'user']
}

// ---------- 3. 权限位 ----------
const permissions = ref<DictRecord[]>([])
async function loadPermissions(): Promise<void> {
  loading.value = true
  try { permissions.value = ((await extendedApi.listPermissions()) ?? []) as DictRecord[] }
  catch (e) { fail('权限位加载失败', e) }
  finally { loading.value = false }
}
async function toggleNoAssign(row: DictRecord): Promise<void> {
  const code = String(row.code ?? '')
  if (!code) { note('权限编码为空，无法修改'); return }
  const next = !row.no_assign
  try {
    await extendedApi.updatePermission(code, { code, no_assign: next })
    row.no_assign = next
    note(next ? `${code} 已设为禁止分配` : `${code} 已允许分配`)
  } catch (e) {
    fail('修改失败', e)
  }
}

// ---------- 4/5. 角色权限与按钮权限（JSON 编辑 + chip 概览） ----------
const permRole = ref('')
const rolePermText = ref('{}')
const actionRole = ref('')
const actionPermText = ref('{}')
async function loadRolePerms(): Promise<void> {
  if (!permRole.value) { rolePermText.value = '{}'; return }
  try {
    rolePermText.value = pretty(await extendedApi.rolePerms(permRole.value) ?? {})
  } catch (e) {
    fail('角色权限加载失败', e)
  }
}
async function saveRolePerms(): Promise<void> {
  if (!permRole.value) { note('请先选择角色'); return }
  const body = parseJson(rolePermText.value, '角色权限')
  if (!body) return
  try {
    await extendedApi.saveRolePerms({ ...body, role: permRole.value })
    note('角色权限已保存')
  } catch (e) {
    fail('保存失败', e)
  }
}
async function loadActionPerms(): Promise<void> {
  if (!actionRole.value) { actionPermText.value = '{}'; return }
  try {
    actionPermText.value = pretty(await extendedApi.roleActionPerms(actionRole.value) ?? {})
  } catch (e) {
    fail('按钮权限加载失败', e)
  }
}
async function saveActionPerms(): Promise<void> {
  if (!actionRole.value) { note('请先选择角色'); return }
  const body = parseJson(actionPermText.value, '按钮权限')
  if (!body) return
  try {
    await extendedApi.saveRoleActionPerms({ ...body, role: actionRole.value })
    note('按钮权限已保存')
  } catch (e) {
    fail('保存失败', e)
  }
}
watch(permRole, () => { void loadRolePerms() })
watch(actionRole, () => { void loadActionPerms() })

// ---------- 6. 预警规则 ----------
const alertModule = ref('issue')
const alertOptions = ref<DictRecord[]>([])
const alertRules = ref<DictRecord[]>([])
const alertFormOpen = ref(false)
const alertEditId = ref<string | number | null>(null)
const alertForm = reactive({ key: '', label: '', days: '', enabled: true, projects: '' })
async function loadAlertOptions(): Promise<void> {
  try { alertOptions.value = ((await extendedApi.alertRuleOptions(alertModule.value)) ?? []) as DictRecord[] }
  catch (e) { fail('预警选项加载失败', e) }
}
async function loadAlerts(): Promise<void> {
  loading.value = true
  try { alertRules.value = ((await extendedApi.listAlertRules({ module: alertModule.value })) ?? []) as DictRecord[] }
  catch (e) { fail('预警规则加载失败', e) }
  finally { loading.value = false }
}
function onAlertModuleChange(): void {
  void loadAlertOptions()
  void loadAlerts()
}
function openAlert(row?: DictRecord): void {
  alertEditId.value = row ? (row.id ?? null) : null
  alertForm.key = row ? text(row.key) : ''
  alertForm.label = row ? text(row.label) : ''
  alertForm.days = row ? text(row.days ?? '') : ''
  alertForm.enabled = row ? row.enabled !== false : true
  alertForm.projects = row ? text(row.projects) : ''
  alertFormOpen.value = true
}
async function saveAlert(): Promise<void> {
  if (!alertForm.key.trim()) { note('预警字段必填'); return }
  const payload: DictRecord = {
    key: alertForm.key.trim(),
    label: alertForm.label.trim(),
    enabled: alertForm.enabled,
    days: alertForm.days === '' ? null : Number(alertForm.days),
    projects: splitList(alertForm.projects),
  }
  try {
    if (alertEditId.value !== null) await extendedApi.updateAlertRule(alertEditId.value, payload)
    else await extendedApi.createAlertRule(payload)
    note('预警规则已保存')
    alertFormOpen.value = false
    await loadAlerts()
  } catch (e) {
    fail('保存失败', e)
  }
}
async function removeAlert(row: DictRecord): Promise<void> {
  const id = row.id ?? row.code
  if (id === undefined || id === null) { note('缺少标识，无法删除'); return }
  try {
    await extendedApi.deleteAlertRule(id)
    note('预警规则已删除')
    await loadAlerts()
  } catch (e) {
    fail('删除失败', e)
  }
}

// ---------- 7. 系统设置 ----------
const settingKey = ref(SETTING_KEYS[0])
const settingText = ref('{}')
async function loadSetting(): Promise<void> {
  try { settingText.value = pretty(await extendedApi.getSetting(settingKey.value) ?? {}) }
  catch (e) { fail('系统设置加载失败', e) }
}
async function saveSetting(): Promise<void> {
  const body = parseJson(settingText.value, '系统设置')
  if (!body) return
  try {
    await extendedApi.saveSetting(settingKey.value, body)
    note(`${settingKey.value} 设置已保存`)
    await loadSetting()
  } catch (e) {
    fail('保存失败', e)
  }
}
watch(settingKey, () => { void loadSetting() })

// ---------- 8. 用户监控 ----------
const monitor = ref<DictRecord | null>(null)
const sessions = computed<DictRecord[]>(() => {
  const m = monitor.value
  if (!m) return []
  for (const key of ['sessions', 'online', 'online_users', 'onlineSessions', 'users']) {
    const v = m[key]
    if (Array.isArray(v)) return v as DictRecord[]
  }
  return []
})
async function loadMonitor(): Promise<void> {
  try { monitor.value = ((await extendedApi.monitorStatus()) ?? {}) as DictRecord }
  catch (e) { fail('监控数据加载失败', e) }
}
async function kickSession(row: DictRecord): Promise<void> {
  const id = row.id ?? row.session_id ?? row.username
  if (id === undefined || id === null) { note('会话缺少标识'); return }
  try {
    await extendedApi.kickSession(id as string | number)
    note(`${text(row.username) || '用户'} 已强制下线`)
    await loadMonitor()
  } catch (e) {
    fail('强制下线失败', e)
  }
}
// ---------- 页签切换：按页签加载对应数据 ----------
function loadActive(): void {
  const tab = activeTab.value
  if (tab === 'users') void loadUsers()
  else if (tab === 'roles') void loadRoles()
  else if (tab === 'permissions') void loadPermissions()
  else if (tab === 'role-perms') void loadRoles().then(() => loadRolePerms())
  else if (tab === 'action-perms') void loadRoles().then(() => loadActionPerms())
  else if (tab === 'alerts') { void loadAlertOptions(); void loadAlerts() }
  else if (tab === 'settings') void loadSetting()
  else if (tab === 'user-monitor') void loadMonitor()
}
watch(activeTab, loadActive)
onMounted(loadActive)
</script>

<template>
  <div class="m9-panel">
    <div class="panel-title">用户与权限</div>
    <p class="panel-note m2-msg">{{ message }}</p>

    <!-- 8 个页签：横向滚动 -->
    <div class="m9-tabs m9-scroll-x">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="m9-tab"
        :class="{ 'm9-tab--active': activeTab === t.key }"
        @click="activeTab = t.key"
      >{{ t.label }}</button>
    </div>

    <p v-if="loading" class="m2-empty">加载中…</p>

    <!-- 1. 用户管理 -->
    <template v-if="activeTab === 'users'">
      <div class="m9-toolbar">
        <button class="m9-primary" @click="openUser()">新增用户</button>
        <button @click="loadUsers">刷新</button>
      </div>
      <div v-if="userFormOpen" class="m9-inline m2-detail">
        <div class="m9-sub-title">{{ userEditId === null ? '新增' : '编辑' }}用户</div>
        <label>用户名<input v-model="userForm.username" placeholder="请输入用户名" /></label>
        <label>姓名<input v-model="userForm.person" placeholder="关联人员姓名" /></label>
        <label>角色<input v-model="userForm.role" placeholder="请输入角色编码" /></label>
        <label>所属项目<input v-model="userForm.projects" placeholder="多个项目用逗号分隔" /></label>
        <label>密码<input v-model="userForm.password" type="password" placeholder="新增时必填，编辑时留空不修改" /></label>
        <div class="m2-actions">
          <button class="m9-primary" @click="saveUser">保存</button>
          <button @click="userFormOpen = false">取消</button>
        </div>
      </div>
      <div v-if="resetTarget" class="m9-inline m2-detail">
        <div class="m9-sub-title">重置密码：{{ text(resetTarget.username) }}</div>
        <label>新密码<input v-model="resetPasswordText" type="password" placeholder="至少 6 位" /></label>
        <div class="m2-actions">
          <button class="m9-primary" @click="resetPassword">确认重置</button>
          <button @click="resetTarget = null">取消</button>
        </div>
      </div>
      <p v-if="!users.length" class="m2-empty">暂无用户（演示数据为空）。</p>
      <div v-for="(row, i) in users" :key="text(rowId(row) || i)" class="m9-card">
        <div class="m9-card-head">
          <b>{{ text(row.username) || '未命名用户' }}</b>
          <span class="chip">{{ text(row.person) || '—' }}</span>
        </div>
        <div class="m9-kvs">
          <span class="m9-kv">角色：{{ text(row.role ?? row.role_code) || '—' }}</span>
          <span class="m9-kv">项目：{{ text(row.projects) || '—' }}</span>
        </div>
        <div class="m2-actions">
          <button @click="openUser(row)">编辑</button>
          <button @click="resetTarget = row; resetPasswordText = ''">重置密码</button>
          <button class="m9-danger" @click="removeUser(row)">删除</button>
        </div>
      </div>
    </template>

    <!-- 2. 角色 -->
    <template v-else-if="activeTab === 'roles'">
      <div class="m9-toolbar">
        <button class="m9-primary" @click="openRole()">新增角色</button>
        <button @click="loadRoles">刷新</button>
      </div>
      <div v-if="roleFormOpen" class="m9-inline m2-detail">
        <div class="m9-sub-title">{{ roleEditKey === null ? '新增' : '编辑' }}角色</div>
        <label>编码<input v-model="roleForm.key" placeholder="请输入角色编码" /></label>
        <label>值<input v-model="roleForm.value" placeholder="选填" /></label>
        <label>名称<input v-model="roleForm.label" placeholder="请输入角色名称" /></label>
        <div class="m2-actions">
          <button class="m9-primary" @click="saveRole">保存</button>
          <button @click="roleFormOpen = false">取消</button>
        </div>
      </div>
      <p v-if="!roles.length" class="m2-empty">暂无角色（演示数据为空）。</p>
      <div v-for="(row, i) in roles" :key="text(row.key ?? row.id ?? i)" class="m9-card">
        <div class="m9-card-head"><b>{{ text(row.label ?? row.name ?? row.key) || '未命名角色' }}</b></div>
        <div class="m9-kvs"><span class="m9-kv">编码：{{ text(row.key ?? row.code ?? '—') }}</span></div>
        <div class="m2-actions">
          <button @click="openRole(row)">编辑</button>
          <button class="m9-danger" @click="removeRole(row)">删除</button>
        </div>
      </div>
    </template>

    <!-- 3. 权限位 -->
    <template v-else-if="activeTab === 'permissions'">
      <div class="m9-toolbar"><button @click="loadPermissions">刷新</button></div>
      <p class="panel-note">勾选表示「禁止分配」；切换后立即保存到后端。</p>
      <p v-if="!permissions.length" class="m2-empty">暂无权限位（演示数据为空）。</p>
      <div v-for="(row, i) in permissions" :key="text(row.code ?? i)" class="m9-card">
        <div class="m9-card-head">
          <b>{{ text(row.name ?? row.label ?? row.code) || '未命名权限' }}</b>
          <span class="chip">{{ text(row.code) }}</span>
        </div>
        <label class="m9-check"><input type="checkbox" :checked="!!row.no_assign" @change="toggleNoAssign(row)" /> 禁止分配</label>
      </div>
    </template>

    <!-- 4. 角色权限 -->
    <template v-else-if="activeTab === 'role-perms'">
      <div class="m9-toolbar m9-filters">
        <label>角色
          <select v-model="permRole">
            <option value="">请选择</option>
            <option v-for="r in roleOptions()" :key="r" :value="r">{{ r }}</option>
          </select>
        </label>
        <button @click="loadRolePerms">重新加载</button>
      </div>
      <p class="panel-note">权限较多时请用下方 JSON 编辑；上方 chip 为配置键概览。</p>
      <div class="m9-chips">
        <span v-for="k in jsonKeys(rolePermText)" :key="k" class="chip">{{ k }}</span>
        <span v-if="!jsonKeys(rolePermText).length" class="m9-kv">暂无配置项</span>
      </div>
      <div class="m9-inline m2-detail">
        <textarea v-model="rolePermText" class="m9-json" rows="10" placeholder="请输入 JSON 对象"></textarea>
        <div class="m2-actions"><button class="m9-primary" @click="saveRolePerms">保存角色权限</button></div>
      </div>
    </template>

    <!-- 5. 按钮权限 -->
    <template v-else-if="activeTab === 'action-perms'">
      <div class="m9-toolbar m9-filters">
        <label>角色
          <select v-model="actionRole">
            <option value="">请选择</option>
            <option v-for="r in roleOptions()" :key="r" :value="r">{{ r }}</option>
          </select>
        </label>
        <button @click="loadActionPerms">重新加载</button>
      </div>
      <div class="m9-chips">
        <span v-for="k in jsonKeys(actionPermText)" :key="k" class="chip">{{ k }}</span>
        <span v-if="!jsonKeys(actionPermText).length" class="m9-kv">暂无配置项</span>
      </div>
      <div class="m9-inline m2-detail">
        <textarea v-model="actionPermText" class="m9-json" rows="10" placeholder="请输入 JSON 对象"></textarea>
        <div class="m2-actions"><button class="m9-primary" @click="saveActionPerms">保存按钮权限</button></div>
      </div>
    </template>

    <!-- 6. 预警规则 -->
    <template v-else-if="activeTab === 'alerts'">
      <div class="m9-toolbar m9-filters">
        <label>单据类型
          <select v-model="alertModule" @change="onAlertModuleChange">
            <option v-for="m in ALERT_MODULES" :key="m" :value="m">{{ m === 'issue' ? '问题跟踪' : '项目计划' }}</option>
          </select>
        </label>
        <button class="m9-primary" @click="openAlert()">新增规则</button>
      </div>
      <div class="m9-chips">
        <span v-for="(o, i) in alertOptions" :key="text(o.key ?? i)" class="chip">{{ text(o.label ?? o.name ?? o.key) }}</span>
        <span v-if="!alertOptions.length" class="m9-kv">当前类型无可选预警字段</span>
      </div>
      <div v-if="alertFormOpen" class="m9-inline m2-detail">
        <div class="m9-sub-title">{{ alertEditId === null ? '新增' : '编辑' }}预警规则</div>
        <label>预警字段<input v-model="alertForm.key" placeholder="请输入字段键" /></label>
        <label>显示名<input v-model="alertForm.label" placeholder="选填" /></label>
        <label>提前天数<input v-model="alertForm.days" type="number" placeholder="选填" /></label>
        <label>适用项目<input v-model="alertForm.projects" placeholder="多个项目用逗号分隔" /></label>
        <label class="m9-check"><input v-model="alertForm.enabled" type="checkbox" /> 启用</label>
        <div class="m2-actions">
          <button class="m9-primary" @click="saveAlert">保存</button>
          <button @click="alertFormOpen = false">取消</button>
        </div>
      </div>
      <p v-if="!alertRules.length" class="m2-empty">暂无预警规则（演示数据为空）。</p>
      <div v-for="(row, i) in alertRules" :key="text(row.id ?? i)" class="m9-card">
        <div class="m9-card-head">
          <b>{{ text(row.label ?? row.key) || '未命名规则' }}</b>
          <span class="chip">{{ text(row.key) }}</span>
        </div>
        <div class="m9-kvs">
          <span class="m9-kv">提前天数：{{ text(row.days ?? '—') }}</span>
          <span class="m9-kv">项目：{{ text(row.projects) || '—' }}</span>
          <span class="m9-kv">状态：{{ row.enabled === false ? '停用' : '启用' }}</span>
        </div>
        <div class="m2-actions">
          <button @click="openAlert(row)">编辑</button>
          <button class="m9-danger" @click="removeAlert(row)">删除</button>
        </div>
      </div>
    </template>

    <!-- 7. 系统设置 -->
    <template v-else-if="activeTab === 'settings'">
      <div class="m9-toolbar m9-filters">
        <label>设置项
          <select v-model="settingKey">
            <option v-for="k in SETTING_KEYS" :key="k" :value="k">{{ k }}</option>
          </select>
        </label>
        <button @click="loadSetting">重新加载</button>
      </div>
      <div class="m9-inline m2-detail">
        <div class="m9-sub-title">{{ settingKey }}（JSON 编辑）</div>
        <textarea v-model="settingText" class="m9-json" rows="10" placeholder="请输入 JSON 对象"></textarea>
        <div class="m2-actions"><button class="m9-primary" @click="saveSetting">保存设置</button></div>
      </div>
    </template>

    <!-- 8. 用户监控 -->
    <template v-else-if="activeTab === 'user-monitor'">
      <div class="m9-toolbar"><button @click="loadMonitor">刷新</button></div>
      <p v-if="!sessions.length" class="m2-empty">暂无在线会话（演示数据为空）。</p>
      <div v-for="(row, i) in sessions" :key="text(row.id ?? i)" class="m9-card">
        <div class="m9-card-head">
          <b>{{ text(row.username ?? row.user) || `会话 ${i + 1}` }}</b>
          <span class="chip">{{ text(row.ip ?? row.address) || 'IP 未知' }}</span>
        </div>
        <div class="m9-kvs"><span class="m9-kv">登录时间：{{ text(row.login_at ?? row.created_at) || '—' }}</span></div>
        <div class="m2-actions"><button class="m9-danger" @click="kickSession(row)">强制下线</button></div>
      </div>
    </template>

  </div>
</template>

<style scoped>
.m9-panel { width: 100%; }
.m9-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0; }
.m9-filters label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; flex: 1 1 140px; min-width: 0; }
.m9-scroll-x { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.m9-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border, #eef0f3); margin: 8px 0; }
.m9-tab { flex: 0 0 auto; border: 0; background: transparent; padding: 8px 10px; font-size: 13px; color: var(--muted, #6b7280); white-space: nowrap; border-bottom: 2px solid transparent; }
.m9-tab--active { color: var(--accent, #2563eb); border-bottom-color: var(--accent, #2563eb); font-weight: 600; }

.m9-fold { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; margin: 8px 0; background: var(--surface, #fff); }
.m9-fold-title { padding: 8px 10px; font-size: 13px; font-weight: 600; color: var(--text, #374151); cursor: pointer; }
.m9-fold-body { padding: 0 10px 10px; border-top: 1px dashed var(--border, #e5e7eb); }
.m9-sub-title { font-size: 13px; font-weight: 600; margin: 8px 0 6px; }
.m9-inline { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; }
.m9-inline label { font-size: 12px; }
.m9-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }

.m9-card { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; background: var(--surface, #fff); }
.m9-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; margin-bottom: 4px; }
.m9-kvs, .m9-kpis { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 4px 0; }
.m9-kv { font-size: 12px; color: var(--muted, #6b7280); line-height: 1.6; }
.m9-chips { display: flex; flex-wrap: wrap; margin: 6px 0; }
.m9-json { width: 100%; font-size: 12px; font-family: monospace; line-height: 1.5; }
.m9-primary { background: var(--accent, #2563eb); border-color: var(--accent, #2563eb); color: #fff; }
.m9-danger { color: var(--red, #dc2626); }
</style>
