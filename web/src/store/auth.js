import { defineStore } from 'pinia'
import {
  login as apiLogin, logout as apiLogout, me as apiMe, changePassword as apiChangePassword,
} from '@/api/auth'
import { tokens } from '@/api/http'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null, // { id, username, person, role, perms: [], projects: []|['ALL'] }
    loginProject: tokens.loginProject || null, // 登录时选择的项目，用于各页面项目过滤默认值
    loginCompany: tokens.loginCompany || null, // 登录时选择的公司，用于按公司过滤的默认值
    idleTimeoutMinutes: 30, // 无操作自动下线时间（分钟），由登录态接口下发
    mustChangePassword: false, // 首次登录/管理员重置后强制改密
  }),
  getters: {
    isLoggedIn: (s) => !!s.user,
    isSystemAdmin: (s) => s.user?.role_code === 'R01' || s.user?.role === '管理员',
    perms: (s) => s.user?.perms ?? [],
    buttonPermissions: (s) => s.user?.button_permissions ?? [],
    fieldPermissions: (s) => Object.fromEntries(
      (s.user?.field_permissions || []).map((r) => [`${r.module}:${r.field_key}`, r.mode])),
    defaultProject: (s) => s.loginProject || '',
    defaultProjects: (s) => (s.loginProject ? [s.loginProject] : []),
    // 可见项目范围：用户档案显式配置的项目优先；仅当未配置项目(空)时才用 PROJECT_ALL 兜底
    scope: (s) => {
      if (!s.user) return []
      const projects = s.user.projects || []
      if (projects.includes('ALL')) return null
      if (projects.length) return projects
      return s.user.perms.includes('PROJECT_ALL') ? null : []
    },
  },
  actions: {
    has(perm) {
      if (Array.isArray(perm)) return perm.some((p) => this.perms.includes(p))
      return this.perms.includes(perm)
    },
    hasButton(perm) {
      if (Array.isArray(perm)) return perm.some((p) => this.buttonPermissions.includes(p))
      return this.buttonPermissions.includes(perm)
    },
    canEditField(module, field) {
      return this.fieldPermissions[`${module}:${field}`] !== 'readonly'
    },
    async login(username, password, project, company, forceLogout = false) {
      const data = await apiLogin(username, password, project, company, forceLogout)
      tokens.save(data.accessToken)
      tokens.saveLoginProject(data.loginProject || project || null)
      this.loginProject = data.loginProject || project || null
      this.loginCompany = data.loginCompany || String(company || '').trim() || null
      tokens.saveLoginCompany(this.loginCompany)
      this.user = data.user
      this.mustChangePassword = !!(data.mustChangePassword ?? data.user?.must_change_password)
      this.idleTimeoutMinutes = data.idleTimeoutMinutes || 30
      return data.user
    },
    // Token 刷新成功后同步最新用户档案（含角色权限），避免旧权限矩阵残留。
    setUser(user) {
      this.user = user
      this.mustChangePassword = !!user?.must_change_password
      this.loginProject = user?.loginProject || this.loginProject
      tokens.saveLoginProject(this.loginProject)
      this.loginCompany = user?.loginCompany || this.loginCompany
      tokens.saveLoginCompany(this.loginCompany)
    },
    async changePassword(oldPassword, newPassword) {
      await apiChangePassword(oldPassword, newPassword)
      this.mustChangePassword = false
      if (this.user) this.user.must_change_password = false
    },
    setIdleTimeoutMinutes(minutes) {
      const value = Number(minutes)
      this.idleTimeoutMinutes = Number.isInteger(value) && value >= 1 && value <= 10080 ? value : 30
    },
    // 应用启动/路由守卫调用：有令牌但无档案时拉取
    async fetchMe() {
      if (!tokens.access) return null
      try {
        const user = await apiMe()
        this.user = user
        this.mustChangePassword = !!user?.must_change_password
        this.idleTimeoutMinutes = user?.idleTimeoutMinutes || 30
        this.loginProject = user?.loginProject || tokens.loginProject
        tokens.saveLoginProject(this.loginProject)
        this.loginCompany = user?.loginCompany || tokens.loginCompany
        tokens.saveLoginCompany(this.loginCompany)
        return this.user
      } catch {
        this.clearSession()
        return null
      }
    },
    // 本地清除登录态：令牌失效/被强制下线等自动登出场景调用，不走退出接口。
    clearSession() {
      tokens.clear()
      this.user = null
      this.loginProject = null
      this.loginCompany = null
      this.idleTimeoutMinutes = 30
      this.mustChangePassword = false
    },
    async logout() {
      try { await apiLogout() } catch { /* 令牌已失效视为登出成功 */ }
      this.clearSession()
    },
  },
})
