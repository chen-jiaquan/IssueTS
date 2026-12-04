import axios from 'axios'
import { useAuthStore } from '@/store/auth'

// axios 实例：baseURL 来自环境变量（.env: VITE_API_BASE，默认走 Vite 代理）
const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 15000,
  // Refresh Token 存放在后端下发的 HttpOnly Cookie，同源请求自动携带；跨域时需带上凭证。
  withCredentials: true,
})

let autoLogoutNotified = false
let refreshPromise = null

const DEFAULT_IMPORT_CONFIG = Object.freeze({ max_mb: 20, timeout_seconds: 15 })
const IMPORT_CONFIG_TTL_MS = 30 * 1000
const TIMEOUT_MESSAGE = '请求超时，请缩小范围或联系管理员调整超时设置'

const getHeader = (headers, name) => {
  if (typeof headers?.get === 'function') return headers.get(name)
  return headers?.[name] || headers?.[name.toLowerCase()] || ''
}

const parseContentDisposition = (value) => {
  const text = String(value || '')
  if (!text) return ''
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(text)?.[1]
  if (encoded) {
    try { return decodeURIComponent(encoded.trim().replace(/^"|"$/g, '')) } catch { /* 回退普通 filename */ }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(text)
  return String(plain?.[1] ?? plain?.[2] ?? '').trim()
}

const attachBlobDisposition = (blob, headers) => {
  const disposition = getHeader(headers, 'content-disposition')
  if (!blob || !disposition) return blob
  try {
    Object.defineProperty(blob, '__contentDisposition', { value: disposition, enumerable: false, configurable: true })
  } catch { /* 部分环境不允许给 Blob 挂元数据，使用调用方传入的文件名兜底 */ }
  return blob
}

const timeoutMessageOf = (err) => (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || '')))
  ? TIMEOUT_MESSAGE
  : ''

export const tokens = {
  get access() { return sessionStorage.getItem('access_token') },
  // Refresh Token 只存在于后端 HttpOnly Cookie，JS 不可读取。
  get refresh() { return null },
  get loginProject() { return sessionStorage.getItem('login_project') || null },
  saveLoginProject(project) {
    if (project) sessionStorage.setItem('login_project', project)
    else sessionStorage.removeItem('login_project')
  },
  get loginCompany() { return sessionStorage.getItem('login_company') || null },
  saveLoginCompany(company) {
    if (company) sessionStorage.setItem('login_company', company)
    else sessionStorage.removeItem('login_company')
  },
  save(access) {
    sessionStorage.setItem('access_token', access)
    // 清理旧版本遗留在 JS 可读存储中的 Refresh Token。
    sessionStorage.removeItem('refresh_token')
    autoLogoutNotified = false
  },
  clear() {
    sessionStorage.removeItem('access_token')
    sessionStorage.removeItem('refresh_token')
    sessionStorage.removeItem('login_project')
    sessionStorage.removeItem('login_company')
  },
}

function notifyAutoLogout() {
  if (autoLogoutNotified) return
  autoLogoutNotified = true
  useAuthStore().clearSession()
  window.dispatchEvent(new CustomEvent('auth:auto-logout', {
    detail: { message: '登录状态已失效，请重新登录' },
  }))
}

// 401 刷新 single-flight：并发请求共用同一次 refresh，避免重复刷新与多次自动登出通知。
function refreshAccessToken(baseURL) {
  if (refreshPromise) return refreshPromise
  refreshPromise = axios.post(
    `${baseURL || http.defaults.baseURL}/auth/refresh`,
    {},
    { timeout: 15000, withCredentials: true },
  )
    .then(({ data }) => {
      if (data?.code !== 0 || !data.data?.accessToken) return false
      const payload = data.data
      tokens.save(payload.accessToken)
      if ('loginProject' in payload) tokens.saveLoginProject(payload.loginProject)
      if ('loginCompany' in payload) tokens.saveLoginCompany(payload.loginCompany)
      const auth = useAuthStore()
      if ('loginCompany' in payload) auth.loginCompany = payload.loginCompany || null
      if (payload.user) auth.setUser(payload.user)
      if (payload.idleTimeoutMinutes) auth.setIdleTimeoutMinutes(payload.idleTimeoutMinutes)
      return true
    })
    .catch(() => false)
    .finally(() => { refreshPromise = null })
  return refreshPromise
}

http.interceptors.request.use((cfg) => {
  if (tokens.access) cfg.headers.Authorization = `Bearer ${tokens.access}`
  return cfg
})

// 统一解包 {code,message,data}；401 时静默刷新一次后重试原请求
http.interceptors.response.use(
  (res) => {
    const body = res.data
    if (res.config?.responseType === 'blob' && body instanceof Blob) {
      return attachBlobDisposition(body, res.headers)
    }
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code !== 0) {
        return Promise.reject(Object.assign(new Error(body.message || '请求失败'), {
          body,
          status: res.status,
          requestId: body?.requestId,
        }))
      }
      return body.data
    }
    return body
  },
  async (err) => {
    const cfg = err.config
    if (err.response?.status === 401 && cfg && !cfg._retried) {
      cfg._retried = true
      const hadSession = Boolean(tokens.access)
      if (await refreshAccessToken(cfg.baseURL)) return http(cfg)
      if (hadSession) notifyAutoLogout()
      else tokens.clear()
    }
    let body = err.response?.data
    let rawText = ''
    // blob 下载失败时响应体也是 Blob，需要读出其中的 JSON 错误提示。
    if (body instanceof Blob) {
      const text = await body.text()
      try { body = JSON.parse(text) } catch { body = null; rawText = text }
    }
    const requestId = body?.requestId || getHeader(err.response?.headers, 'x-request-id') || ''
    const message = timeoutMessageOf(err)
      || body?.message
      || (rawText ? rawText.slice(0, 200) : '')
      || err.message
      || '网络错误'
    return Promise.reject(Object.assign(new Error(message), {
      body,
      status: err.response?.status,
      requestId,
    }))
  },
)

// 文件导入/导出统一走同一 axios 实例：复用 baseURL、令牌刷新与错误解包。
// 导入/导出文件大小与超时由系统设置下发，带 30 秒 TTL；设置保存后 reset 立即失效。
let importConfig = { ...DEFAULT_IMPORT_CONFIG }
let importConfigPromise = null
let importConfigFetchedAt = 0

export async function ensureImportConfig() {
  const now = Date.now()
  if (importConfigPromise) return importConfigPromise
  if (importConfigFetchedAt && now - importConfigFetchedAt < IMPORT_CONFIG_TTL_MS) return importConfig
  importConfigFetchedAt = now
  importConfigPromise = http.get('/config/settings/excel-import')
    .then((cfg) => {
      if (cfg && Number(cfg.max_mb) > 0 && Number(cfg.timeout_seconds) > 0) {
        importConfig = { max_mb: Number(cfg.max_mb), timeout_seconds: Number(cfg.timeout_seconds) }
      }
      return importConfig
    })
    .catch(() => importConfig)
    .finally(() => { importConfigPromise = null })
  return importConfigPromise
}

export function resetImportConfig() {
  importConfig = { ...DEFAULT_IMPORT_CONFIG }
  importConfigPromise = null
  importConfigFetchedAt = 0
}

export const postForm = async (url, formData, params) => {
  await ensureImportConfig()
  const file = formData instanceof FormData ? formData.get('file') : null
  if (file && typeof file.size === 'number' && file.size > importConfig.max_mb * 1024 * 1024) {
    throw new Error(`文件过大（上限 ${importConfig.max_mb} MB）`)
  }
  return http.post(url, formData, {
    ...(params ? { params } : {}),
    timeout: importConfig.timeout_seconds * 1000,
  })
}

export const downloadBlob = async (url, params) => {
  await ensureImportConfig()
  return http.get(url, {
    params,
    responseType: 'blob',
    timeout: importConfig.timeout_seconds * 1000,
  })
}

export const postBlob = async (url, data) => {
  await ensureImportConfig()
  return http.post(url, data, {
    responseType: 'blob',
    timeout: importConfig.timeout_seconds * 1000,
  })
}

export function saveBlob(blob, filename = '') {
  const fromHeader = parseContentDisposition(blob?.__contentDisposition)
  const rawName = String(filename || fromHeader || 'download').trim()
  const safeName = rawName.split(/[\\/]/).pop() || 'download'
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = safeName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return safeName
}

export default http
