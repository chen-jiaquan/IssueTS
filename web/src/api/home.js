import http from './http'

export const getSummary = (params) => http.get('/home/summary', { params })
export const getAlerts = (params) => http.get('/home/alerts', { params })

export const listNotices = () => http.get('/notices')
export const createNotice = (data) => http.post('/notices', data)
export const updateNotice = (id, data) => http.put(`/notices/${id}`, data)
export const deleteNotice = (id) => http.delete(`/notices/${id}`)

export const listTodos = (params) => http.get('/todos', { params })
export const listAggregatedTodos = (params) => http.get('/todos/aggregate', { params })
export const createTodo = (data) => http.post('/todos', data)
export const updateTodo = (id, data) => http.put(`/todos/${id}`, data)
export const deleteTodo = (id) => http.delete(`/todos/${id}`)
