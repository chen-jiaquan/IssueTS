import http, { postForm, downloadBlob } from './http'

// 列表：多选筛选逗号拼接
export const listIssues = (params) => http.get('/issues', { params })
// 表头筛选候选值（全量数据去重，跨页可选）
export const filterOptions = () => http.get('/issues/filter-options')
export const getIssue = (seq) => http.get(`/issues/${seq}`)
export const createIssue = (data) => http.post('/issues', data)
export const updateIssue = (seq, data) => http.put(`/issues/${seq}`, data)
export const deleteIssue = (seq) => http.delete(`/issues/${seq}`)
export const batchIssues = (seqs, patch) => http.post('/issues/batch', { seqs, patch })
export const batchDeleteIssues = (seqs) => http.post('/issues/batch-delete', { seqs })
export const assignIssue = (seq, field, value) => http.post(`/issues/${seq}/assign`, { field, value })
export const issueLogs = (seq) => http.get(`/issues/${seq}/logs`)
export const queryLogs = (params) => http.get('/logs/query', { params })

// 上传图片（返回 {url,size}）
export const uploadImage = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return http.post('/upload/image', fd)
}

// 导入/导出统一走 http 实例（含 401 静默刷新与可配置 baseURL）
export const exportIssues = (params = {}) => downloadBlob('/issues/export', params)
const postFile = (url, fd) => postForm(url, fd)
export const importFields = () => http.get('/issues/import/fields')
export const readImportHeaders = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return postFile('/issues/import/headers', fd)
}
export const importIssues = (file, mapping) => {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('mapping', JSON.stringify(mapping || {}))
  return postFile('/issues/import', fd)
}
