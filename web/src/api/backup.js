import http from './http'

export const getBackupConfig = () => http.get('/backup/config')
export const saveBackupConfig = (data) => http.put('/backup/config', data)
export const getBackupStats = () => http.get('/backup/stats')
export const listBackupRecords = (limit = 100) => http.get('/backup/records', { params: { limit } })
export const runBackup = (data) => http.post('/backup/run', data)

export const browseBackupPath = (path, kind = 'dir') => http.get('/backup/browse', { params: { path, kind } })

export const restoreBackup = (id) => http.post(`/backup/records/${id}/restore`, { confirm: true })
export const deleteBackupRecord = (id) => http.delete(`/backup/records/${id}`)
export const restoreBackupFile = (filePath) => http.post('/backup/restore-file', { file_path: filePath, confirm: true })

export async function downloadBackup(id, fileName = `backup-${id}`) {
  const blob = await http.get(`/backup/records/${id}/download`, { responseType: 'blob' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
