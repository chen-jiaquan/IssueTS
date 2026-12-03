import http from './http'

export const loginProjects = (username, password) =>
  http.post('/auth/login-projects', { username, password })
export const login = (username, password, project, company, forceLogout = false) =>
  http.post('/auth/login', { username, password, project: project || '', company: company || '', forceLogout })
// Refresh Token 由后端 HttpOnly Cookie 携带，前端不再传输或存储。
export const logout = () => http.post('/auth/logout')
export const changePassword = (oldPassword, newPassword) =>
  http.post('/auth/change-password', { old_password: oldPassword, new_password: newPassword })
export const me = () => http.get('/auth/me')
export const heartbeat = () => http.get('/auth/me')
