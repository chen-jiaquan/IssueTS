import http, { postForm, downloadBlob } from './http'

export const listPlans = (params) => http.get('/project-plans', { params })
export const updatePlan = (id, data) => http.put(`/project-plans/${id}`, data)
export const deletePlan = (id) => http.delete(`/project-plans/${id}`)
export const batchSavePlans = (rows) => http.post('/project-plans/batch', { rows })
export const planLogs = (id) => http.get(`/project-plans/${id}/logs`)

export const listPlanVersions = (project) => http.get('/project-plans/versions', { params: { project } })
export const comparePlanVersions = (project, ids) =>
  http.get('/project-plans/versions/compare', { params: { project, ids: ids.join(',') } })
export const changePlanVersion = (project, versionId) =>
  http.post('/project-plans/versions/change', { project, version_id: versionId })
export const savePlanVersion = (id) => http.post(`/project-plans/versions/${id}/save`)
export const refreshPlanVersion = (id) => http.post(`/project-plans/versions/${id}/refresh`)
export const cancelPlanVersion = (id) => http.post(`/project-plans/versions/${id}/cancel`)
export const deletePlanVersions = (project, ids) =>
  http.delete('/project-plans/versions', { params: { project, ids: ids.join(',') } })

export const getPlanColumnSettings = (project) => http.get('/project-plans/columns', { params: { project } })
export const savePlanColumnSettings = (project, visibleKeys) =>
  http.put('/project-plans/columns', { project, visible_keys: visibleKeys })

export const listCalendars = () => http.get('/project-plans/calendars')

// 导入/导出统一走 http 实例
const postFile = (url, fd) => postForm(url, fd)
export const planImportFields = () => http.get('/project-plans/import/fields')
export const readPlanImportHeaders = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return postFile('/project-plans/import/headers', fd)
}
export const importPlans = (file, mapping) => {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('mapping', JSON.stringify(mapping || {}))
  return postFile('/project-plans/import', fd)
}
export const exportPlans = (params = {}) => downloadBlob('/project-plans/export', params)
