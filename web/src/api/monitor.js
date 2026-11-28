import http from './http'

const projectParams = (projects) => {
  const codes = Array.isArray(projects) ? projects : projects ? [projects] : []
  return codes.length ? { params: { project: codes.join(',') } } : {}
}

export const getMonitorStatus = (projects) => http.get('/monitor/status', projectParams(projects))
export const kickOnlineSession = (id) => http.post(`/monitor/sessions/${id}/kick`)
export const getPortConfig = () => http.get('/monitor/ports')
export const updatePortConfig = (data) => http.put('/monitor/ports', data)
export const getIdleTimeout = () => http.get('/monitor/idle-timeout')
export const updateIdleTimeout = (minutes) => http.put('/monitor/idle-timeout', { minutes })
