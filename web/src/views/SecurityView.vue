<script setup>
// 用户与权限：用户管理 + 角色/权限位/预警规则 + 角色权限矩阵 + 系统设置 + 系统状态监控
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { View, Hide } from '@element-plus/icons-vue'
import BackHome from '@/components/BackHome.vue'
import BackupPathPicker from '@/components/BackupPathPicker.vue'
import LicenseManager from '@/components/LicenseManager.vue'
import http, { resetImportConfig } from '@/api/http'
import { useAuthStore } from '@/store/auth'
import { SECURITY_TAB_PERM } from '@/permissionMenus'
import {
  listUsers, createUser, updateUser, deleteUser,
  listRoles, listPermissions, updatePermission, getRolePerms, putRolePerms,
  getRoleActionPerms, putRoleActionPerms,
  getIssueExportLimit, putIssueExportLimit, getDefaultUserPassword, putDefaultUserPassword,
  getPlanExportLimit, putPlanExportLimit, getReportExportLimit, putReportExportLimit,
  getExcelImportSettings, putExcelImportSettings,
  getTodoDueDays, putTodoDueDays, getTodoStatuses, putTodoStatuses,
  getCodeRuleFields, getCodeRules, putCodeRules,
} from '@/api/security'
import {
  createRole, updateRole, deleteRole, listAlertRules, listAlertRuleOptions,
  createAlertRule, putAlertRule, deleteAlertRule,
} from '@/api/archives'
import {
  getMonitorStatus, kickOnlineSession, getPortConfig, updatePortConfig,
  getIdleTimeout, updateIdleTimeout,
} from '@/api/monitor'
import {
  getBackupConfig, saveBackupConfig as saveBackupConfigApi, getBackupStats,
  listBackupRecords, runBackup as runBackupApi, restoreBackup as restoreBackupApi,
  restoreBackupFile as restoreBackupFileApi, downloadBackup as downloadBackupApi,
  deleteBackupRecord as deleteBackupRecordApi,
} from '@/api/backup'

const auth = useAuthStore()
const isSystemAdminRole = (code, name) => code === 'R01' || name === '管理员'
const currentIsSystemAdmin = computed(() => isSystemAdminRole(auth.user?.role_code, auth.user?.role))
// 二级菜单权限（一级总权限已移除，统一按页签级权限位判断）。
// 权限一律用 computed：令牌刷新后用户档案会更新，界面权限需随之重算。
const canUsers = computed(() => auth.has(SECURITY_TAB_PERM.users))
const canRoles = computed(() => auth.has(SECURITY_TAB_PERM.roles))
// 权限位菜单按权限位判断；权限位字典的写操作仍由后端限制管理员。
const canPerms = computed(() => auth.has(SECURITY_TAB_PERM.permissions))
const canMatrix = computed(() => auth.has(SECURITY_TAB_PERM.matrix))
const canButtonData = computed(() => auth.has(SECURITY_TAB_PERM.buttonData))
const canUserAndRoleTabs = computed(() => canUsers.value && canRoles.value)
const canUserWrite = computed(() => canUsers.value
  && (currentIsSystemAdmin.value || auth.has('USER_MANAGE') || canUserAndRoleTabs.value))
const canRoleWrite = computed(() => canRoles.value
  && (currentIsSystemAdmin.value || auth.has('ROLE_MANAGE') || canUserAndRoleTabs.value))
const canManagePermissionData = computed(() => currentIsSystemAdmin.value
  || auth.has('PERMISSION_MANAGE')
  || (canButtonData.value && canMatrix.value))
const canMatrixWrite = computed(() => canMatrix.value && canManagePermissionData.value)
const canButtonWrite = computed(() => canButtonData.value && canManagePermissionData.value)
const canPermWrite = computed(() => canPerms.value && currentIsSystemAdmin.value
  && auth.has('PERMISSION_MANAGE'))
const canAlerts = computed(() => auth.has(SECURITY_TAB_PERM.alerts))
const canAlertWrite = computed(() => auth.has('DASH_ALERT'))
const canSettings = computed(() => auth.has(SECURITY_TAB_PERM.settings))
// 用户监控按权限位开放，非管理员也可查看在线用户并强制下线；系统状态监控仍限系统管理员。
const canUserMonitor = computed(() => auth.has(SECURITY_TAB_PERM.userMonitor))
const canSystemMonitor = computed(() => auth.has(SECURITY_TAB_PERM.systemMonitor) && currentIsSystemAdmin.value)
const canBackup = computed(() => auth.has(SECURITY_TAB_PERM.backup) && currentIsSystemAdmin.value)
const canLicense = computed(() => auth.has(SECURITY_TAB_PERM.license) && currentIsSystemAdmin.value)
const canMonitor = computed(() => canUserMonitor.value || canSystemMonitor.value)
const canSecurity = computed(() => canUsers.value || canMatrix.value || canButtonData.value
  || canSettings.value || canMonitor.value || canBackup.value || canLicense.value)
const canArchive = computed(() => canRoles.value || canPerms.value || canButtonData.value)
const canAlert = canAlerts
const tab = ref(canUsers.value ? 'users' : canRoles.value ? 'roles' : canPerms.value ? 'permissions'
  : canMatrix.value ? 'matrix' : canButtonData.value ? 'button-data' : canAlerts.value ? 'alerts'
    : canUserMonitor.value ? 'user-monitor' : canSettings.value ? 'settings' : canMonitor.value ? 'monitor'
      : canBackup.value ? 'backup' : canLicense.value ? 'license' : 'users')

// ---------- 基础数据 ----------
const users = ref([])
const allUsers = ref([])
const roles = ref([])
const perms = ref([])
const alertRules = ref([])
const alertRuleOptions = ref([])
const alertModule = ref('issue')
const alertProjectFilter = ref([])
const alertDialog = ref(false)
const alertFormRef = ref()
const alertSaving = ref(false)
const alertForm = reactive({ key: '', label: '', enabled: true, days: null, projects: [] })
const projects = ref([])
const personnelOptions = ref([]) // { value: personnel_code, label: 姓名 }
const matrix = reactive({}) // role_code -> Set(perm_code)
const savingRole = ref('')
const matrixCopyDialog = ref(false)
const matrixCopyTargets = ref([])
const matrixCopySaving = ref(false)
const loading = ref(false)

const monitor = ref(null)
const monitorLoading = ref(false)
const monitorAutoRefresh = ref(true)
const monitorUpdatedAt = ref('')
const monitorCompanyFilter = ref([])
const portConfig = ref({
  server: { appPort: 3000, listenAddress: '0.0.0.0', env: 'development' },
  database: { host: 'localhost', port: 5432, name: 'issue_tracker', user: 'issue', poolMax: 20, passwordConfigured: false },
  redis: { enabled: false, host: 'localhost', port: 6379, passwordConfigured: false },
  envFile: '.env',
  restartRequired: true,
})
const portSaving = ref(false)
const idleTimeout = ref({ minutes: 30 })
const idleSaving = ref(false)
let monitorTimer = null

const backupLoading = ref(false)
const backupSaving = ref(false)
const backupRunning = ref(false)
const backupDeletingId = ref(null)
const backupConfig = reactive({
  enabled: false, frequency: 'daily', hour: 2, minute: 0, interval_hours: 24,
  scope: 'all', projects: [], backup_dir: '', retention_days: 30,
  last_run_at: null, next_run_at: null, last_status: null,
})
const backupManual = reactive({ scope: 'all', projects: [], backup_dir: '' })
const backupRecords = ref([])
const backupStats = ref({ total: 0, success: 0, failed: 0, auto_count: 0, manual_count: 0, total_bytes: 0 })
const restoreFilePath = ref('')
const pathPickerVisible = ref(false)
const pathPickerMode = ref('dir')
const pathPickerInitial = ref('')
const pathPickerTarget = ref('')
const pathPickerTitle = computed(() => (pathPickerMode.value === 'file' ? '选择备份文件' : '选择备份目录'))

const usersProjectFilter = ref([])
const rolesProjectFilter = ref([])
const matrixTargetProject = ref('') // 必须先选项目，再选角色授权
const matrixTargetRoles = ref([])
const settingsProjectFilter = ref([])

const visibleProjects = () => projects.value.filter((p) => p.enabled !== false && (!auth.scope || auth.scope.includes(p.code)))
const projectOptions = computed(() => visibleProjects().map((p) => ({ value: p.code, label: `${p.code} ${p.name}` })))
const projectSelectOptions = computed(() => [
  ...(currentIsSystemAdmin.value ? [{ value: 'ALL', label: '全部项目（ALL）' }] : []),
  ...projectOptions.value,
])
const backupProjectOptions = computed(() => projectOptions.value)
const monitorCompanyOptions = computed(() => {
  const names = visibleProjects()
    .map((p) => String(p.company_name ?? '').trim())
    .filter(Boolean)
  return [...new Set(names)].sort().map((name) => ({ value: name, label: name }))
})
// 用户监控默认按登录公司过滤；管理员未选公司时显示可见范围全部数据，其他角色未选公司时不展示监控内容。
const userMonitorDefaultCompany = computed(() => {
  const fromLogin = String(auth.loginCompany || '').trim()
  if (fromLogin) return fromLogin
  const code = auth.loginProject
  if (!code || code === 'ALL') return ''
  return String(projects.value.find((p) => p.code === code)?.company_name ?? '').trim()
})
watch(userMonitorDefaultCompany, (name) => {
  if (name && !monitorCompanyFilter.value.length) monitorCompanyFilter.value = [name]
}, { immediate: true })
const userMonitorContentVisible = computed(() => currentIsSystemAdmin.value || monitorCompanyFilter.value.length > 0)
const projectLabel = (code) => (code === 'ALL'
  ? '全部项目'
  : (projects.value.find((p) => p.code === code)?.name ?? code))
const projectLabels = (list) => {
  const codes = list || []
  if (!codes.length) return '—'
  if (codes.includes('ALL')) return '全部项目'
  return codes.map(projectLabel).join('、')
}
const filterByProject = (rows, selected) => {
  const codes = Array.isArray(selected) ? selected : (selected ? [selected] : [])
  if (!codes.length) return rows
  return rows.filter((r) => {
    const own = r.projects || []
    return own.includes('ALL') || codes.some((c) => own.includes(c))
  })
}
const filteredUsers = computed(() => filterByProject(users.value, usersProjectFilter.value))
const filteredRoles = computed(() => filterByProject(roles.value, rolesProjectFilter.value))
// 角色权限矩阵：先按所选项目收敛可选角色；非管理员不展示管理员角色及其权限。
const matrixProjectRoles = computed(() => {
  const rows = filterByProject(
    roles.value, matrixTargetProject.value === 'ALL' ? [] : matrixTargetProject.value)
  return currentIsSystemAdmin.value ? rows : rows.filter((r) => !isSystemAdminRole(r.code, r.name))
})
// 未选择角色时只展示已有权限，不允许修改。
const matrixRoleSelected = computed(() => matrixTargetRoles.value.length > 0)
const filteredMatrixRoles = computed(() => matrixRoleSelected.value
  ? matrixProjectRoles.value.filter((r) => matrixTargetRoles.value.includes(r.code))
  : matrixProjectRoles.value)
// 系统设置：不选项目表示全局默认（管理员可选 ALL 覆盖全部项目），非管理员只能维护具体项目。
const settingsTargetProjects = computed(() => [...settingsProjectFilter.value])
const settingsScopeLabel = computed(() => {
  const codes = settingsTargetProjects.value
  if (!codes.length) return currentIsSystemAdmin.value ? '全局默认设置' : '项目默认设置（请选择具体项目后保存）'
  if (codes.includes('ALL')) return '全部项目（ALL）'
  return codes.map(projectLabel).join('、')
})
// 非管理员未选择具体项目（或选择 ALL）时，系统设置字段只读不可编辑。
const settingsFieldsDisabled = computed(() =>
  !currentIsSystemAdmin.value
  && (!settingsTargetProjects.value.length || settingsTargetProjects.value.includes('ALL')))

const roleName = (code) => roles.value.find((r) => r.code === code)?.name ?? code
const roleColor = (code) => roles.value.find((r) => r.code === code)?.color

async function loadBase() {
  const [prj, pers] = await Promise.all([
    http.get('/archives/projects'),
    http.get('/archives/personnel'),
  ])
  projects.value = prj.filter((x) => x.enabled !== false)
  personnelOptions.value = pers.filter((x) => x.enabled !== false && x.code && x.name)
    .map((x) => ({ value: x.code, label: x.name }))
  // 角色列表与权限字典独立加载：任一接口失败不影响另一份数据（矩阵页需要两者）。
  if (canRoles.value || canMatrix.value) {
    try { roles.value = await listRoles() } catch { /* 单页签加载失败不阻断其他数据 */ }
  }
  if (canPerms.value || canMatrix.value || canRoles.value) {
    try { perms.value = await listPermissions() } catch { /* 权限字典加载失败单独处理 */ }
  }
  if (canAlerts.value) {
    await loadAlertOptions()
    await loadAlerts()
  }
  if (canButtonData.value) {
    try {
      const cfg = await http.get('/config/fields', { params: { scope: 1 } })
      customFields.value = cfg.customFields || []
    } catch { /* 自定义字段加载失败不阻断页面其他数据 */ }
    const assignableRoles = (list) => (list || []).filter((r) => !isSystemAdminRole(r.code, r.name))
    try {
      buttonDataRoleOptions.value = assignableRoles(await listRoles())
    } catch {
      buttonDataRoleOptions.value = assignableRoles(roles.value)
    }
  }
}

async function loadRoles() {
  if (!canRoles.value && !canMatrix.value) return
  roles.value = await listRoles()
}

async function loadAlertOptions() {
  if (!canAlerts.value) return
  try { alertRuleOptions.value = await listAlertRuleOptions(alertModule.value) } catch { /* 选项加载失败不阻断规则列表 */ }
}

async function loadAlerts() {
  if (!canAlerts.value) return
  alertRules.value = await listAlertRules(alertProjectFilter.value, alertModule.value)
}

function onAlertProjectChange(value) {
  alertProjectFilter.value = value ? [value] : []
  loadAlerts()
}

async function onAlertModuleChange() {
  await loadAlertOptions()
  await loadAlerts()
}

// ---------- 角色档案 ----------
const roleDialog = ref(false)
const editingRole = ref(null)
const roleForm = reactive({ code: '', name: '', desc: '', external: false, color: '', preset: false, projects: [] })
const roleSaving = ref(false)
// 与用户管理一致：按当前登录账号角色判断所属项目必填。
const roleProjectRequired = computed(() => !currentIsSystemAdmin.value)
const roleProjectPlaceholder = computed(() =>
  roleProjectRequired.value ? '所属项目必填，请选择' : '当前管理员账号可不填')

// 系统预置角色（R01~R05）不允许编辑和删除。
const isProtectedRole = (row) => !!row?.preset

function openRole(row = null) {
  if (isProtectedRole(row)) return ElMessage.warning('系统预置角色不允许编辑')
  editingRole.value = row
  Object.assign(roleForm, row
    ? { code: row.code, name: row.name, desc: row.desc || '', external: !!row.external, color: row.color || '', preset: !!row.preset, projects: [...(row.projects || [])] }
    : { code: '', name: '', desc: '', external: false, color: '', preset: false, projects: [] })
  roleDialog.value = true
}

async function saveRoleArchive() {
  if (isProtectedRole(editingRole.value)) return ElMessage.warning('系统预置角色不允许编辑')
  if (!roleForm.code.trim()) return ElMessage.warning('编码必填')
  if (!roleForm.name.trim()) return ElMessage.warning('角色名必填')
  if (roleProjectRequired.value && !roleForm.projects.length) return ElMessage.warning('所属项目必填')
  roleSaving.value = true
  try {
    const payload = { ...roleForm }
    if (editingRole.value) await updateRole(editingRole.value.code, payload)
    else await createRole(payload)
    ElMessage.success('已保存')
    roleDialog.value = false
    await loadRoles()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    roleSaving.value = false
  }
}

async function removeRole(row) {
  if (isProtectedRole(row)) return ElMessage.warning('系统预置角色不允许删除')
  await ElMessageBox.confirm(`确认删除角色「${row.name}」？删除不可恢复。`, '删除', { type: 'warning' })
  try {
    await deleteRole(row.code)
    ElMessage.success('已删除')
    await loadRoles()
  } catch (e) {
    ElMessage.error(e.message)
  }
}

async function togglePermNoAssign(row) {
  try {
    await updatePermission(row.code, { code: row.code, no_assign: !!row.no_assign })
    ElMessage.success(row.no_assign ? '已设为禁止分配，将清除已有授权' : '已允许分配')
  } catch (e) {
    row.no_assign = !row.no_assign
    ElMessage.error(e.message)
  }
}

// ---------- 预警规则 ----------
const alertOptionOf = (key) => alertRuleOptions.value.find((o) => o.key === key)
const alertNeedsDays = (key) => !!alertOptionOf(key)?.days
const alertFormRules = {
  key: [{ required: true, message: '请选择预警字段', trigger: 'change' }],
  projects: [{ type: 'array', required: true, min: 1, message: '请选择适用项目', trigger: 'change' }],
}

async function saveAlertRule(row) {
  if (!canAlertWrite) return
  if (row.preset) return ElMessage.warning('系统预置预警规则不允许修改')
  const snapshot = { ...row }
  try {
    await putAlertRule({
      id: row.id,
      enabled: !!row.enabled,
      days: row.days === '' || row.days === null ? null : Number(row.days),
    })
    ElMessage.success(`规则「${row.label}」已保存`)
  } catch (e) {
    Object.assign(row, snapshot)
    ElMessage.error(e.message)
  }
}

function openAlertDialog() {
  const first = alertRuleOptions.value[0]
  if (!first) return ElMessage.warning('当前单据类型没有可追加的常规预警')
  Object.assign(alertForm, {
    key: first?.key || '',
    label: '',
    enabled: true,
    days: first?.defaultDays ?? null,
    projects: [...alertProjectFilter.value],
  })
  alertFormRef.value?.clearValidate()
  alertDialog.value = true
}

function onAlertKeyChange() {
  const option = alertOptionOf(alertForm.key)
  alertForm.days = option?.defaultDays ?? null
}

async function saveNewAlertRule() {
  if (!canAlertWrite) return
  if (alertFormRef.value) await alertFormRef.value.validate()
  const option = alertOptionOf(alertForm.key)
  alertSaving.value = true
  try {
    await createAlertRule({
      key: alertForm.key,
      label: alertForm.label || option?.label || '',
      enabled: !!alertForm.enabled,
      days: option?.days ? alertForm.days : null,
      projects: alertForm.projects,
    })
    ElMessage.success('预警规则已追加')
    alertDialog.value = false
    await loadAlerts()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    alertSaving.value = false
  }
}

async function removeAlertRule(row) {
  if (!canAlertWrite) return
  if (row.preset) return ElMessage.warning('系统预置预警规则不允许删除')
  await ElMessageBox.confirm(`确认删除规则「${row.label}」？`, '删除', { type: 'warning' })
  try {
    await deleteAlertRule(row.id)
    ElMessage.success('已删除')
    await loadAlerts()
  } catch (e) {
    ElMessage.error(e.message)
  }
}

async function loadUsers() {
  if (!canUsers.value) return
  users.value = await listUsers(usersProjectFilter.value)
}

async function loadAllUsers() {
  if (!canUsers.value) return
  allUsers.value = await listUsers()
}

async function loadMatrix() {
  if (!canMatrix.value || !matrixTargetProject.value) return
  const rows = await getRolePerms(matrixTargetProject.value)
  for (const r of roles.value) matrix[r.code] = new Set()
  for (const row of rows) (matrix[row.role_code] ??= new Set()).add(row.perm_code)
}

function onMatrixProjectChange() {
  matrixTargetRoles.value = []
  loadMatrix()
}

function onMatrixRoleChange(value) {
  matrixTargetRoles.value = value ? [value] : []
}

// ---------- 用户表单 ----------
const userDialog = ref(false)
const editingUser = ref(null)
const userForm = reactive({
  username: '', password: '', personnel_code: '', person: '', company_name: '',
  role_code: '', status: '启用', projects: [], preset: false,
})
const isPersonnelUser = computed(() => !!editingUser.value?.personnel_code)
const isProtectedUser = (row) => !!row && (row.username === 'admin' || !!row.preset)
// 管理员角色（R01）仅系统预置 admin 账号可用：新增或编辑其他用户时不提供该选项。
const canAssignAdminRole = computed(() => editingUser.value?.username === 'admin')
const selectableRoles = computed(() => canAssignAdminRole.value
  ? roles.value
  : roles.value.filter((r) => !isSystemAdminRole(r.code, r.name)))
// 用户管理按当前登录账号角色判断：系统管理员可不填，其余登录角色必填。
const userProjectRequired = computed(() => !currentIsSystemAdmin.value)
const userProjectPlaceholder = computed(() =>
  userProjectRequired.value ? '所属项目必填，请选择' : '当前管理员账号可不填')

function openUser(row = null) {
  editingUser.value = row
  Object.assign(userForm, row
    ? {
      username: row.username, password: '', personnel_code: row.personnel_code || '',
      person: row.person || '', company_name: row.company_name || '', role_code: row.role_code,
      status: row.status, projects: [...(row.projects || [])], preset: !!row.preset,
    }
    : {
      username: '', password: '', personnel_code: '', person: '', company_name: '',
      role_code: selectableRoles.value[0]?.code ?? '', status: '启用', projects: [], preset: false,
    })
  userDialog.value = true
}
function onUserPersonnelChange(code) {
  userForm.personnel_code = String(code || '')
  userForm.person = personnelOptions.value.find((o) => o.value === userForm.personnel_code)?.label || ''
}

const companiesOfUserProjects = () => [...new Set(userForm.projects
  .map((code) => projects.value.find((p) => p.code === code)?.company_name)
  .filter(Boolean))]
// 所属项目变化时带出公司；人员下推账号的公司以人员档案为准，不被项目覆盖。
watch(() => userForm.projects, (codes) => {
  if (isPersonnelUser.value) return
  const companies = [...new Set(codes
    .map((code) => projects.value.find((p) => p.code === code)?.company_name)
    .filter(Boolean))]
  userForm.company_name = companies.join('、')
}, { deep: true })

async function saveUser() {
  if (!userForm.username.trim()) return ElMessage.warning('用户名必填')
  if (!userForm.role_code) return ElMessage.warning('角色必填')
  const company = String(userForm.company_name || '').trim()
  if (userProjectRequired.value && !company) return ElMessage.warning('所属公司必填')
  const expectedCompany = companiesOfUserProjects().join('、')
  if (!isPersonnelUser.value && expectedCompany && company !== expectedCompany) {
    return ElMessage.warning(`所属公司应与所选项目一致：${expectedCompany}`)
  }
  if (!canAssignAdminRole.value) {
    const chosen = roles.value.find((r) => r.code === userForm.role_code)
    if (chosen && isSystemAdminRole(chosen.code, chosen.name)) return ElMessage.warning('管理员角色仅系统预置 admin 账号可用')
  }
  if (!editingUser.value && (userForm.password || '').length < 6) return ElMessage.warning('密码至少 6 位')
  const name = String(userForm.person || '').trim()
  const duplicate = allUsers.value.find((u) =>
    Number(u.id) !== Number(editingUser.value?.id)
    && String(u.person ?? '').trim().toLowerCase() === name.toLowerCase()
    && String(u.company_name ?? '').trim() === company)
  if (name && duplicate) return ElMessage.warning(`姓名「${name}」在公司「${company}」下已存在，不允许重复`)
  if (userProjectRequired.value && !userForm.projects.length) return ElMessage.warning('所属项目必填')
  const payload = { ...userForm, personnel_code: userForm.personnel_code || null }
  try {
    if (!editingUser.value) {
      await createUser(payload)
      ElMessage.success('用户已创建')
    } else {
      if (!payload.password) delete payload.password
      await updateUser(editingUser.value.id, payload)
      ElMessage.success('用户已更新')
    }
  } catch (e) {
    return ElMessage.error(e.message)
  }
  userDialog.value = false
  await loadAllUsers()
  await loadUsers()
}

async function toggleStatus(row) {
  if (isProtectedUser(row)) return ElMessage.warning('系统预置账号不允许停用')
  await updateUser(row.id, { ...row, status: row.status === '启用' ? '停用' : '启用', password: undefined })
  ElMessage.success(`已${row.status === '启用' ? '停用' : '启用'} ${row.username}`)
  loadUsers()
}

async function resetPassword(row) {
  try {
    const { value } = await ElMessageBox.prompt(`为 ${row.username} 设置新密码（≥6 位）`, '重置密码', {
      inputType: 'password',
      inputValidator: (v) => (v && v.length >= 6) || '密码至少 6 位',
    })
    await updateUser(row.id, { ...row, password: value })
    ElMessage.success('密码已重置')
    await loadUsers()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error(err.message || '密码重置失败')
  }
}

async function removeUser(row) {
  if (isProtectedUser(row)) return ElMessage.warning('系统预置账号不允许删除')
  await ElMessageBox.confirm(`确认删除用户 ${row.username}？`, '删除用户', { type: 'warning' })
  await deleteUser(row.id)
  ElMessage.success('已删除')
  loadUsers()
}

// ---------- 权限矩阵 ----------
// 权限位与角色权限界面只展示菜单/页签级权限；功能级权限仍由后端鉴权，不在此配置。
const menuPerms = computed(() => perms.value.filter((p) => p.is_menu))
// “禁止分配”的权限行仅在矩阵包含管理员角色时展示，其他角色不展示这些行。
const matrixPerms = computed(() => {
  const showNoAssign = filteredMatrixRoles.value.some((r) => isSystemAdminRole(r.code, r.name))
  return showNoAssign ? menuPerms.value : menuPerms.value.filter((p) => !p.no_assign)
})
const permGroups = computed(() => {
  const map = new Map()
  for (const p of matrixPerms.value) {
    const m = p.module || '其他'
    if (!map.has(m)) map.set(m, [])
    map.get(m).push(p)
  }
  return [...map.entries()]
})

// 管理员角色（R01）的权限列仅系统管理员角色可修改。
const canEditRolePerms = (roleCode) => !isSystemAdminRole(roleCode, roleName(roleCode)) || currentIsSystemAdmin.value

function togglePerm(roleCode, permCode, checked) {
  if (!matrixRoleSelected.value || !canEditRolePerms(roleCode)) return
  if (!matrix[roleCode]) matrix[roleCode] = new Set()
  if (checked) matrix[roleCode].add(permCode)
  else matrix[roleCode].delete(permCode)
}

const assignablePerms = computed(() => menuPerms.value.filter((p) => !p.no_assign))
const roleHasAll = (roleCode) => assignablePerms.value.length > 0
  && assignablePerms.value.every((p) => matrix[roleCode]?.has(p.code))
const setRoleAll = (roleCode) => {
  if (!matrixRoleSelected.value || !canEditRolePerms(roleCode)) return
  matrix[roleCode] = new Set(roleHasAll(roleCode) ? [] : assignablePerms.value.map((p) => p.code))
}

async function saveRole(roleCode) {
  if (!matrixRoleSelected.value) return ElMessage.warning('请先选择角色后再修改权限')
  if (!canEditRolePerms(roleCode)) return ElMessage.warning('管理员角色的权限仅系统管理员角色可修改')
  savingRole.value = roleCode
  try {
    const assignable = new Set(assignablePerms.value.map((p) => p.code))
    const codes = [...(matrix[roleCode] || [])].filter((c) => assignable.has(c))
    await putRolePerms(roleCode, codes, matrixTargetProject.value)
    ElMessage.success(`${roleName(roleCode)} 权限已保存（${codes.length} 项）`)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    savingRole.value = ''
  }
}

const rowsOfRole = (roleCode) => assignablePerms.value.filter((p) => matrix[roleCode]?.has(p.code)).length

// 复制仅以当前项目+角色过滤条件选中的角色为来源，目标限定同一项目内可编辑的非管理员角色。
const matrixCopyRoleOptions = computed(() => matrixProjectRoles.value.filter((r) =>
  r.code !== matrixTargetRoles.value[0] && !isSystemAdminRole(r.code, r.name) && canEditRolePerms(r.code)))

function openMatrixCopyDialog() {
  const source = matrixTargetRoles.value[0]
  if (!source || !matrixTargetProject.value) return ElMessage.warning('请先选择项目和角色')
  if (!canEditRolePerms(source)) return ElMessage.warning('管理员角色的权限仅系统管理员角色可修改')
  matrixCopyTargets.value = []
  matrixCopyDialog.value = true
}

async function copyMatrixPerms() {
  const source = matrixTargetRoles.value[0]
  if (!source || !matrixTargetProject.value) return ElMessage.warning('请先选择项目和角色')
  if (!matrixCopyTargets.value.length) return ElMessage.warning('请选择要复制到的角色')
  const sourceCodes = [...(matrix[source] || [])]
  if (!canEditRolePerms(source)) return ElMessage.warning('管理员角色的权限仅系统管理员角色可修改')
  const assignable = new Set(assignablePerms.value.map((p) => p.code))
  const codes = sourceCodes.filter((c) => assignable.has(c))
  matrixCopySaving.value = true
  try {
    for (const target of matrixCopyTargets.value) {
      if (!canEditRolePerms(target)) continue
      await putRolePerms(target, codes, matrixTargetProject.value)
    }
    ElMessage.success(`已从 ${roleName(source)} 复制 ${codes.length} 项菜单权限到 ${matrixCopyTargets.value.length} 个角色`)
    matrixCopyDialog.value = false
    matrixCopyTargets.value = []
    await loadMatrix()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    matrixCopySaving.value = false
  }
}

// ---------- 按钮权限 ----------
const BUTTON_GROUP_DEFS = [
  { code: 'plan', label: '项目计划', codes: ['PLAN_CREATE', 'PLAN_BATCH_CREATE', 'PLAN_BATCH_EDIT',
    'PLAN_SAVE', 'PLAN_DELETE_SELECTED', 'PLAN_CLEAR_DRAFT', 'PLAN_COLUMN_SETTING', 'PLAN_LOCK',
    'PLAN_HIDE_TABLE', 'PLAN_SHOW_GANTT', 'PLAN_LOAD_MATRIX', 'PLAN_IMPORT',
    'PLAN_VERSION_CHANGE', 'PLAN_EXPORT', 'PLAN_VERSION_DELETE'] },
  { code: 'issue', label: '问题跟踪', codes: ['ISSUE_CREATE', 'ISSUE_EDIT', 'ISSUE_DELETE',
    'ISSUE_BATCH', 'ISSUE_IMPORT', 'DATA_EXPORT', 'ISSUE_LOG'] },
  { code: 'stats', label: '统计报表', codes: ['DATA_EXPORT'] },
  { code: 'archive', label: '基础档案设置', codes: ['ARCHIVE_CREATE', 'ARCHIVE_EDIT', 'ARCHIVE_DELETE'] },
  { code: 'dashboard', label: '工作台按钮权限', codes: ['DASH_NOTICE', 'DASH_TODO'] },
]
const FIELD_MODE_OPTIONS = [
  { value: 'edit', label: '可编辑' },
  { value: 'readonly', label: '只读' },
]
const FIELD_PERM_DEFS = {
  plan: [
    { key: 'title', label: '任务名称' }, { key: 'project', label: '项目' }, { key: 'owner', label: '负责人' },
    { key: 'assistant1', label: '配合人1' }, { key: 'assistant2', label: '配合人2' },
    { key: 'start_date', label: '开始日期' }, { key: 'end_date', label: '完成日期' },
    { key: 'actual_start_date', label: '实际开始' }, { key: 'actual_end_date', label: '实际完成' },
    { key: 'day_rate', label: '人天单价' }, { key: 'adjusted_hours', label: '调整工时' },
    { key: 'meeting_board', label: '会议看板' }, { key: 'note', label: '备注' },
  ],
  issue: [
    { key: 'stage', label: '阶段' }, { key: 'type', label: '类型' }, { key: 'module', label: '模块' },
    { key: 'desc', label: '需求描述' }, { key: 'priority', label: '优先级' }, { key: 'impact', label: '影响程度' },
    { key: 'reporter', label: '提出人' }, { key: 'reported_at', label: '提出日期' }, { key: 'owner', label: '负责人' },
    { key: 'plan_start', label: '预计开始' }, { key: 'plan_end', label: '预计完成' },
    { key: 'developer', label: '开发人员' }, { key: 'solution', label: '开发方案' }, { key: 'pending_test', label: '待测试' },
    { key: 'resolved_at', label: '实际完成' }, { key: 'customer_test', label: '客户测试' },
    { key: 'customer_test_done', label: '客户测试完成' },
    { key: 'meeting_board', label: '会议看板' },
  ],
  stats: [], archive: [],
}
const customFields = ref([])
const buttonDataProjects = ref([])
const buttonDataRoles = ref([])
const restoreSecurityProjectFilter = (codes, setter) => {
  if (!currentIsSystemAdmin.value && !codes.length && auth.defaultProjects.length) setter([...auth.defaultProjects])
}
watch(alertProjectFilter, (codes) => restoreSecurityProjectFilter(codes, (v) => { alertProjectFilter.value = v }))
watch(usersProjectFilter, (codes) => restoreSecurityProjectFilter(codes, (v) => { usersProjectFilter.value = v }))
watch(rolesProjectFilter, (codes) => restoreSecurityProjectFilter(codes, (v) => { rolesProjectFilter.value = v }))
watch(buttonDataProjects, (codes) => restoreSecurityProjectFilter(codes, (v) => { buttonDataProjects.value = v }))
watch(settingsProjectFilter, (codes) => restoreSecurityProjectFilter(codes, (v) => { settingsProjectFilter.value = v }))
watch(matrixTargetProject, (code) => {
  if (!currentIsSystemAdmin.value && !code && auth.defaultProject) matrixTargetProject.value = auth.defaultProject
})
const buttonDataRoleOptions = ref([])
const buttonDataTab = ref('plan')
const buttonDataDraft = reactive({ perms: {}, fields: {} })
for (const g of BUTTON_GROUP_DEFS) {
  buttonDataDraft.perms[g.code] = []
  buttonDataDraft.fields[g.code] = {}
}
const buttonDataLoading = ref(false)
const buttonDataSaving = ref(false)
const buttonCopyDialog = ref(false)
const buttonCopyTargets = ref([])
const buttonCopySaving = ref(false)
const buttonPermDefs = computed(() => perms.value.filter((p) => !p.is_menu && !p.no_assign))
const groupPermDefs = (groupCode) => {
  const codes = BUTTON_GROUP_DEFS.find((g) => g.code === groupCode)?.codes || []
  return buttonPermDefs.value.filter((p) => codes.includes(p.code))
}
const draftPerms = (groupCode) => (buttonDataDraft.perms[groupCode] ??= [])
const draftFields = (groupCode) => (buttonDataDraft.fields[groupCode] ??= {})
function resetButtonDataDraft() {
  for (const g of BUTTON_GROUP_DEFS) {
    buttonDataDraft.perms[g.code] = []
    buttonDataDraft.fields[g.code] = {}
  }
}
const fieldDefsOf = (groupCode) => {
  const base = FIELD_PERM_DEFS[groupCode] || []
  if (groupCode !== 'plan' && groupCode !== 'issue') return base
  const selectedProjects = buttonDataProjects.value
  const allSelected = selectedProjects.includes('ALL')
  const extras = customFields.value
    .filter((f) => (groupCode === 'plan' ? f.module === 'plan' : f.module !== 'plan'))
    .filter((f) => allSelected || !selectedProjects.length || !Array.isArray(f.projects) || !f.projects.length
      || f.projects.includes('ALL') || f.projects.some((p) => selectedProjects.includes(p)))
    .map((f) => ({ key: f.key, label: f.label, custom: true }))
  const seen = new Set(base.map((f) => f.key))
  return [...base, ...extras.filter((f) => !seen.has(f.key))]
}
const canEditButtonRoles = computed(() => buttonDataRoles.value.length > 0
  && buttonDataRoles.value.every((code) => canEditRolePerms(code)))
// 按钮权限必须先选项目再选角色，二者齐备后才展示下方配置。
const buttonDataConfigReady = computed(() => buttonDataProjects.value.length > 0
  && buttonDataRoles.value.length > 0)
// 角色选项随所选项目收敛；ALL 表示全部项目，管理员角色始终不参与按钮权限配置。
const buttonDataProjectRoleOptions = computed(() => {
  const selected = buttonDataProjects.value
  if (!selected.length) return []
  const rows = selected.includes('ALL')
    ? buttonDataRoleOptions.value
    : filterByProject(buttonDataRoleOptions.value, selected)
  return rows.filter((r) => !isSystemAdminRole(r.code, r.name))
})

// 页签全选：勾选该页签全部按钮权限，并把该页签全部字段权限设为可编辑。
function selectAllButtonGroup(groupCode) {
  if (!canEditButtonRoles.value) return ElMessage.warning('当前角色不可编辑')
  const group = BUTTON_GROUP_DEFS.find((g) => g.code === groupCode)
  const buttonCodes = groupPermDefs(groupCode).map((p) => p.code)
  const fields = fieldDefsOf(groupCode)
  buttonDataDraft.perms[groupCode] = buttonCodes
  buttonDataDraft.fields[groupCode] = Object.fromEntries(fields.map((f) => [f.key, 'edit']))
  ElMessage.success(`已全选「${group?.label || groupCode}」的 ${buttonCodes.length} 项按钮权限、${fields.length} 项字段权限，点击“保存授权”后生效`)
}

// 复制目标限定当前项目范围内可编辑的非管理员角色，来源为当前选中的单个角色。
const buttonCopyRoleOptions = computed(() => {
  const source = buttonDataRoles.value[0]
  return buttonDataProjectRoleOptions.value.filter((r) => r.code !== source && canEditRolePerms(r.code))
})

async function loadRoleButtonData() {
  if (!canButtonData.value || !buttonDataConfigReady.value) return
  buttonDataLoading.value = true
  try {
    const res = await getRoleActionPerms(buttonDataRoles.value, buttonDataProjects.value)
    const grants = res?.grants || []
    for (const g of BUTTON_GROUP_DEFS) {
      const codes = new Set()
      for (const grant of grants) {
        for (const code of grant.button_codes || []) if (g.codes.includes(code)) codes.add(code)
      }
      const fields = {}
      for (const grant of grants) {
        for (const rule of grant.field_rules || []) {
          if (rule.module === g.code && !fields[rule.field_key]) fields[rule.field_key] = rule.mode
        }
      }
      buttonDataDraft.perms[g.code] = [...codes]
      buttonDataDraft.fields[g.code] = fields
    }
  } catch (e) {
    ElMessage.error(e.message || '按钮权限加载失败')
  } finally {
    buttonDataLoading.value = false
  }
}
watch([buttonDataRoles, buttonDataProjects], () => {
  if (canButtonData.value && buttonDataConfigReady.value) loadRoleButtonData()
})

function onButtonDataProjectChange(value) {
  buttonDataProjects.value = value ? [value] : []
  buttonDataRoles.value = []
  resetButtonDataDraft()
}

function onButtonDataRoleChange(value) {
  buttonDataRoles.value = value ? [value] : []
  resetButtonDataDraft()
}

function openButtonCopyDialog() {
  const source = buttonDataRoles.value[0]
  if (!source || !buttonDataProjects.value.length) return ElMessage.warning('请先选择项目和角色')
  if (!canEditButtonRoles.value) return ElMessage.warning('当前角色不可编辑')
  buttonCopyTargets.value = []
  buttonCopyDialog.value = true
}

async function copyButtonPerms() {
  const source = buttonDataRoles.value[0]
  if (!source || !buttonDataProjects.value.length) return ElMessage.warning('请先选择项目和角色')
  if (!buttonCopyTargets.value.length) return ElMessage.warning('请选择要复制到的角色')
  buttonCopySaving.value = true
  try {
    const res = await getRoleActionPerms([source], buttonDataProjects.value)
    const grants = res?.grants || []
    const buttonCodes = [...new Set(grants.flatMap((g) => g.button_codes || []))]
    const fieldRulesMap = new Map()
    for (const rule of grants.flatMap((g) => g.field_rules || [])) {
      fieldRulesMap.set(`${rule.module}:${rule.field_key}`, {
        module: rule.module, field_key: rule.field_key, mode: rule.mode,
      })
    }
    await putRoleActionPerms({
      role_codes: buttonCopyTargets.value,
      project_codes: buttonDataProjects.value,
      button_codes: buttonCodes,
      field_rules: [...fieldRulesMap.values()],
    })
    ElMessage.success(`已从 ${roleName(source)} 复制 ${buttonCodes.length} 项按钮权限、${fieldRulesMap.size} 项字段权限到 ${buttonCopyTargets.value.length} 个角色`)
    buttonCopyDialog.value = false
    buttonCopyTargets.value = []
    await loadRoleButtonData()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    buttonCopySaving.value = false
  }
}

async function saveButtonData() {
  if (!canEditButtonRoles.value) return ElMessage.warning('管理员角色的权限仅系统管理员角色可修改')
  if (!buttonDataRoles.value.length || !buttonDataProjects.value.length) {
    return ElMessage.warning('请先选择项目和角色')
  }
  buttonDataSaving.value = true
  try {
    const buttonCodes = [...new Set(BUTTON_GROUP_DEFS.flatMap((g) => draftPerms(g.code)))]
    const fieldRules = BUTTON_GROUP_DEFS.flatMap((g) => fieldDefsOf(g.code).map((f) => ({
      module: g.code, field_key: f.key, mode: draftFields(g.code)[f.key] || 'edit',
    })))
    await putRoleActionPerms({
      role_codes: buttonDataRoles.value,
      project_codes: buttonDataProjects.value,
      button_codes: buttonCodes,
      field_rules: fieldRules,
    })
    ElMessage.success(`已为 ${buttonDataRoles.value.length} 个角色、${buttonDataProjects.value.length} 个项目保存授权`)
    await loadRoleButtonData()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    buttonDataSaving.value = false
  }
}

// ---------- 系统设置 ----------
const settingsSubTab = ref('plan')
const exportLimit = ref(0)
const planExportLimit = ref(0)
const reportExportLimit = ref(0)
const importMaxMb = ref(20)
const importTimeoutSeconds = ref(15)
const importSaving = ref(false)
const defaultPassword = ref('')
const defaultPasswordMeta = ref(null)
const defaultPasswordType = ref('password')
const canConfigureDefaultPassword = computed(() => canSettings.value && auth.has('USER_MANAGE'))
const defaultPasswordDisabled = computed(() =>
  !canConfigureDefaultPassword.value || settingsFieldsDisabled.value)
const settingsSaving = ref(false)
const passwordSaving = ref(false)
const todoDueDays = ref(7)
const todoStatuses = ref([])
const todoStatusOptions = ref([])
const todoDaysSaving = ref(false)
const todoStatusesSaving = ref(false)
const codeRules = reactive({
  project: { prefix: 'PRJ', fields: ['YYMMDD'], seqLength: 4 },
  personnel: { prefix: 'P', fields: ['YYMMDD', 'PROJECT'], seqLength: 4 },
  issue: { prefix: 'ISS', fields: ['YYMMDD', 'PROJECT'], seqLength: 4 },
})
const codeRuleFieldsByType = reactive({ project: [], personnel: [], issue: [] })
const codeRulesSaving = ref(false)
const globalLockedCodeRuleTokens = { project: [], personnel: ['PROJECT'], issue: ['PROJECT'] }

const isCodeRuleFieldLocked = (type, token) =>
  !settingsTargetProjects.value.length && (globalLockedCodeRuleTokens[type] || []).includes(token)

const effectiveCodeRuleFields = (type, fields) => {
  const list = Array.isArray(fields) ? [...new Set(fields)] : []
  const locked = settingsTargetProjects.value.length ? [] : (globalLockedCodeRuleTokens[type] || [])
  return [...new Set([...list, ...locked])]
}

function enforceGlobalCodeRuleLocks() {
  for (const type of ['personnel', 'issue']) {
    const current = codeRules[type].fields || []
    const next = effectiveCodeRuleFields(type, current)
    if (next.join('|') !== current.join('|')) codeRules[type].fields = next
  }
}

watch([settingsTargetProjects, () => codeRules.personnel.fields, () => codeRules.issue.fields],
  enforceGlobalCodeRuleLocks, { deep: true })

const groupedCodeRuleFields = (type) => {
  const groups = new Map()
  for (const field of codeRuleFieldsByType[type] || []) {
    if (!groups.has(field.group)) groups.set(field.group, [])
    groups.get(field.group).push(field)
  }
  return [...groups.entries()].map(([label, options]) => ({ label, options }))
}

function validateCodeRuleConfig(config, label, type) {
  const prefix = String(config?.prefix || '').trim().toUpperCase()
  if (!/^[A-Z]{1,8}$/.test(prefix)) {
    ElMessage.warning(`${label}的开头字母须为 1~8 位字母`)
    return null
  }
  const fields = effectiveCodeRuleFields(type, config?.fields)
  const allowed = (codeRuleFieldsByType[type] || []).map((f) => f.token)
  if (!fields.length || fields.length > 5) {
    ElMessage.warning(`${label}请选择 1~5 个字段`)
    return null
  }
  if (fields.some((f) => !allowed.includes(f))) {
    ElMessage.warning(`${label}含当前单据不可选字段`)
    return null
  }
  const seqLength = Number(config?.seqLength)
  if (!Number.isInteger(seqLength) || seqLength < 1 || seqLength > 10) {
    ElMessage.warning(`${label}的流水号位数须为 1~10`)
    return null
  }
  return { prefix, fields, seqLength }
}

function codeRulePreview(config, type) {
  const prefix = String(config?.prefix || '').trim().toUpperCase() || 'XXX'
  const fields = effectiveCodeRuleFields(type, config?.fields)
  const samples = Object.fromEntries((codeRuleFieldsByType[type] || []).map((f) => [f.token, f.sample]))
  const seqLength = Number(config?.seqLength) || 1
  const parts = [prefix, ...fields.map((f) => `{${f}}`), `{SEQ:${seqLength}}`]
  return parts.join('-')
    .replace(/\{SEQ:(\d+)\}/, (_m, n) => String(1).padStart(Number(n), '0'))
    .replace(/\{([A-Z][A-Z0-9_]*)\}/g, (_m, token) => samples[token] || token)
}

async function loadSettings() {
  if (!canSettings.value) return
  const projects = settingsTargetProjects.value
  const [limit, planLimit, reportLimit, importCfg, password, days, statuses, rules,
    projectFields, personnelFields, issueFields, cfg] = await Promise.all([
    getIssueExportLimit(projects), getPlanExportLimit(projects), getReportExportLimit(projects),
    currentIsSystemAdmin.value ? getExcelImportSettings() : Promise.resolve(null),
    canConfigureDefaultPassword.value ? getDefaultUserPassword(projects) : Promise.resolve(null),
    getTodoDueDays(projects), getTodoStatuses(projects),
    getCodeRules(projects), getCodeRuleFields('project'), getCodeRuleFields('personnel'),
    getCodeRuleFields('issue'), http.get('/config/fields'),
  ])
  exportLimit.value = limit
  planExportLimit.value = planLimit
  reportExportLimit.value = reportLimit
  if (importCfg) {
    importMaxMb.value = importCfg.max_mb
    importTimeoutSeconds.value = importCfg.timeout_seconds
  }
  defaultPassword.value = ''
  defaultPasswordType.value = 'password'
  defaultPasswordMeta.value = password
  todoDueDays.value = days
  todoStatuses.value = statuses
  Object.assign(codeRules, rules)
  enforceGlobalCodeRuleLocks()
  codeRuleFieldsByType.project = projectFields
  codeRuleFieldsByType.personnel = personnelFields
  codeRuleFieldsByType.issue = issueFields
  todoStatusOptions.value = (cfg.dicts?.status || []).map((s) => s.value)
}

const alertRuleDisabled = (row) => row.preset || !canAlertWrite
  || (!currentIsSystemAdmin.value && (row.projects || []).includes('ALL'))

function checkSettingsTarget() {
  const codes = settingsTargetProjects.value
  if (!currentIsSystemAdmin.value && !codes.length) {
    ElMessage.warning('非管理员请先选择要维护的项目')
    return false
  }
  if (!currentIsSystemAdmin.value && codes.includes('ALL')) {
    ElMessage.warning('非管理员不能维护全部项目（ALL）设置')
    return false
  }
  return true
}

async function saveExportLimit(kind) {
  const sources = {
    issue: { value: exportLimit.value, save: putIssueExportLimit, label: '问题跟踪导出' },
    plan: { value: planExportLimit.value, save: putPlanExportLimit, label: '项目计划导出' },
    report: { value: reportExportLimit.value, save: putReportExportLimit, label: '报表导出' },
  }
  const source = sources[kind]
  const value = Number(source.value)
  if (!Number.isInteger(value) || value < 0 || value > 100000) {
    return ElMessage.warning('导出上限须为 0~100000 的整数')
  }
  if (!checkSettingsTarget()) return
  settingsSaving.value = true
  try {
    await source.save(value, settingsTargetProjects.value)
    ElMessage.success(`${settingsScopeLabel.value}：${source.label}${value === 0 ? '不限制行数' : `最多 ${value} 条`}`)
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    settingsSaving.value = false
  }
}

const saveIssueExportLimit = () => saveExportLimit('issue')
const savePlanExportLimit = () => saveExportLimit('plan')
const saveReportExportLimit = () => saveExportLimit('report')

function toggleDefaultPasswordType() {
  if (defaultPasswordDisabled.value) return
  defaultPasswordType.value = defaultPasswordType.value === 'password' ? 'text' : 'password'
}

async function saveDefaultPassword() {
  const value = String(defaultPassword.value || '').trim()
  if (value.length < 6 || value.length > 64) return ElMessage.warning('默认密码须为 6~64 位')
  if (!checkSettingsTarget()) return
  passwordSaving.value = true
  try {
    await putDefaultUserPassword(value, settingsTargetProjects.value)
    ElMessage.success(`${settingsScopeLabel.value}：默认用户密码已保存`)
    defaultPassword.value = ''
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    passwordSaving.value = false
  }
}

async function saveImportSettings() {
  const maxMb = Number(importMaxMb.value)
  const timeoutSeconds = Number(importTimeoutSeconds.value)
  if (!Number.isInteger(maxMb) || maxMb < 1 || maxMb > 200) {
    return ElMessage.warning('导入文件大小上限须为 1~200 MB')
  }
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) {
    return ElMessage.warning('导入超时须为 1~600 秒')
  }
  importSaving.value = true
  try {
    await putExcelImportSettings(maxMb, timeoutSeconds)
    resetImportConfig()
    ElMessage.success('Excel 导入配置已保存，对所有模块生效')
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    importSaving.value = false
  }
}

async function saveCodeRules() {
  const project = validateCodeRuleConfig(codeRules.project, '项目编码规则', 'project')
  const personnel = validateCodeRuleConfig(codeRules.personnel, '人员编码规则', 'personnel')
  const issue = validateCodeRuleConfig(codeRules.issue, '问题跟踪编码规则', 'issue')
  if (!project || !personnel || !issue) return
  if (!checkSettingsTarget()) return
  codeRulesSaving.value = true
  try {
    await putCodeRules({ project, personnel, issue, projects: settingsTargetProjects.value })
    ElMessage.success(`${settingsScopeLabel.value}：编码规则已保存`)
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    codeRulesSaving.value = false
  }
}

async function saveTodoDueDays() {
  const value = Number(todoDueDays.value)
  if (!Number.isInteger(value) || value < 0 || value > 365) {
    return ElMessage.warning('完成时间窗口须为 0~365 的整数')
  }
  if (!checkSettingsTarget()) return
  todoDaysSaving.value = true
  try {
    await putTodoDueDays(value, settingsTargetProjects.value)
    ElMessage.success(`${settingsScopeLabel.value}：待办完成时间窗口已保存`)
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    todoDaysSaving.value = false
  }
}

async function saveTodoStatuses() {
  const value = todoStatuses.value
  if (!Array.isArray(value) || !value.length) return ElMessage.warning('请至少选择一种状态')
  if (!checkSettingsTarget()) return
  todoStatusesSaving.value = true
  try {
    await putTodoStatuses(value, settingsTargetProjects.value)
    ElMessage.success(`${settingsScopeLabel.value}：待办状态范围已保存`)
    await loadSettings()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    todoStatusesSaving.value = false
  }
}

// ---------- 系统状态监控 ----------
async function loadMonitor({ requireCompany = false } = {}) {
  if (!canMonitor.value || monitorLoading.value) return
  if (requireCompany && !monitorCompanyFilter.value.length) {
    monitor.value = null
    monitorUpdatedAt.value = ''
    return
  }
  monitorLoading.value = true
  try {
    monitor.value = await getMonitorStatus(settingsTargetProjects.value, monitorCompanyFilter.value)
    monitorUpdatedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  } catch (e) {
    ElMessage.error(e.message || '监控数据加载失败')
  } finally {
    monitorLoading.value = false
  }
}
const loadUserMonitor = () => loadMonitor({ requireCompany: !currentIsSystemAdmin.value })

function onSettingsProjectChange(value) {
  settingsProjectFilter.value = value ? [value] : []
  loadSettings()
  loadIdleSettings()
  loadMonitor()
}

const serverAccessCombo = computed(() =>
  `http://${portConfig.value.server.listenAddress}:${portConfig.value.server.appPort}`)
const dbConnectionCombo = computed(() => {
  const db = portConfig.value.database
  return `postgresql://${db.user}:***@${db.host}:${db.port}/${db.name}（连接池 ${db.poolMax}）`
})
const redisConnectionCombo = computed(() => {
  const redis = portConfig.value.redis
  return redis.enabled
    ? `redis://${redis.host}:${redis.port}（密码${redis.passwordConfigured ? '已配置' : '未配置'}）`
    : '未启用'
})

async function loadPortSettings() {
  if (!canSystemMonitor.value) return
  try {
    portConfig.value = await getPortConfig()
  } catch (e) {
    ElMessage.error(e.message || '端口配置加载失败')
  }
}

async function savePortSettings() {
  const cfg = portConfig.value
  const ports = [cfg.server.appPort, cfg.database.port, cfg.redis.port]
  if (!ports.every((p) => Number.isInteger(Number(p)) && Number(p) >= 1 && Number(p) <= 65535)) {
    return ElMessage.warning('端口须为 1~65535 的整数')
  }
  portSaving.value = true
  try {
    portConfig.value = await updatePortConfig({
      appPort: Number(cfg.server.appPort),
      dbHost: cfg.database.host,
      dbPort: Number(cfg.database.port),
      dbName: cfg.database.name,
      dbUser: cfg.database.user,
      poolMax: Number(cfg.database.poolMax),
      redisEnabled: !!cfg.redis.enabled,
      redisHost: cfg.redis.host,
      redisPort: Number(cfg.redis.port),
    })
    ElMessage.success('连接配置已保存，重启后端服务后生效')
  } catch (e) {
    ElMessage.error(e.message || '连接配置保存失败')
  } finally {
    portSaving.value = false
  }
}

async function loadIdleSettings() {
  if (!canSettings.value) return
  try {
    const minutes = await getIdleTimeout(settingsTargetProjects.value)
    idleTimeout.value = { minutes }
  } catch (e) {
    ElMessage.error(e.message || '自动下线配置加载失败')
  }
}

function idleTargetAppliesToSession(projects) {
  const codes = projects || []
  if (codes.includes('ALL')) return true
  if (auth.loginProject && codes.includes(auth.loginProject)) return true
  return (!auth.loginProject || auth.loginProject === 'ALL') && !codes.length && currentIsSystemAdmin.value
}

async function saveIdleSettings() {
  const minutes = Number(idleTimeout.value.minutes)
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
    return ElMessage.warning('自动下线时间须为 1~10080 分钟')
  }
  if (!checkSettingsTarget()) return
  idleSaving.value = true
  try {
    const saved = await updateIdleTimeout(minutes, settingsTargetProjects.value)
    idleTimeout.value = { minutes: saved }
    if (idleTargetAppliesToSession(settingsTargetProjects.value)) {
      auth.setIdleTimeoutMinutes(saved)
    }
    ElMessage.success(`${settingsScopeLabel.value}：自动下线时间已保存，立即生效`)
    await loadIdleSettings()
    await loadMonitor()
  } catch (e) {
    ElMessage.error(e.message || '自动下线配置保存失败')
  } finally {
    idleSaving.value = false
  }
}

function toggleMonitorAuto(enabled) {
  if (monitorTimer) {
    clearInterval(monitorTimer)
    monitorTimer = null
  }
  if (enabled && canMonitor.value) {
    monitorTimer = setInterval(() => {
      if (tab.value === 'user-monitor') loadUserMonitor()
      else loadMonitor()
    }, 30000)
  }
}

const formatUptime = (seconds) => {
  const total = Number(seconds || 0)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return days ? `${days}天 ${hours}小时 ${minutes}分` : `${hours}小时 ${minutes}分`
}

const formatDuration = (seconds) => {
  const total = Math.max(0, Number(seconds || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = Math.floor(total % 60)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

const formatDateTime = (value) => value
  ? new Date(value).toLocaleString('zh-CN', { hour12: false })
  : '—'

async function kickSession(row) {
  await ElMessageBox.confirm(`确认将 ${row.username || '该用户'} 强制下线？`, '强制下线', { type: 'warning' })
  try {
    await kickOnlineSession(row.id)
    ElMessage.success(`${row.username || '用户'} 已强制下线`)
    await loadMonitor()
  } catch (e) {
    ElMessage.error(e.message || '强制下线失败')
  }
}

// ---------- 系统备份 ----------
const formatBytes = (bytes) => {
  const value = Number(bytes || 0)
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
}
const backupPayload = (source) => ({
  enabled: !!source.enabled,
  frequency: source.frequency,
  hour: Number(source.hour),
  minute: Number(source.minute),
  interval_hours: Number(source.interval_hours),
  scope: source.scope,
  projects: source.scope === 'projects' ? [...source.projects] : [],
  backup_dir: source.backup_dir || '',
  retention_days: Number(source.retention_days),
})

async function loadBackup() {
  if (!canBackup.value || backupLoading.value) return
  backupLoading.value = true
  try {
    const [cfg, records, stats] = await Promise.all([
      getBackupConfig(), listBackupRecords(100), getBackupStats(),
    ])
    Object.assign(backupConfig, cfg || {})
    backupRecords.value = records || []
    backupStats.value = stats || {}
  } catch (e) {
    ElMessage.error(e.message || '系统备份数据加载失败')
  } finally {
    backupLoading.value = false
  }
}

async function saveBackupSettings() {
  if (backupConfig.scope === 'projects' && !backupConfig.projects.length) {
    return ElMessage.warning('自动备份按项目执行时，请至少选择一个项目')
  }
  backupSaving.value = true
  try {
    Object.assign(backupConfig, await saveBackupConfigApi(backupPayload(backupConfig)))
    ElMessage.success('自动备份配置已保存')
  } catch (e) {
    ElMessage.error(e.message || '自动备份配置保存失败')
  } finally {
    backupSaving.value = false
  }
}

async function runManualBackup() {
  if (backupManual.scope === 'projects' && !backupManual.projects.length) {
    return ElMessage.warning('按项目备份时，请至少选择一个项目')
  }
  const label = backupManual.scope === 'all' ? '全量数据' : projectLabels(backupManual.projects)
  const dirLabel = backupManual.backup_dir ? `目录：${backupManual.backup_dir}` : '默认目录'
  await ElMessageBox.confirm(`确认立即备份：${label}？\n存放${dirLabel}`, '手工备份', { type: 'info' })
  backupRunning.value = true
  try {
    const record = await runBackupApi({
      mode: 'manual', scope: backupManual.scope,
      projects: backupManual.scope === 'projects' ? [...backupManual.projects] : [],
      backup_dir: backupManual.backup_dir || '',
    })
    ElMessage.success(`备份 #${record.id} 已生成`)
    await loadBackup()
  } catch (e) {
    ElMessage.error(e.message || '备份失败')
  } finally {
    backupRunning.value = false
  }
}

async function downloadBackupRecord(row) {
  try {
    await downloadBackupApi(row.id, row.file_name || `backup-${row.id}`)
  } catch (e) {
    ElMessage.error(e.message || '备份下载失败')
  }
}

async function restoreBackupRecord(row) {
  await ElMessageBox.confirm(
    `确认使用备份 #${row.id} 恢复数据？\n${row.scope === 'all' ? '全量恢复会覆盖当前数据库，请先确认已保存现场。' : '项目恢复仅覆盖所选项目的数据。'}`,
    '恢复备份', { type: 'warning', confirmButtonText: '确认恢复' },
  )
  try {
    await restoreBackupApi(row.id)
    ElMessage.success('备份恢复完成')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e.message || '备份恢复失败')
  }
}

async function removeBackupRecord(row) {
  await ElMessageBox.confirm(
    `确认删除备份 #${row.id}？\n备份文件将一并删除，操作不可恢复。`,
    '删除备份记录', { type: 'warning', confirmButtonText: '确认删除' },
  )
  backupDeletingId.value = row.id
  try {
    await deleteBackupRecordApi(row.id)
    ElMessage.success('备份记录已删除')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e.message || '备份记录删除失败')
  } finally {
    backupDeletingId.value = null
  }
}

function openPathPicker(target) {
  pathPickerTarget.value = target
  pathPickerMode.value = target === 'restore' ? 'file' : 'dir'
  pathPickerInitial.value = target === 'manual'
    ? backupManual.backup_dir
    : target === 'auto' ? backupConfig.backup_dir : restoreFilePath.value
  pathPickerVisible.value = true
}

function onPathPickerConfirm(selectedPath) {
  if (pathPickerTarget.value === 'manual') backupManual.backup_dir = selectedPath
  else if (pathPickerTarget.value === 'auto') backupConfig.backup_dir = selectedPath
  else if (pathPickerTarget.value === 'restore') restoreFilePath.value = selectedPath
}

async function restoreByFilePath() {
  if (!restoreFilePath.value) return ElMessage.warning('请先选择备份文件')
  const isDump = /\.dump$/i.test(restoreFilePath.value)
  await ElMessageBox.confirm(
    `确认使用以下备份文件恢复数据？\n${restoreFilePath.value}\n${isDump ? '全量归档恢复会覆盖当前数据库，请先确认已保存现场。' : 'SQL 补丁恢复仅覆盖备份中包含的项目数据。'}`,
    '按文件恢复', { type: 'warning', confirmButtonText: '确认恢复' },
  )
  try {
    await restoreBackupFileApi(restoreFilePath.value)
    ElMessage.success('备份文件恢复完成')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e.message || '备份文件恢复失败')
  }
}

onMounted(async () => {
  loading.value = true
  try {
    await loadBase()
    const defaults = [...auth.defaultProjects]
    usersProjectFilter.value = [...defaults]
    rolesProjectFilter.value = [...defaults]
    settingsProjectFilter.value = [...defaults]
    alertProjectFilter.value = currentIsSystemAdmin.value ? [] : [...defaults]
    // 非管理员必须带项目过滤；管理员保留全局视图。
    matrixTargetProject.value = currentIsSystemAdmin.value ? '' : (auth.defaultProject || defaults[0] || '')
    buttonDataProjects.value = currentIsSystemAdmin.value ? [] : [...defaults]
    buttonDataRoles.value = []
    resetButtonDataDraft()
    await Promise.all([
      loadUsers(), loadAllUsers(), loadMatrix(), loadSettings(),
      loadMonitor(), loadPortSettings(), loadIdleSettings(), loadBackup(),
    ])
    toggleMonitorAuto(monitorAutoRefresh.value)
  } catch (e) {
    ElMessage.error(e.message || '加载失败')
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  if (monitorTimer) clearInterval(monitorTimer)
})
</script>

<template>
  <div style="padding: 14px 20px 30px">
    <div style="margin-bottom:10px"><BackHome /></div>
    <el-tabs v-model="tab" v-loading="loading">
      <!-- ========== 用户管理 ========== -->
      <el-tab-pane v-if="canUsers" label="用户管理" name="users">
        <div class="toolbar">
          <el-button v-if="canUserWrite" type="primary" @click="openUser()">新增用户</el-button>
          <el-select v-model="usersProjectFilter" multiple collapse-tags :clearable="currentIsSystemAdmin" placeholder="按所属项目过滤" style="width:240px" @change="loadUsers">
            <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <span class="tip">共 {{ filteredUsers.length }} 个账号（密码 bcrypt 存储，不回显）</span>
        </div>
        <el-table :data="filteredUsers" size="small" border stripe max-height="calc(100vh - 230px)">
          <el-table-column prop="username" label="编码" width="130" />
          <el-table-column prop="personnel_code" label="人员编码" width="130" />
          <el-table-column prop="person" label="姓名" width="110" />
          <el-table-column prop="company_name" label="所属公司" width="160" />
          <el-table-column label="系统预置" width="100">
            <template #default="{ row }">{{ row.preset ? '是' : '否' }}</template>
          </el-table-column>
          <el-table-column label="角色" width="140">
            <template #default="{ row }">
              <el-tag size="small" :color="roleColor(row.role_code) + '22'" :style="{ color: roleColor(row.role_code), borderColor: roleColor(row.role_code) }">
                {{ row.role_code }} {{ row.role_name }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="所属项目" min-width="200">
            <template #default="{ row }">{{ projectLabels(row.projects) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="row.status === '启用' ? 'success' : 'info'">{{ row.status }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="230" fixed="right">
            <template #default="{ row }">
              <el-button v-if="canUserWrite" link size="small" type="primary" @click="openUser(row)">编辑</el-button>
              <el-button v-if="canUserWrite" link size="small" @click="resetPassword(row)">重置密码</el-button>
              <el-button v-if="canUserWrite" link size="small" :type="row.status === '启用' ? 'warning' : 'success'"
                :disabled="isProtectedUser(row)" :title="isProtectedUser(row) ? '系统预置账号不允许停用' : ''"
                @click="toggleStatus(row)">
                {{ row.status === '启用' ? '停用' : '启用' }}
              </el-button>
              <el-button v-if="canUserWrite" link size="small" type="danger" :disabled="isProtectedUser(row)"
                :title="isProtectedUser(row) ? '系统预置账号不允许删除' : ''" @click="removeUser(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- ========== 角色档案 ========== -->
      <el-tab-pane v-if="canRoles" label="角色" name="roles">
        <div class="toolbar">
          <el-button v-if="canRoleWrite" type="primary" @click="openRole()">新增角色</el-button>
          <el-select v-model="rolesProjectFilter" multiple collapse-tags :clearable="currentIsSystemAdmin" placeholder="按所属项目过滤" style="width:240px" @change="loadRoles">
            <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <span class="tip">角色授权在「角色权限」页签维护</span>
        </div>
        <el-table :data="filteredRoles" size="small" border stripe max-height="calc(100vh - 230px)">
          <el-table-column prop="code" label="编码" width="110" />
          <el-table-column prop="name" label="角色名" width="140" />
          <el-table-column label="所属项目" min-width="180">
            <template #default="{ row }">{{ projectLabels(row.projects) }}</template>
          </el-table-column>
          <el-table-column label="系统预置" width="100">
            <template #default="{ row }">{{ row.preset ? '是' : '否' }}</template>
          </el-table-column>
          <el-table-column prop="desc" label="描述" />
          <el-table-column label="外部角色" width="100">
            <template #default="{ row }">
              <el-tag size="small" :type="row.external ? 'warning' : 'info'">{{ row.external ? '是' : '否' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="颜色" width="100">
            <template #default="{ row }">
              <span v-if="row.color" :style="{ color: row.color }">● {{ row.color }}</span>
              <span v-else class="tip">—</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="130" fixed="right">
            <template #default="{ row }">
              <el-button v-if="canRoleWrite" link size="small" type="primary" :disabled="isProtectedRole(row)"
                :title="isProtectedRole(row) ? '系统预置角色不允许编辑' : ''" @click="openRole(row)">编辑</el-button>
              <el-button v-if="canRoleWrite" link size="small" type="danger" :disabled="isProtectedRole(row)"
                :title="isProtectedRole(row) ? '系统预置角色不允许删除' : ''" @click="removeRole(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- ========== 权限位（只读） ========== -->
      <el-tab-pane v-if="canPerms" label="权限位" name="permissions">
        <div class="toolbar"><span class="tip">此处仅维护菜单/页签级权限；功能级权限不在本页配置。可切换「禁止分配」开关，禁止分配的权限不可在「角色权限」页签授权。</span></div>
        <el-table :data="menuPerms" size="small" border stripe max-height="calc(100vh - 230px)">
          <el-table-column prop="code" label="编码" width="150" />
          <el-table-column prop="module" label="模块" width="120" />
          <el-table-column prop="name" label="名称" width="200" />
          <el-table-column label="禁止分配" width="100">
            <template #default="{ row }">
              <el-switch v-model="row.no_assign" :disabled="!canPermWrite" @change="togglePermNoAssign(row)" />
            </template>
          </el-table-column>
          <el-table-column prop="desc" label="描述" />
        </el-table>
      </el-tab-pane>

      <!-- ========== 角色权限矩阵 ========== -->
      <el-tab-pane v-if="canMatrix" label="角色权限" name="matrix">
        <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
          title="先选择项目，再选择角色进行授权：未选择角色时权限只读；ALL 为全局默认，具体项目互不影响；勾选后需点列头「保存」" />
        <div class="toolbar">
          <span class="ops-label">项目</span>
          <el-select v-model="matrixTargetProject" placeholder="请先选择项目" style="width:260px"
            @change="onMatrixProjectChange">
            <el-option v-for="p in projectSelectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <span class="ops-label">角色</span>
          <el-select :model-value="matrixTargetRoles[0] || ''" filterable clearable
            :disabled="!matrixTargetProject" placeholder="请先选择项目" style="width:260px" @change="onMatrixRoleChange">
            <el-option v-for="r in matrixProjectRoles" :key="r.code" :value="r.code" :label="`${r.code} ${r.name}`" />
          </el-select>
          <el-button v-if="canMatrixWrite" :disabled="!matrixTargetRoles.length || !matrixTargetProject"
            title="将当前角色在本项目的菜单权限复制到其他角色" @click="openMatrixCopyDialog">复制</el-button>
          <span class="tip">当前项目：{{ matrixTargetProject ? projectLabel(matrixTargetProject) : '未选择' }}，共 {{ filteredMatrixRoles.length }} 个角色{{ matrixRoleSelected ? '' : '（未选角色，权限只读）' }}</span>
        </div>
        <el-empty v-if="!matrixTargetProject" description="请先选择项目，再选择角色进行授权" />
        <div class="matrix-wrap" v-else>
          <table class="matrix">
            <thead>
              <tr>
                <th class="first">权限位</th>
                <th v-for="r in filteredMatrixRoles" :key="r.code">
                  <div class="role-hd">
                    <div>{{ r.code }} {{ r.name }}</div>
                    <div class="role-sub">{{ rowsOfRole(r.code) }}/{{ assignablePerms.length }} 项</div>
                    <div class="role-ops">
                      <el-button v-if="canMatrixWrite" link size="small" :disabled="!matrixRoleSelected || !canEditRolePerms(r.code)"
                        :title="!matrixRoleSelected ? '请先选择角色后再修改权限'
                          : (!canEditRolePerms(r.code) ? '管理员角色的权限仅系统管理员角色可修改' : '')"
                        @click="setRoleAll(r.code)">{{ roleHasAll(r.code) ? '清空' : '全选' }}</el-button>
                      <el-button v-if="canMatrixWrite" link size="small" type="primary" :disabled="!matrixRoleSelected || !canEditRolePerms(r.code)"
                        :title="!matrixRoleSelected ? '请先选择角色后再修改权限' : ''"
                        :loading="savingRole === r.code" @click="saveRole(r.code)">保存</el-button>
                    </div>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-for="[mod, list] in permGroups" :key="mod">
                <tr class="group-row">
                  <td :colspan="filteredMatrixRoles.length + 1">{{ mod }}</td>
                </tr>
                <tr v-for="p in list" :key="p.code" :class="{ 'no-assign-row': p.no_assign }">
                  <td class="first">
                    <span class="code">{{ p.code }}</span>
                    <span class="name">{{ p.name }}</span>
                    <span v-if="p.no_assign" class="no-assign-tag">禁止分配</span>
                    <div v-if="p.desc" class="desc">{{ p.desc }}</div>
                  </td>
                  <td v-for="r in filteredMatrixRoles" :key="r.code" class="cell">
                    <el-checkbox :model-value="matrix[r.code]?.has(p.code)"
                      :disabled="!!p.no_assign || !matrixRoleSelected || !canEditRolePerms(r.code)"
                      :title="p.no_assign ? '该权限已设为禁止分配，不可在此授权'
                        : (!matrixRoleSelected ? '请先选择角色后再修改权限'
                          : (!canEditRolePerms(r.code) ? '管理员角色的权限仅系统管理员角色可修改' : ''))"
                      @change="(v) => togglePerm(r.code, p.code, v)" />
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </el-tab-pane>

      <!-- ========== 按钮权限 ========== -->
      <el-tab-pane v-if="canButtonData" label="按钮权限" name="button-data">
        <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px"
          title="先选择项目，再选择非管理员角色后配置按钮权限和字段权限；管理员角色默认拥有全部权限，无需在此配置。" />
        <div class="toolbar">
          <span class="ops-label">项目</span>
          <el-select :model-value="buttonDataProjects[0] || ''" filterable :clearable="currentIsSystemAdmin"
            placeholder="请先选择项目" style="width:280px" @change="onButtonDataProjectChange">
            <el-option v-for="p in projectSelectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <span class="ops-label">角色</span>
          <el-select :model-value="buttonDataRoles[0] || ''" filterable clearable
            :disabled="!buttonDataProjects.length"
            :placeholder="buttonDataProjects.length ? '请选择角色' : '请先选择项目'"
            style="width:260px" @change="onButtonDataRoleChange">
            <el-option v-for="r in buttonDataProjectRoleOptions" :key="r.code" :value="r.code" :label="`${r.code} ${r.name}`" />
          </el-select>
          <el-button v-if="canButtonWrite && buttonDataConfigReady" :disabled="!canEditButtonRoles"
            title="将当前角色在本项目的按钮和字段权限复制到其他角色" @click="openButtonCopyDialog">复制</el-button>
          <el-button :disabled="!buttonDataConfigReady" :loading="buttonDataLoading" @click="loadRoleButtonData">刷新配置</el-button>
          <el-button v-if="canButtonWrite && buttonDataConfigReady" type="primary" :loading="buttonDataSaving" :disabled="!canEditButtonRoles" @click="saveButtonData">
            保存授权
          </el-button>
          <span class="tip">批量授权按页签配置；每个页签上半部分为按钮权限，下半部分为字段权限。</span>
        </div>

        <el-empty v-if="!buttonDataConfigReady" description="请先选择项目，再选择角色后配置按钮权限和字段权限" />
        <el-tabs v-else v-model="buttonDataTab" type="card" class="bd-tabs" v-loading="buttonDataLoading">
          <el-tab-pane v-for="g in BUTTON_GROUP_DEFS" :key="g.code" :label="g.label" :name="g.code">
            <div class="toolbar" style="margin-bottom:12px">
              <el-button size="small" type="primary" plain :disabled="!canEditButtonRoles"
                @click="selectAllButtonGroup(g.code)">全选本页签</el-button>
              <span class="tip">一键勾选本页签全部按钮权限，并将本页签全部字段权限设为可编辑；保存授权后生效。</span>
            </div>
            <el-card shadow="never" class="bd-section">
              <template #header>按钮权限配置</template>
              <el-checkbox-group v-model="buttonDataDraft.perms[g.code]" class="bd-checks">
                <el-checkbox v-for="p in groupPermDefs(g.code)" :key="p.code" :value="p.code" :label="p.name">
                  {{ p.name }} <span class="bd-code">{{ p.code }}</span>
                </el-checkbox>
              </el-checkbox-group>
              <div v-if="!groupPermDefs(g.code).length" class="tip">该菜单暂无可配置按钮权限</div>
            </el-card>

            <el-card shadow="never" class="bd-section" style="margin-top:12px">
              <template #header>字段权限配置</template>
              <el-table v-if="fieldDefsOf(g.code).length" :data="fieldDefsOf(g.code)" border size="small">
                <el-table-column label="字段" min-width="160">
                  <template #default="{ row }">
                    {{ row.label }}
                    <el-tag v-if="row.custom" size="small" type="info" style="margin-left:6px">自定义</el-tag>
                  </template>
                </el-table-column>
                <el-table-column prop="key" label="字段编码" min-width="180" />
                <el-table-column label="权限" width="160">
                  <template #default="{ row }">
                    <el-select v-model="buttonDataDraft.fields[g.code][row.key]" :disabled="!canEditButtonRoles" size="small"
                      style="width:120px">
                      <el-option v-for="m in FIELD_MODE_OPTIONS" :key="m.value" :value="m.value" :label="m.label" />
                    </el-select>
                  </template>
                </el-table-column>
              </el-table>
              <div v-else class="tip">该菜单暂无字段权限配置</div>
            </el-card>
          </el-tab-pane>
        </el-tabs>
      </el-tab-pane>

      <!-- ========== 预警规则 ========== -->
      <el-tab-pane v-if="canAlerts" label="预警规则" name="alerts">
        <el-tabs v-model="alertModule" type="card" class="settings-sub-tabs" @tab-change="onAlertModuleChange">
          <el-tab-pane label="问题跟踪" name="issue" />
          <el-tab-pane label="项目计划" name="plan" />
        </el-tabs>
        <div class="toolbar">
          <el-select :model-value="alertProjectFilter[0] || ''" :clearable="currentIsSystemAdmin" filterable
            placeholder="按项目过滤预警规则" style="width:260px" @change="onAlertProjectChange">
            <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <el-button v-if="canAlertWrite" type="primary" @click="openAlertDialog">追加常规预警</el-button>
          <span class="tip">全局已配置的规则不再出现在追加列表；项目级规则覆盖全部项目规则；系统预置规则只读</span>
        </div>
        <el-table :data="alertRules" size="small" border max-height="calc(100vh - 230px)">
          <el-table-column prop="key" label="规则键" width="130" />
          <el-table-column prop="label" label="说明" min-width="180" />
          <el-table-column label="适用项目" min-width="180">
            <template #default="{ row }">{{ projectLabels(row.projects) }}</template>
          </el-table-column>
          <el-table-column label="系统预置" width="90">
            <template #default="{ row }">
              <el-tag v-if="row.preset" type="info" size="small">预置</el-tag>
              <span v-else class="tip">—</span>
            </template>
          </el-table-column>
          <el-table-column label="启用" width="80">
            <template #default="{ row }">
              <el-switch v-model="row.enabled" :disabled="alertRuleDisabled(row)" @change="saveAlertRule(row)" />
            </template>
          </el-table-column>
          <el-table-column label="阈值(天)" width="120">
            <template #default="{ row }">
              <el-input-number v-if="alertNeedsDays(row.key)" v-model="row.days" :min="1" :max="365" size="small"
                :disabled="alertRuleDisabled(row)" @change="saveAlertRule(row)" />
              <span v-else class="tip">—</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right">
            <template #default="{ row }">
              <el-button v-if="!alertRuleDisabled(row)" link type="danger" size="small" @click="removeAlertRule(row)">删除</el-button>
              <span v-else class="tip">—</span>
            </template>
          </el-table-column>
        </el-table>

        <el-dialog v-model="alertDialog" title="追加常规预警" width="520px" destroy-on-close>
          <el-form ref="alertFormRef" :model="alertForm" :rules="alertFormRules" label-width="100px">
            <el-form-item label="预警字段" prop="key">
              <el-select v-model="alertForm.key" placeholder="选择常规预警字段" style="width:100%"
                @change="onAlertKeyChange">
                <el-option v-for="o in alertRuleOptions" :key="o.key" :value="o.key"
                  :label="`${o.label}（${o.field}）`" />
              </el-select>
              <div class="tip">{{ alertOptionOf(alertForm.key)?.desc }}</div>
            </el-form-item>
            <el-form-item label="说明">
              <el-input v-model="alertForm.label" maxlength="128" placeholder="选填，默认使用字段名称" />
            </el-form-item>
            <el-form-item label="适用项目" prop="projects">
              <el-select v-model="alertForm.projects" multiple collapse-tags collapse-tags-tooltip filterable
                placeholder="选择适用项目" style="width:100%">
                <el-option v-for="p in projectOptions" :key="p.value" :value="p.value" :label="p.label" />
              </el-select>
            </el-form-item>
            <el-form-item label="启用">
              <el-switch v-model="alertForm.enabled" />
            </el-form-item>
            <el-form-item v-if="alertNeedsDays(alertForm.key)" label="阈值(天)">
              <el-input-number v-model="alertForm.days" :min="1" :max="365" controls-position="right" />
            </el-form-item>
          </el-form>
          <template #footer>
            <el-button @click="alertDialog = false">取消</el-button>
            <el-button v-if="canAlertWrite" type="primary" :loading="alertSaving" @click="saveNewAlertRule">追加</el-button>
          </template>
        </el-dialog>
      </el-tab-pane>

      <!-- ========== 系统设置 ========== -->
      <el-tab-pane v-if="canSettings" label="系统设置" name="settings">
        <div class="toolbar">
          <el-select :model-value="settingsProjectFilter[0] || ''" :clearable="currentIsSystemAdmin" placeholder="按项目过滤设置" style="width:260px"
            @change="onSettingsProjectChange">
            <el-option v-for="p in projectSelectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <span class="tip">
            当前范围：{{ settingsScopeLabel }}；
            {{ settingsFieldsDisabled ? '请先选择具体项目后再编辑' : '非管理员只能维护有权限的具体项目' }}
          </span>
        </div>
        <el-tabs v-model="settingsSubTab" type="card" class="settings-sub-tabs">
          <el-tab-pane label="项目计划" name="plan">
            <el-form label-width="140px" style="max-width: 560px">
              <el-form-item label="导出记录上限">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input-number v-model="planExportLimit" :min="0" :max="100000" :step="100"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width: 220px" />
                  <span class="tip">0 = 不限制；最大 100000 条</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="settingsSaving"
                  @click="savePlanExportLimit">保存项目计划导出设置</el-button>
              </el-form-item>
            </el-form>
          </el-tab-pane>
          <el-tab-pane label="问题跟踪" name="issues">
            <el-form label-width="140px" style="max-width: 560px">
              <el-form-item label="导出记录上限">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input-number v-model="exportLimit" :min="0" :max="100000" :step="100"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width: 220px" />
                  <span class="tip">0 = 不限制；最大 100000 条</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="settingsSaving"
                  @click="saveIssueExportLimit">保存问题跟踪导出设置</el-button>
              </el-form-item>
            </el-form>
          </el-tab-pane>
          <el-tab-pane label="报表" name="report">
            <el-form label-width="140px" style="max-width: 560px">
              <el-form-item label="导出记录上限">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input-number v-model="reportExportLimit" :min="0" :max="100000" :step="100"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width: 220px" />
                  <span class="tip">0 = 不限制；最大 100000 条</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="settingsSaving"
                  @click="saveReportExportLimit">保存报表导出设置</el-button>
              </el-form-item>
            </el-form>
          </el-tab-pane>
          <el-tab-pane label="待办配置" name="todo">
            <el-form label-width="140px" style="max-width: 560px">
              <el-form-item label="待办完成时间">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input-number v-model="todoDueDays" :min="0" :max="365" :step="1"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width: 220px" />
                  <span class="tip">完成日期不晚于今天 + N 天（含逾期），0 = 仅今天及逾期</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="todoDaysSaving"
                  @click="saveTodoDueDays">保存待办完成时间</el-button>
              </el-form-item>
              <el-form-item label="待办状态范围">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-select v-model="todoStatuses" multiple collapse-tags clearable filterable
                    :disabled="settingsFieldsDisabled" placeholder="选择进入待办的状态" style="width: 220px">
                    <el-option v-for="s in todoStatusOptions" :key="s" :value="s" :label="s" />
                  </el-select>
                  <span class="tip">仅所选状态的问题与计划进入待办清单</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="todoStatusesSaving"
                  @click="saveTodoStatuses">保存待办状态</el-button>
              </el-form-item>
            </el-form>
          </el-tab-pane>
          <el-tab-pane label="通用" name="general">
            <el-form label-width="140px" style="max-width: 560px">
              <el-form-item label="默认用户密码">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input v-model="defaultPassword" :type="defaultPasswordType"
                    :disabled="defaultPasswordDisabled" style="width: 220px"
                    placeholder="输入新密码以覆盖，留空保持不变">
                    <template #suffix>
                      <el-icon v-if="!defaultPasswordDisabled" class="default-password-eye"
                        @click="toggleDefaultPasswordType">
                        <View v-if="defaultPasswordType === 'password'" />
                        <Hide v-else />
                      </el-icon>
                    </template>
                  </el-input>
                  <span class="tip">
                    {{ defaultPasswordDisabled ? '需具备用户管理权限并选择具体项目' :
                      (defaultPasswordMeta?.configured ? `已配置（长度 ${defaultPasswordMeta.length}），留空即可保持不变` : '未配置，使用内置默认密码') }}
                  </span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="defaultPasswordDisabled" :loading="passwordSaving"
                  @click="saveDefaultPassword">保存默认密码</el-button>
              </el-form-item>
              <template v-if="currentIsSystemAdmin">
                <el-divider content-position="left">Excel 导入</el-divider>
                <div class="tip" style="margin-bottom:12px">以下配置对所有模块的 Excel 导入统一生效。</div>
                <el-form-item label="文件大小上限">
                  <div style="display:flex; align-items:center; gap:10px">
                    <el-input-number v-model="importMaxMb" :min="1" :max="200" controls-position="right" style="width:110px" />
                    <span>MB</span>
                  </div>
                </el-form-item>
                <el-form-item label="导入请求超时">
                  <div style="display:flex; align-items:center; gap:10px">
                    <el-input-number v-model="importTimeoutSeconds" :min="1" :max="600"
                      controls-position="right" style="width:110px" />
                    <span>秒</span>
                  </div>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" :loading="importSaving" @click="saveImportSettings">保存导入配置</el-button>
                </el-form-item>
              </template>
              <el-divider content-position="left">编码规则</el-divider>
              <div class="tip" style="margin-bottom: 12px">
                按“开头字母 + 日期/单据字段 + 流水号位数”配置；全局默认的“项目/所属项目”为必选，不可移除，其他字段可在具体项目中调整。流水号按项目隔离（项目编码按公司隔离）。
              </div>
              <el-form-item label="项目编码规则">
                <div style="display:flex; align-items:center; gap:8px; width:100%">
                  <el-input v-model="codeRules.project.prefix" :disabled="settingsFieldsDisabled" maxlength="8"
                    placeholder="PRJ" style="width:80px" />
                  <el-select v-model="codeRules.project.fields" multiple collapse-tags collapse-tags-tooltip filterable
                    :disabled="settingsFieldsDisabled" placeholder="选择字段" style="width:220px">
                    <el-option-group v-for="g in groupedCodeRuleFields('project')" :key="g.label" :label="g.label">
                      <el-option v-for="f in g.options" :key="f.token" :value="f.token" :label="f.label"
                        :disabled="isCodeRuleFieldLocked('project', f.token)" />
                    </el-option-group>
                  </el-select>
                  <el-input-number v-model="codeRules.project.seqLength" :min="1" :max="10"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width:90px" />
                </div>
                <div class="tip">示例：{{ codeRulePreview(codeRules.project, 'project') }}</div>
              </el-form-item>
              <el-form-item label="人员编码规则">
                <div style="display:flex; align-items:center; gap:8px; width:100%">
                  <el-input v-model="codeRules.personnel.prefix" :disabled="settingsFieldsDisabled" maxlength="8"
                    placeholder="P" style="width:80px" />
                  <el-select v-model="codeRules.personnel.fields" multiple collapse-tags collapse-tags-tooltip filterable
                    :disabled="settingsFieldsDisabled" placeholder="选择字段" style="width:220px">
                    <el-option-group v-for="g in groupedCodeRuleFields('personnel')" :key="g.label" :label="g.label">
                      <el-option v-for="f in g.options" :key="f.token" :value="f.token"
                        :label="isCodeRuleFieldLocked('personnel', f.token) ? `${f.label}（全局必选，不可移除）` : f.label"
                        :disabled="isCodeRuleFieldLocked('personnel', f.token)" />
                    </el-option-group>
                  </el-select>
                  <el-input-number v-model="codeRules.personnel.seqLength" :min="1" :max="10"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width:90px" />
                </div>
                <div class="tip">示例：{{ codeRulePreview(codeRules.personnel, 'personnel') }}</div>
              </el-form-item>
              <el-form-item label="问题跟踪编码规则">
                <div style="display:flex; align-items:center; gap:8px; width:100%">
                  <el-input v-model="codeRules.issue.prefix" :disabled="settingsFieldsDisabled" maxlength="8"
                    placeholder="ISS" style="width:80px" />
                  <el-select v-model="codeRules.issue.fields" multiple collapse-tags collapse-tags-tooltip filterable
                    :disabled="settingsFieldsDisabled" placeholder="选择字段" style="width:220px">
                    <el-option-group v-for="g in groupedCodeRuleFields('issue')" :key="g.label" :label="g.label">
                      <el-option v-for="f in g.options" :key="f.token" :value="f.token"
                        :label="isCodeRuleFieldLocked('issue', f.token) ? `${f.label}（全局必选，不可移除）` : f.label"
                        :disabled="isCodeRuleFieldLocked('issue', f.token)" />
                    </el-option-group>
                  </el-select>
                  <el-input-number v-model="codeRules.issue.seqLength" :min="1" :max="10"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width:90px" />
                </div>
                <div class="tip">示例：{{ codeRulePreview(codeRules.issue, 'issue') }}</div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="codeRulesSaving"
                  @click="saveCodeRules">保存编码规则</el-button>
              </el-form-item>
              <el-divider content-position="left">会话安全</el-divider>
              <el-form-item label="无操作自动下线（分钟）">
                <div style="display:flex; align-items:center; gap:12px; width:100%">
                  <el-input-number v-model="idleTimeout.minutes" :min="1" :max="10080"
                    :disabled="settingsFieldsDisabled" controls-position="right" style="width: 220px" />
                  <span class="tip">在线用户超过该时间无操作将自动下线</span>
                </div>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :disabled="settingsFieldsDisabled" :loading="idleSaving"
                  @click="saveIdleSettings">保存自动下线配置</el-button>
              </el-form-item>
            </el-form>
          </el-tab-pane>
        </el-tabs>
      </el-tab-pane>

      <!-- ========== 用户监控 ========== -->
      <el-tab-pane v-if="canUserMonitor" label="用户监控" name="user-monitor">
        <div class="toolbar">
          <el-button :loading="monitorLoading" @click="loadUserMonitor">刷新</el-button>
          <el-select v-model="monitorCompanyFilter" multiple collapse-tags collapse-tags-tooltip clearable
            placeholder="按公司过滤（默认登录公司）" style="width: 260px" @change="loadUserMonitor">
            <el-option v-for="c in monitorCompanyOptions" :key="c.value" :value="c.value" :label="c.label" />
          </el-select>
          <span class="tip">最后更新：{{ monitorUpdatedAt || '—' }}<template v-if="!monitorCompanyFilter.length"> · 未选公司：{{ currentIsSystemAdmin ? '显示可见范围全部数据' : '不展示内容' }}</template></span>
        </div>
        <template v-if="userMonitorContentVisible">
          <div class="status-counts">
            <div class="status-count">
              <div class="label">用户总数</div>
              <div class="value">{{ monitor?.users?.total ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">启用</div>
              <div class="value success">{{ monitor?.users?.enabled ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">停用</div>
              <div class="value warning">{{ monitor?.users?.disabled ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">系统预置</div>
              <div class="value">{{ monitor?.users?.preset ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">近 30 天新增</div>
              <div class="value primary">{{ monitor?.users?.recent_30d ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">当前在线</div>
              <div class="value primary">{{ monitor?.users?.online?.total ?? 0 }}</div>
            </div>
            <div class="status-count">
              <div class="label">许可数（用户/项目）</div>
              <div class="value primary">{{ monitor?.license?.unlimited ? '不限' : (monitor?.license?.users ?? 0) }} / {{ monitor?.license?.projects ?? 0 }}</div>
            </div>
          </div>

          <div class="monitor-section-title">按项目在线分布</div>
          <el-table :data="monitor?.users?.online?.by_project || []" size="small" border>
            <el-table-column prop="project_code" label="项目编码" width="140" />
            <el-table-column prop="project_name" label="项目名称" min-width="180" />
            <el-table-column label="公司" min-width="160">
              <template #default="{ row }">{{ row.company_name || '—' }}</template>
            </el-table-column>
            <el-table-column prop="count" label="在线用户数" width="120" />
          </el-table>

          <div class="monitor-section-title">在线用户明细（可强制下线）</div>
          <el-table :data="monitor?.users?.online?.sessions || []" size="small" border max-height="320">
            <el-table-column prop="username" label="登录账号" width="130" />
            <el-table-column prop="person" label="姓名" width="110" />
            <el-table-column prop="role" label="角色" width="120" />
            <el-table-column prop="project_name" label="登录项目" min-width="160" />
            <el-table-column label="登录时间" width="170">
              <template #default="{ row }">{{ formatDateTime(row.login_at) }}</template>
            </el-table-column>
            <el-table-column label="在线时长" width="120">
              <template #default="{ row }">{{ formatDuration(row.online_seconds) }}</template>
            </el-table-column>
            <el-table-column label="最后活跃" width="170">
              <template #default="{ row }">{{ formatDateTime(row.last_seen_at) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="100" fixed="right">
              <template #default="{ row }">
                <el-button link type="danger" size="small" @click="kickSession(row)">强制下线</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!monitor?.users?.online?.sessions?.length" description="当前没有在线用户" />
        </template>
        <el-empty v-else description="请选择公司过滤条件后查看用户监控" />
      </el-tab-pane>

      <!-- ========== 系统状态监控 ========== -->
      <el-tab-pane v-if="canSystemMonitor" label="系统状态监控" name="monitor">
        <div class="toolbar">
          <el-button type="primary" :loading="monitorLoading" @click="loadMonitor">刷新</el-button>
          <el-switch v-model="monitorAutoRefresh" active-text="每 30 秒自动刷新" @change="toggleMonitorAuto" />
          <span class="tip">最后更新：{{ monitorUpdatedAt || '—' }}</span>
        </div>
        <el-card shadow="never" header="访问连接配置" style="margin-bottom: 16px">
          <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 12px"
            title="配置按“服务监听 → PostgreSQL → Redis缓存”分组；保存后需重启后端服务生效，端口还需与实际服务监听端口一致。密码类配置不展示、不在本面板修改。" />
          <el-row :gutter="20">
            <el-col :xs="24" :lg="8">
              <div class="config-group-title">1. 服务监听</div>
              <el-form label-position="top" @submit.prevent>
                <el-form-item label="服务端口 APP_PORT">
                  <el-input-number v-model="portConfig.server.appPort" :min="1" :max="65535"
                    controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-form>
              <el-descriptions :column="1" border size="small">
                <el-descriptions-item label="监听地址">{{ portConfig.server.listenAddress }}（固定）</el-descriptions-item>
                <el-descriptions-item label="运行环境">{{ portConfig.server.env }}</el-descriptions-item>
                <el-descriptions-item label="访问组合">{{ serverAccessCombo }}</el-descriptions-item>
              </el-descriptions>
            </el-col>
            <el-col :xs="24" :lg="10">
              <div class="config-group-title">2. PostgreSQL 数据库</div>
              <el-form label-position="top" @submit.prevent>
                <el-form-item label="主机 POSTGRES_HOST">
                  <el-input v-model="portConfig.database.host" placeholder="localhost" />
                </el-form-item>
                <el-row :gutter="8">
                  <el-col :span="12">
                    <el-form-item label="端口 POSTGRES_PORT">
                      <el-input-number v-model="portConfig.database.port" :min="1" :max="65535"
                        controls-position="right" style="width: 100%" />
                    </el-form-item>
                  </el-col>
                  <el-col :span="12">
                    <el-form-item label="连接池上限 PG_POOL_MAX">
                      <el-input-number v-model="portConfig.database.poolMax" :min="1" :max="200"
                        controls-position="right" style="width: 100%" />
                    </el-form-item>
                  </el-col>
                </el-row>
                <el-row :gutter="8">
                  <el-col :span="12">
                    <el-form-item label="库名 POSTGRES_DB">
                      <el-input v-model="portConfig.database.name" placeholder="issue_tracker" />
                    </el-form-item>
                  </el-col>
                  <el-col :span="12">
                    <el-form-item label="用户 POSTGRES_USER">
                      <el-input v-model="portConfig.database.user" placeholder="issue" />
                    </el-form-item>
                  </el-col>
                </el-row>
              </el-form>
              <div class="tip">连接组合：{{ dbConnectionCombo }}</div>
            </el-col>
            <el-col :xs="24" :lg="6">
              <div class="config-group-title">3. Redis 缓存（可选）</div>
              <el-form label-position="top" @submit.prevent>
                <el-form-item label="启用 REDIS_ENABLED">
                  <el-switch v-model="portConfig.redis.enabled" />
                </el-form-item>
                <el-form-item label="主机 REDIS_HOST">
                  <el-input v-model="portConfig.redis.host" placeholder="localhost" />
                </el-form-item>
                <el-form-item label="端口 REDIS_PORT">
                  <el-input-number v-model="portConfig.redis.port" :min="1" :max="65535"
                    controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-form>
              <div class="tip">连接组合：{{ redisConnectionCombo }}</div>
            </el-col>
          </el-row>
          <div class="config-footer">
            <span class="tip">配置文件：{{ portConfig.envFile }}；密码类配置请在服务端环境文件中维护</span>
            <el-button type="primary" :loading="portSaving" @click="savePortSettings">保存连接配置</el-button>
          </div>
        </el-card>
        <el-row :gutter="16">
          <el-col :xs="24" :md="12">
            <el-card shadow="never" header="数据库监控">
              <el-descriptions v-if="monitor" :column="1" border size="small">
                <el-descriptions-item label="数据库">{{ monitor.database.name }}</el-descriptions-item>
                <el-descriptions-item label="版本">PostgreSQL {{ monitor.database.version }}</el-descriptions-item>
                <el-descriptions-item label="库大小">{{ monitor.database.size_pretty }}</el-descriptions-item>
                <el-descriptions-item label="数据库连接">
                  {{ monitor.database.connections }} / {{ monitor.database.max_connections }}
                </el-descriptions-item>
                <el-descriptions-item label="应用连接池">
                  总数 {{ monitor.database.pool.total }} · 空闲 {{ monitor.database.pool.idle }}
                  · 等待 {{ monitor.database.pool.waiting }} · 上限 {{ monitor.database.pool.max }}
                </el-descriptions-item>
              </el-descriptions>
              <el-empty v-else description="暂无数据" />
            </el-card>
          </el-col>
          <el-col :xs="24" :md="12">
            <el-card shadow="never" header="服务器资源占用监控">
              <el-descriptions v-if="monitor" :column="1" border size="small">
                <el-descriptions-item label="主机">{{ monitor.server.hostname }}</el-descriptions-item>
                <el-descriptions-item label="平台">{{ monitor.server.platform }} · Node {{ monitor.server.node }}</el-descriptions-item>
                <el-descriptions-item label="进程运行时间">{{ formatUptime(monitor.server.uptime_seconds) }}</el-descriptions-item>
                <el-descriptions-item label="CPU">
                  {{ monitor.server.cpu_count }} 核 · 1 分钟负载 {{ monitor.server.cpu_load_1m }}
                </el-descriptions-item>
                <el-descriptions-item label="系统内存">
                  已用 {{ monitor.server.memory_used_percent }}% · 共 {{ monitor.server.memory_total_mb }} MB
                </el-descriptions-item>
                <el-descriptions-item label="进程内存">
                  RSS {{ monitor.server.process_rss_mb }} MB · Heap {{ monitor.server.process_heap_used_mb }} MB
                </el-descriptions-item>
              </el-descriptions>
              <el-empty v-else description="暂无数据" />
            </el-card>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- ========== 系统备份 ========== -->
      <el-tab-pane v-if="canBackup" label="系统备份" name="backup">
        <div class="toolbar">
          <el-button :loading="backupLoading" @click="loadBackup">刷新</el-button>
          <el-radio-group v-model="backupManual.scope">
            <el-radio-button value="all">全量备份</el-radio-button>
            <el-radio-button value="projects">按项目备份</el-radio-button>
          </el-radio-group>
          <el-select v-if="backupManual.scope === 'projects'" v-model="backupManual.projects" multiple filterable
            collapse-tags clearable placeholder="选择备份项目" style="width:280px">
            <el-option v-for="p in backupProjectOptions" :key="p.value" :value="p.value" :label="p.label" />
          </el-select>
          <el-input v-model="backupManual.backup_dir" clearable maxlength="500" style="width:320px"
            placeholder="存放目录（留空用默认）">
            <template #append><el-button @click="openPathPicker('manual')">选择</el-button></template>
          </el-input>
          <el-button type="primary" :loading="backupRunning" @click="runManualBackup">立即备份</el-button>
        </div>
        <el-alert type="warning" :closable="false" show-icon style="margin-bottom:12px"
          title="仅系统管理员可操作；备份目录可通过“选择”按钮浏览服务端磁盘目录，留空使用默认 backups 目录；备份目录不能指向项目根、Web、上传或源码目录；恢复前请先保存现场。" />

        <el-row :gutter="16">
          <el-col :xs="24" :md="10">
            <el-card shadow="never" header="自动备份配置">
              <el-form label-width="110px" class="backup-config-form">
                <el-form-item label="启用自动备份">
                  <el-switch v-model="backupConfig.enabled" />
                </el-form-item>
                <el-form-item label="备份范围">
                  <el-radio-group v-model="backupConfig.scope">
                    <el-radio-button value="all">全部数据</el-radio-button>
                    <el-radio-button value="projects">指定项目</el-radio-button>
                  </el-radio-group>
                </el-form-item>
                <el-form-item v-if="backupConfig.scope === 'projects'" label="备份项目">
                  <el-select v-model="backupConfig.projects" multiple filterable collapse-tags clearable
                    placeholder="选择自动备份项目" style="width:100%">
                    <el-option v-for="p in backupProjectOptions" :key="p.value" :value="p.value" :label="p.label" />
                  </el-select>
                </el-form-item>
                <el-form-item label="执行频率">
                  <el-radio-group v-model="backupConfig.frequency">
                    <el-radio-button value="daily">每天</el-radio-button>
                    <el-radio-button value="interval">间隔</el-radio-button>
                  </el-radio-group>
                </el-form-item>
                <el-form-item v-if="backupConfig.frequency === 'daily'" label="执行时间">
                  <div class="backup-inline">
                    <el-input-number v-model="backupConfig.hour" :min="0" :max="23" controls-position="right" />
                    <span>时</span>
                    <el-input-number v-model="backupConfig.minute" :min="0" :max="59" controls-position="right" />
                    <span>分</span>
                  </div>
                </el-form-item>
                <el-form-item v-else label="间隔小时">
                  <el-input-number v-model="backupConfig.interval_hours" :min="1" :max="720" controls-position="right" />
                </el-form-item>
                <el-form-item label="备份目录">
                  <div style="width:100%">
                    <el-input v-model="backupConfig.backup_dir" clearable maxlength="500"
                      placeholder="留空使用默认 backups 目录">
                      <template #append><el-button @click="openPathPicker('auto')">选择</el-button></template>
                    </el-input>
                    <div class="tip" style="margin-top:4px">可点“选择”浏览服务端磁盘目录；也可直接输入相对路径或绝对路径。</div>
                  </div>
                </el-form-item>
                <el-form-item label="保留天数">
                  <el-input-number v-model="backupConfig.retention_days" :min="1" :max="365" controls-position="right" />
                </el-form-item>
                <el-form-item label="下次执行">
                  <span class="tip">{{ formatDateTime(backupConfig.next_run_at) }}</span>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" :loading="backupSaving" @click="saveBackupSettings">保存自动备份配置</el-button>
                </el-form-item>
              </el-form>
            </el-card>
          </el-col>
          <el-col :xs="24" :md="14">
            <el-card shadow="never" header="备份概览">
              <div class="status-counts">
                <div class="status-count"><div class="label">备份总数</div><div class="value primary">{{ backupStats.total || 0 }}</div></div>
                <div class="status-count"><div class="label">成功</div><div class="value success">{{ backupStats.success || 0 }}</div></div>
                <div class="status-count"><div class="label">失败</div><div class="value warning">{{ backupStats.failed || 0 }}</div></div>
                <div class="status-count"><div class="label">占用空间</div><div class="value">{{ formatBytes(backupStats.total_bytes) }}</div></div>
              </div>
              <div class="tip" style="margin-top:10px">最近成功备份：{{ formatDateTime(backupStats.last_success_at) }}</div>
            </el-card>
            <el-card shadow="never" header="备份记录" style="margin-top:16px">
              <div class="toolbar">
                <el-input v-model="restoreFilePath" readonly clearable style="width:380px"
                  placeholder="选择备份文件后可按文件恢复">
                  <template #append><el-button @click="openPathPicker('restore')">选择文件</el-button></template>
                </el-input>
                <el-button type="danger" :disabled="!restoreFilePath" @click="restoreByFilePath">恢复选中文件</el-button>
              </div>
              <el-table :data="backupRecords" size="small" border max-height="360">
                <el-table-column prop="id" label="编号" width="70" />
                <el-table-column label="方式" width="80">
                  <template #default="{ row }">{{ row.mode === 'auto' ? '自动' : '手工' }}</template>
                </el-table-column>
                <el-table-column label="范围" min-width="150">
                  <template #default="{ row }">{{ row.scope === 'all' ? '全部数据' : projectLabels(row.projects) }}</template>
                </el-table-column>
                <el-table-column label="存放目录" min-width="150" show-overflow-tooltip>
                  <template #default="{ row }">{{ row.backup_dir || '默认目录' }}</template>
                </el-table-column>
                <el-table-column label="状态" width="90">
                  <template #default="{ row }">
                    <el-tag :type="row.status === 'success' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'" size="small">
                      {{ row.status === 'success' ? '成功' : row.status === 'failed' ? '失败' : '进行中' }}
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="大小" width="90">
                  <template #default="{ row }">{{ formatBytes(row.size_bytes) }}</template>
                </el-table-column>
                <el-table-column label="开始时间" width="170">
                  <template #default="{ row }">{{ formatDateTime(row.started_at) }}</template>
                </el-table-column>
                <el-table-column prop="triggered_by" label="触发人" width="120" />
                <el-table-column label="操作" width="200" fixed="right">
                  <template #default="{ row }">
                    <el-button link type="primary" size="small" :disabled="row.status !== 'success'"
                      @click="downloadBackupRecord(row)">下载</el-button>
                    <el-button link type="warning" size="small" :disabled="row.status !== 'success'"
                      @click="restoreBackupRecord(row)">恢复</el-button>
                    <el-button link type="danger" size="small"
                      :disabled="row.status === 'running' || backupDeletingId === row.id"
                      :loading="backupDeletingId === row.id"
                      @click="removeBackupRecord(row)">删除</el-button>
                  </template>
                </el-table-column>
              </el-table>
              <el-empty v-if="!backupRecords.length" description="暂无备份记录" />
            </el-card>
          </el-col>
        </el-row>
      </el-tab-pane>

      <!-- ========== 许可管理 ========== -->
      <el-tab-pane v-if="canLicense" label="许可管理" name="license">
        <LicenseManager />
      </el-tab-pane>
    </el-tabs>
    <el-empty v-if="!canSecurity && !canArchive && !canAlert && !canMonitor && !canBackup && !canLicense" description="当前账号暂无用户与权限相关操作权限" />

    <!-- 用户编辑 -->
    <el-dialog v-model="userDialog" :title="editingUser ? `编辑用户 ${editingUser.username}` : '新增用户'" width="520px">
      <el-alert v-if="isPersonnelUser" type="info" :closable="false" show-icon style="margin-bottom:12px"
        :title="`该账号由人员档案 ${editingUser.personnel_code} 下推，用户名/姓名/所属项目请在人员档案中修改后同步`" />
      <el-form :model="userForm" label-width="90px">
        <el-form-item label="用户名" required>
          <el-input v-model="userForm.username" :disabled="!!editingUser" placeholder="登录账号" />
        </el-form-item>
        <el-form-item :label="editingUser ? '新密码' : '密码'" :required="!editingUser">
          <el-input v-model="userForm.password" type="password" show-password
            :placeholder="editingUser ? '留空则不修改' : '至少 6 位'" />
        </el-form-item>
        <el-form-item label="姓名">
          <div style="width:100%">
            <el-select v-model="userForm.personnel_code" filterable clearable :disabled="isPersonnelUser"
              style="width:100%" placeholder="同一公司下姓名不允许重复" @change="onUserPersonnelChange">
              <el-option v-for="p in personnelOptions" :key="p.value" :value="p.value" :label="p.label" />
            </el-select>
            <div class="tip" style="margin-top:4px">同一公司下姓名不允许重复；人员下推账号请在人员档案中修改</div>
          </div>
        </el-form-item>
        <el-form-item label="人员编码">
          <el-input v-model="userForm.personnel_code" disabled placeholder="选择姓名后自动带出" />
        </el-form-item>
        <el-form-item label="角色" required>
          <el-select v-model="userForm.role_code" style="width:100%">
            <el-option v-for="r in selectableRoles" :key="r.code" :value="r.code" :label="`${r.code} ${r.name}`" />
          </el-select>
        </el-form-item>
        <el-form-item label="所属项目" :required="userProjectRequired">
          <div style="width:100%">
            <el-select v-model="userForm.projects" multiple filterable collapse-tags clearable :disabled="isPersonnelUser"
              style="width:100%" :placeholder="userProjectPlaceholder">
              <el-option v-for="p in projectSelectOptions" :key="p.value" :value="p.value" :label="p.label" />
            </el-select>
            <div class="tip" style="margin-top:4px">
              {{ userProjectRequired ? '当前登录角色非系统管理员，所属项目必填' : '当前登录角色为系统管理员，可不填' }}
              <span v-if="isPersonnelUser">；人员下推账号请到人员档案修改</span>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="所属公司" :required="userProjectRequired">
          <div style="width:100%">
            <el-input v-model="userForm.company_name" maxlength="128" disabled
              placeholder="根据所选项目自动带出" />
            <div class="tip" style="margin-top:4px">
              {{ userProjectRequired ? '必填' : '系统管理员可不填' }}；按所选项目自动带出，多个项目以、分隔<span v-if="isPersonnelUser">；人员下推账号以人员档案为准</span>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="userForm.status">
            <el-radio value="启用">启用</el-radio>
            <el-radio value="停用">停用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="系统预置">
          <el-switch v-model="userForm.preset" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="userDialog = false">取消</el-button>
        <el-button type="primary" @click="saveUser">保存</el-button>
      </template>
    </el-dialog>

    <!-- 角色编辑 -->
    <el-dialog v-model="roleDialog" :title="editingRole ? `编辑角色 ${editingRole.code}` : '新增角色'" width="480px">
      <el-form label-width="90px">
        <el-form-item label="编码" required>
          <el-input v-model="roleForm.code" :disabled="!!editingRole" placeholder="如 R06" />
        </el-form-item>
        <el-form-item label="角色名" required>
          <el-input v-model="roleForm.name" />
        </el-form-item>
        <el-form-item label="所属项目" :required="roleProjectRequired">
          <div style="width:100%">
            <el-select v-model="roleForm.projects" multiple filterable collapse-tags clearable style="width:100%"
              :placeholder="roleProjectPlaceholder">
              <el-option v-for="p in projectSelectOptions" :key="p.value" :value="p.value" :label="p.label" />
            </el-select>
            <div class="tip" style="margin-top:4px">
              {{ roleProjectRequired ? '当前登录角色非系统管理员，所属项目必填' : '当前登录角色为系统管理员，可不填' }}
            </div>
          </div>
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="roleForm.desc" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item label="外部角色">
          <el-switch v-model="roleForm.external" />
        </el-form-item>
        <el-form-item label="颜色">
          <el-color-picker v-model="roleForm.color" />
        </el-form-item>
        <el-form-item label="系统预置">
          <el-switch v-model="roleForm.preset" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="roleDialog = false">取消</el-button>
        <el-button type="primary" :loading="roleSaving" @click="saveRoleArchive">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="matrixCopyDialog" title="复制角色菜单权限" width="480px" destroy-on-close>
      <div class="tip" style="margin-bottom:12px">
        来源：{{ matrixTargetProject ? projectLabel(matrixTargetProject) : '—' }} / {{ roleName(matrixTargetRoles[0] || '') }}。
        仅可复制到当前项目范围内可编辑的非管理员角色。
      </div>
      <el-select v-model="matrixCopyTargets" multiple collapse-tags collapse-tags-tooltip filterable clearable
        placeholder="选择目标角色" style="width:100%">
        <el-option v-for="r in matrixCopyRoleOptions" :key="r.code" :value="r.code" :label="`${r.code} ${r.name}`" />
      </el-select>
      <template #footer>
        <el-button @click="matrixCopyDialog = false">取消</el-button>
        <el-button type="primary" :loading="matrixCopySaving" :disabled="!matrixCopyTargets.length"
          @click="copyMatrixPerms">确认复制</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="buttonCopyDialog" title="复制角色按钮权限" width="480px" destroy-on-close>
      <div class="tip" style="margin-bottom:12px">
        来源：{{ buttonDataProjects[0] ? projectLabel(buttonDataProjects[0]) : '—' }} / {{ roleName(buttonDataRoles[0] || '') }}。
        将同时复制按钮权限和字段权限，仅可复制到当前项目范围内可编辑的非管理员角色。
      </div>
      <el-select v-model="buttonCopyTargets" multiple collapse-tags collapse-tags-tooltip filterable clearable
        placeholder="选择目标角色" style="width:100%">
        <el-option v-for="r in buttonCopyRoleOptions" :key="r.code" :value="r.code" :label="`${r.code} ${r.name}`" />
      </el-select>
      <template #footer>
        <el-button @click="buttonCopyDialog = false">取消</el-button>
        <el-button type="primary" :loading="buttonCopySaving" :disabled="!buttonCopyTargets.length"
          @click="copyButtonPerms">确认复制</el-button>
      </template>
    </el-dialog>

    <BackupPathPicker v-model="pathPickerVisible" :mode="pathPickerMode" :title="pathPickerTitle"
      :initial-path="pathPickerInitial" @confirm="onPathPickerConfirm" />
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
.tip { font-size: 12px; color: var(--el-text-color-secondary); }
.button-data-groups { min-height: 180px; }
.bd-group-hd { display: flex; align-items: center; justify-content: space-between; font-weight: 600; }
.bd-label { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 8px; }
.bd-checks { display: flex; flex-wrap: wrap; gap: 4px 18px; }
.bd-code { margin-left: 4px; font-size: 11px; color: var(--el-text-color-placeholder); }
.bd-tabs { min-height: 360px; }
.bd-section { margin-bottom: 12px; }
.status-counts { display: flex; flex-wrap: wrap; gap: 12px; }
.status-count { flex: 1 1 130px; padding: 12px 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-blank); }
.status-count .label { font-size: 12px; color: var(--el-text-color-secondary); }
.status-count .value { margin-top: 6px; font-size: 22px; font-weight: 600; }
.status-count .value.success { color: var(--el-color-success); }
.status-count .value.warning { color: var(--el-color-warning); }
.status-count .value.primary { color: var(--el-color-primary); }
.monitor-section-title { margin: 14px 0 8px; font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.config-group-title { margin-bottom: 12px; padding-left: 8px; border-left: 3px solid var(--el-color-primary); font-size: 13px; font-weight: 600; }
.config-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--el-border-color-lighter); }
.settings-sub-tabs { margin-top: 4px; }
.matrix-wrap { overflow-x: auto; }
.matrix { width: 100%; border-collapse: collapse; font-size: 12px; min-width: 880px; }
.matrix th, .matrix td { border: 1px solid var(--el-border-color-lighter); padding: 6px 8px; }
.matrix th { background: var(--el-fill-color-light); }
.matrix .first { text-align: left; width: 220px; }
.matrix th.first { width: 220px; }
.role-hd { font-weight: 600; }
.role-sub { font-size: 11px; color: var(--el-text-color-secondary); font-weight: 400; }
.backup-config-form { margin-top: 4px; }
.backup-inline { display: flex; align-items: center; gap: 8px; }
.backup-inline .el-input-number { width: 110px; }
.role-ops { margin-top: 2px; }
.matrix .cell { text-align: center; }
.group-row td { background: var(--el-fill-color-lighter); font-weight: 600; text-align: left; }
.code { font-family: monospace; color: var(--el-color-primary); margin-right: 6px; }
.name { font-weight: 500; }
.desc { font-size: 11px; color: var(--el-text-color-secondary); }
.no-assign-row { opacity: 0.6; }
.no-assign-tag { margin-left: 6px; font-size: 11px; color: var(--el-color-danger); border: 1px solid var(--el-color-danger); border-radius: 3px; padding: 0 4px; }
.default-password-eye { cursor: pointer; }
</style>
