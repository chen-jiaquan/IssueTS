import http, { postForm, downloadBlob } from './http'

// 项目 / 产品 / 人员 / 字典 / 角色（写操作由后端按二级菜单权限位把关）
export const listProjects = (includePending = false) =>
  http.get('/archives/projects', includePending ? { params: { includePending: 1 } } : {})
export const createProject = (d) => http.post('/archives/projects', d)
export const updateProject = (code, d) => http.put(`/archives/projects/${code}`, d)
export const deleteProject = (code) => http.delete(`/archives/projects/${code}`)

export const listProjectPlanCalendars = () => http.get('/archives/project-plan-calendars')
export const saveProjectPlanCalendar = (year, data) =>
  http.put(`/archives/project-plan-calendars/${year}`, data)
export const deleteProjectPlanCalendar = (project, year) =>
  http.delete(`/archives/project-plan-calendars/${encodeURIComponent(project)}/${year}`)
export const deleteProjectPlanCalendarYear = (year) =>
  http.delete(`/archives/project-plan-calendars/${year}`)
export const fetchProjectPlanCalendarGov = (year) => http.get(`/archives/project-plan-calendars/gov/${year}`)

export const listProducts = () => http.get('/archives/products')
export const createProduct = (d) => http.post('/archives/products', d)
export const updateProduct = (code, d) => http.put(`/archives/products/${code}`, d)
export const deleteProduct = (code) => http.delete(`/archives/products/${code}`)

export const listPersonnel = () => http.get('/archives/personnel')
export const createPersonnel = (d) => http.post('/archives/personnel', d)
export const updatePersonnel = (code, d) => http.put(`/archives/personnel/${code}`, d)
export const deletePersonnel = (code) => http.delete(`/archives/personnel/${code}`)
export const batchAssignPersonnelProjects = (d) => http.put('/archives/personnel/batch-projects', d)

// 项目档案导入/导出统一走 http 实例
export const exportProjects = () => downloadBlob('/archives/projects/export')
const postProjectFile = (url, fd) => postForm(url, fd)
export const projectImportFields = () => http.get('/archives/projects/import/fields')
export const readProjectHeaders = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return postProjectFile('/archives/projects/import/headers', fd)
}
export const importProjects = (file, mapping) => {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('mapping', JSON.stringify(mapping || {}))
  return postProjectFile('/archives/projects/import', fd)
}

// 人员档案导入/导出统一走 http 实例
export const exportPersonnel = () => downloadBlob('/archives/personnel/export')
const postPersonnelFile = (url, fd) => postForm(url, fd)
export const personnelImportFields = () => http.get('/archives/personnel/import/fields')
export const readPersonnelHeaders = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return postPersonnelFile('/archives/personnel/import/headers', fd)
}
export const importPersonnel = (file, mapping) => {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('mapping', JSON.stringify(mapping || {}))
  return postPersonnelFile('/archives/personnel/import', fd)
}

export const listDictItems = (dictKey) =>
  http.get('/archives/dict-items', dictKey ? { params: { dict_key: dictKey } } : {})
export const createDictItem = (d) => http.post('/archives/dict-items', d)
export const updateDictItem = (id, d) => http.put(`/archives/dict-items/${id}`, d)
export const deleteDictItem = (id) => http.delete(`/archives/dict-items/${id}`)

export const listCustomFields = () => http.get('/archives/custom-fields')
export const createCustomField = (d) => http.post('/archives/custom-fields', d)
export const updateCustomField = (key, d) => http.put(`/archives/custom-fields/${key}`, d)
export const deleteCustomField = (key) => http.delete(`/archives/custom-fields/${key}`)

export const getRequiredFields = (project, module = 'issue') =>
  http.get('/archives/required-fields', { params: { ...(project ? { project } : {}), module } })
export const getRequiredFieldRules = (module = 'issue') =>
  http.get('/archives/required-fields/rules', { params: { module } })
export const putRequiredFields = (fields, project, module = 'issue') =>
  http.put('/archives/required-fields', { fields }, { params: { ...(project ? { project } : {}), module } })

export const listNoticeTypes = () => http.get('/archives/notice-types')
export const createNoticeType = (d) => http.post('/archives/notice-types', d)
export const updateNoticeType = (id, d) => http.put(`/archives/notice-types/${id}`, d)
export const deleteNoticeType = (id) => http.delete(`/archives/notice-types/${id}`)

export const listTodoPrios = () => http.get('/archives/todo-prios')
export const createTodoPrio = (d) => http.post('/archives/todo-prios', d)
export const updateTodoPrio = (code, d) => http.put(`/archives/todo-prios/${code}`, d)
export const deleteTodoPrio = (code) => http.delete(`/archives/todo-prios/${code}`)

export const listAlertRuleOptions = (module) => http.get('/archives/alert-rule-options', { params: { module } })
export const listAlertRules = (project, module) => http.get('/archives/alert-rules', {
  params: { ...(project?.length ? { project: project.join(',') } : {}), module },
})
export const createAlertRule = (d) => http.post('/archives/alert-rules', d)
export const putAlertRule = (d) => http.put('/archives/alert-rules', d)
export const deleteAlertRule = (id) => http.delete(`/archives/alert-rules/${id}`)

export const listRoles = () => http.get('/archives/roles')
export const createRole = (d) => http.post('/archives/roles', d)
export const updateRole = (code, d) => http.put(`/archives/roles/${code}`, d)
export const deleteRole = (code) => http.delete(`/archives/roles/${code}`)
