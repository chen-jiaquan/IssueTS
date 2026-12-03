import http from './http'

const monitorParams = (projects, companies) => {
  const codes = Array.isArray(projects) ? projects : projects ? [projects] : []
  const names = (Array.isArray(companies) ? companies : companies ? [companies] : [])
    .map((name) => String(name ?? '').trim()).filter(Boolean)
  const params = {}
  if (codes.length) params.project = codes.join(',')
  if (names.length) params.company = [...new Set(names)].join(',')
  return Object.keys(params).length ? { params } : {}
}

export const getMonitorStatus = (projects, companies) => http.get('/monitor/status', monitorParams(projects, companies))
export const kickOnlineSession = (id) => http.post(`/monitor/sessions/${id}/kick`)
export const getPortConfig = () => http.get('/monitor/ports')
export const updatePortConfig = (data) => http.put('/monitor/ports', data)
export const getIdleTimeout = (projects) => http.get('/config/settings/idle-timeout', monitorParams(projects))
export const updateIdleTimeout = (minutes, projects) =>
  http.put('/config/settings/idle-timeout', { value: minutes, projects })
