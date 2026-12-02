import http, { postBlob } from './http'

export const getPivot = (params) => http.get('/stats/pivot', { params })

export const getLoadMatrix = (params) => http.get('/stats/load-matrix', { params })

export const exportPivot = (params = {}, charts = []) =>
  postBlob('/stats/export', { filters: params, charts })
