import http, { downloadBlob } from './http'

export const getRegistrationTexts = () => http.get('/license/registration-texts')
export const getLicenseOverview = () => http.get('/license/overview')
export const saveRegistrationTexts = (data) => http.put('/license/registration-texts', data)

export const listLicenseEditions = () => http.get('/license/editions')
export const saveLicenseEdition = (data) => http.post('/license/editions', data)
export const deleteLicenseEdition = (code) => http.delete(`/license/editions/${encodeURIComponent(code)}`)

export const listLicenseCompanies = () => http.get('/license/companies')
export const saveLicenseAutoEnable = (enabled) => http.put('/license/auto-enable', { enabled })
export const syncLicenseCompanies = () => http.post('/license/companies/sync')
export const saveLicenseCompany = (data) => http.post('/license/companies', data)
export const deleteLicenseCompany = (id) => http.delete(`/license/companies/${id}`)
// 导出加密许可文件（仅系统管理员）
export const exportLicense = () => downloadBlob('/license/export')
