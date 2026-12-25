// 移动端 HTTP 客户端：基于原生 fetch（H5/WebView 可用），避免引入 axios 依赖。
// 职责：Token 注入、Refresh single-flight、错误码解析、409 会话冲突、40301 强制改密、数据范围透传。
import { secureStore } from '../../platform'

export const ERR = {
  VALIDATION: 40001,
  UNAUTHORIZED: 40101,
  FORBIDDEN: 40301,
  SCOPE: 40302,
  NOT_FOUND: 40401,
  CONFLICT: 40901,
  RATE_LIMIT: 42901,
  SERVER: 50000,
} as const

export class ApiError extends Error {
  status: number
  code: number
  details: unknown
  requestId: string

  constructor(message: string, init: { status: number; code: number; details?: unknown; requestId?: string }) {
    super(message)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.details = init.details
    this.requestId = init.requestId || ''
  }

  get isSessionConflict(): boolean {
    if (this.status !== 409) return false
    const d = this.details as { code?: string } | undefined
    return d?.code === 'SESSION_CONFLICT' || this.code === ERR.CONFLICT
  }

  get isChangePasswordRequired(): boolean {
    if (this.code !== ERR.FORBIDDEN) return false
    const d = this.details as Array<{ field?: string }> | undefined
    return Array.isArray(d) && d.some((x) => x?.field === 'must_change_password')
  }
}

// baseURL 可配置：H5 默认走同源 '/api'；本地实测可设为 'http://127.0.0.1:3002/api'。
let baseURL = '/api'
export function configureApi(options: { baseURL?: string }): void {
  if (options.baseURL) baseURL = options.baseURL.replace(/\/$/, '')
}
// 仅允许本机开发地址，供 Android 调试壳通过 ?api_base= 注入后端基址，避免任意外链劫持请求。
export function configureDevApiBase(raw: string | null | undefined): boolean {
  if (!raw) return false
  const value = raw.trim()
  if (!/^https?:\/\/(10\.0\.2\.2|10\.0\.3\.2|127\.0\.0\.1|localhost)(:\d+)?\/api\/?$/.test(value)) return false
  configureApi({ baseURL: value })
  return true
}
export function getBaseURL(): string { return baseURL }

const TOKEN_KEY = 'access_token'
const LOGIN_PROJECT_KEY = 'login_project'
const LOGIN_COMPANY_KEY = 'login_company'

export const tokens = {
  get access(): string | null { return secureStore.get(TOKEN_KEY) },
  save(access: string): void { secureStore.set(TOKEN_KEY, access) },
  get loginProject(): string | null { return secureStore.get(LOGIN_PROJECT_KEY) },
  saveLoginProject(project: string | null): void {
    if (project) secureStore.set(LOGIN_PROJECT_KEY, project)
    else secureStore.remove(LOGIN_PROJECT_KEY)
  },
  get loginCompany(): string | null { return secureStore.get(LOGIN_COMPANY_KEY) },
  saveLoginCompany(company: string | null): void {
    if (company) secureStore.set(LOGIN_COMPANY_KEY, company)
    else secureStore.remove(LOGIN_COMPANY_KEY)
  },
  clear(): void {
    secureStore.remove(TOKEN_KEY)
    secureStore.remove(LOGIN_PROJECT_KEY)
    secureStore.remove(LOGIN_COMPANY_KEY)
  },
}

type AuthEventHandler = (reason: 'refresh-failed' | 'logout') => void
const authListeners = new Set<AuthEventHandler>()
export function onAuthEvent(handler: AuthEventHandler): () => void {
  authListeners.add(handler)
  return () => authListeners.delete(handler)
}
function emit(reason: 'refresh-failed' | 'logout'): void {
  authListeners.forEach((h) => h(reason))
}

let refreshPromise: Promise<boolean> | null = null
function refreshAccess(): Promise<boolean> {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    try {
      // Refresh Token 在后端下发的 HttpOnly Cookie 中，credentials:'include' 自动携带。
      const res = await fetch(`${baseURL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: '{}',
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || body?.code !== 0 || !body.data?.accessToken) return false
      tokens.save(body.data.accessToken)
      if ('loginProject' in body.data) tokens.saveLoginProject(body.data.loginProject)
      return true
    } catch {
      return false
    }
  })().finally(() => { refreshPromise = null })
  return refreshPromise
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | null | undefined>
  auth?: boolean
  retry?: boolean
}

function buildQuery(query?: RequestOptions['query']): string {
  if (!query) return ''
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.append(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * 统一请求：解包 {code,message,data,requestId}；401 静默刷新一次后重试原请求。
 * 失败抛 ApiError，UI 依据 isSessionConflict / isChangePasswordRequired 分支处理。
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true, retry = true } = options
  const headers: Record<string, string> = { Accept: 'application/json' }
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  if (auth && tokens.access) headers.Authorization = `Bearer ${tokens.access}`

  const url = `${baseURL}${path.startsWith('/') ? path : `/${path}`}${buildQuery(query)}`
  const res = await fetch(url, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const payload = await res.json().catch(() => null)

  if (res.status === 401 && auth && retry) {
    if (await refreshAccess()) return request<T>(path, { ...options, retry: false })
    tokens.clear()
    emit('refresh-failed')
  }

  if (!res.ok || (payload && typeof payload === 'object' && 'code' in payload && payload.code !== 0)) {
    throw new ApiError(payload?.message || res.statusText || '请求失败', {
      status: res.status,
      code: payload?.code ?? res.status,
      details: payload?.details,
      requestId: payload?.requestId || res.headers?.get?.('x-request-id') || '',
    })
  }
  return (payload?.data ?? null) as T
}

export async function logout(): Promise<void> {
  try {
    await request('/auth/logout', { method: 'POST', body: {}, auth: true })
  } finally {
    tokens.clear()
    emit('logout')
  }
}

/**
 * 图片上传：POST /api/upload/image，multipart/form-data（field=file）。
 * 后端按魔数判定扩展名、上限 5MB，返回 {url,size}。不套用 JSON body 的 request。
 */
export async function uploadImage(file: Blob, name = 'image'): Promise<{ url: string; size: number }> {
  const form = new FormData()
  form.append('file', file, name)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (tokens.access) headers.Authorization = `Bearer ${tokens.access}`
  const res = await fetch(`${baseURL}/upload/image`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: form,
  })
  const payload = await res.json().catch(() => null)
  if (!res.ok || (payload && typeof payload === 'object' && 'code' in payload && payload.code !== 0)) {
    throw new ApiError(payload?.message || res.statusText || '上传失败', {
      status: res.status,
      code: payload?.code ?? res.status,
      details: payload?.details,
      requestId: payload?.requestId || '',
    })
  }
  return (payload?.data ?? { url: '', size: 0 }) as { url: string; size: number }
}
