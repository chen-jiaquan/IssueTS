// 原生小程序请求封装：与 H5 core/api/http.ts 同契约（{code,message,data,requestId}）。
// 差异：小程序 wx.request 不自动带 HttpOnly Cookie，暂不做 refresh；401 时清 token 并提示重新登录。
const app = getApp()

function buildQuery(query) {
  if (!query) return ''
  const parts = []
  Object.keys(query).forEach((key) => {
    const value = query[key]
    if (value === undefined || value === null || value === '') return
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  })
  return parts.length ? `?${parts.join('&')}` : ''
}

function request(path, options = {}) {
  const { method = 'GET', data, query, auth = true } = options
  const url = `${app.globalData.apiBase}${path.startsWith('/') ? path : `/${path}`}${buildQuery(query)}`
  const header = { Accept: 'application/json' }
  if (data !== undefined) header['Content-Type'] = 'application/json'
  if (auth && app.globalData.accessToken) header.Authorization = `Bearer ${app.globalData.accessToken}`

  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method,
      header,
      data: data === undefined ? undefined : data,
      success(res) {
        const payload = res.data
        if (res.statusCode === 401 && auth) {
          clearAuth()
          reject(new Error('登录已过期，请重新登录'))
          return
        }
        if (res.statusCode < 200 || res.statusCode >= 300 || !payload || payload.code !== 0) {
          const err = new Error((payload && payload.message) || `请求失败（${res.statusCode}）`)
          // 保留业务错误码与 details，供登录页识别 40301 强制改密、409 会话冲突等。
          err.code = payload && payload.code
          err.statusCode = res.statusCode
          err.details = payload && payload.details
          reject(err)
          return
        }
        resolve(payload.data)
      },
      fail(err) { reject(new Error(err.errMsg || '网络请求失败')) },
    })
  })
}

function saveAuth(data) {
  const token = data.accessToken || ''
  const project = data.loginProject || ''
  const user = data.user || null
  app.globalData.accessToken = token
  app.globalData.loginProject = project
  app.globalData.user = user
  wx.setStorageSync('access_token', token)
  wx.setStorageSync('login_project', project)
  wx.setStorageSync('user', user)
}

function clearAuth() {
  app.globalData.accessToken = ''
  app.globalData.loginProject = ''
  app.globalData.loginCompany = ''
  app.globalData.user = null
  wx.removeStorageSync('access_token')
  wx.removeStorageSync('login_project')
  wx.removeStorageSync('login_company')
  wx.removeStorageSync('user')
}

module.exports = { request, saveAuth, clearAuth, getToken: () => app.globalData.accessToken }
