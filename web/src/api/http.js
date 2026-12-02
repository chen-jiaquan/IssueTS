import axios from 'axios'
import { useAuthStore } from '@/store/auth'

// axios 实例：baseURL 来自环境变量（.env: VITE_API_BASE，默认走 Vite 代理）
const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 15000,
})

export const tokens = {
  get access() { return sessionStorage.getItem('access_token') },
  get refresh() { return sessionStorage.getItem('refresh_token') },
  get loginProject() { return sessionStorage.getItem('login_project') || null },
  saveLoginProject(project) {
    if (project) sessionStorage.setItem('login_project', project)
    else sessionStorage.removeItem('login_project')
  },
  save(access, refresh) {
    sessionStorage.setItem('access_token', access)
    if (refresh) sessionStorage.setItem('refresh_token', refresh)
  },
  clear() {
    sessionStorage.removeItem('access_token')
    sessionStorage.removeItem('refresh_token')
    sessionStorage.removeItem('login_project')
  },
}

http.interceptors.request.use((cfg) => {
  if (tokens.access) cfg.headers.Authorization = `Bearer ${tokens.access}`
  return cfg
})

// 统一解包 {code,message,data}；401 时静默刷新一次后重试原请求
http.interceptors.response.use(
  (res) => {
    const body = res.data
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code !== 0) return Promise.reject(Object.assign(new Error(body.message || '请求失败'), { body }))
      return body.data
    }
    return body
  },
  async (err) => {
    const cfg = err.config
    if (err.response?.status === 401 && cfg && !cfg._retried) {
      cfg._retried = true
      const rt = tokens.refresh
      if (rt) {
        try {
          // 裸 axios 避免递归拦截器
          const { data } = await axios.post(
            `${cfg.baseURL}/auth/refresh`,
            { refreshToken: rt },
            { timeout: 15000 },
          )
          if (data.code === 0) {
            tokens.save(data.data.accessToken)
            tokens.saveLoginProject(data.data.loginProject)
            if (data.data.user) useAuthStore().setUser(data.data.user)
            if (data.data.idleTimeoutMinutes) useAuthStore().setIdleTimeoutMinutes(data.data.idleTimeoutMinutes)
            return http(cfg)
          }
        } catch { /* 刷新失败走清退流程 */ }
      }
      tokens.clear()
    }
    let body = err.response?.data
    // blob 下载失败时响应体也是 Blob，需要读出其中的 JSON 错误提示。
    if (body instanceof Blob) {
      try { body = JSON.parse(await body.text()) } catch { body = null }
    }
    return Promise.reject(Object.assign(
      new Error(body?.message || err.message || '网络错误'),
      { body, status: err.response?.status },
    ))
  },
)

// 文件导入/导出统一走同一 axios 实例：复用 baseURL、令牌刷新与错误解包。
export const postForm = (url, formData, params) => http.post(url, formData, params ? { params } : {})
export const downloadBlob = (url, params) => http.get(url, { params, responseType: 'blob' })
export const postBlob = (url, data) => http.post(url, data, { responseType: 'blob' })

export default http
