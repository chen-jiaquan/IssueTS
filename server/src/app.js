import express from 'express'
import cors from 'cors'
import morgan from 'morgan'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { config } from './config/index.js'
import { pool } from './db/pool.js'
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

const app = express()
app.disable('x-powered-by')
// 反向代理（nginx）部署时从 X-Forwarded-For 取真实客户端 IP，用于登录限流。
app.set('trust proxy', 1)

// 只允许显式配置的前端来源跨域访问；同源部署（Vite 代理/nginx）无需 CORS 头。
// credentials 允许跨域携带刷新令牌 Cookie（Cookie 仍受 SameSite 保护）。
app.use(cors(config.corsOrigins.length
  ? { origin: config.corsOrigins, credentials: true }
  : { origin: false }))

const connectSources = ["'self'", ...config.corsOrigins].join(' ')
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "font-src 'self' data:", `connect-src ${connectSources}`,
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'",
  ].join('; '))
  next()
})

app.use(express.json({ limit: '10mb' }))
if (config.env !== 'test') {
  // 日志不记录 query string，避免保存姓名/公司等个人信息。
  morgan.token('safe-url', (req) => req.originalUrl.split('?')[0])
  app.use(morgan(':method :safe-url :status :res[content-length]B - :response-time ms'))
}

// 健康检查（Docker healthcheck 使用）：错误细节只写服务端日志。
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ code: 0, data: { status: 'ok', db: 'up', uptime: process.uptime() } })
  } catch (err) {
    console.error('[health] 数据库不可用:', err.message)
    res.status(503).json({ code: 503, data: { status: 'degraded', db: 'down' } })
  }
})

app.use('/api', routes)

// 上传文件静态托管（图片 URL：/uploads/xxx.png）
app.use('/uploads', express.static(config.uploadDir, {
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  },
}))

// 托管 Vue 构建产物（Windows 便携版/Docker nginx 可选两种形态）
if (existsSync(config.publicDir)) {
  app.use(express.static(config.publicDir))
  app.use((_req, res, next) => {
    if (_req.method === 'GET' && !_req.path.startsWith('/api')) {
      res.sendFile(path.join(config.publicDir, 'index.html'))
    } else next()
  })
}

app.use(notFound)
app.use(errorHandler)

export default app
