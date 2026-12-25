import app from './app.js'
import { config } from './config/index.js'
import { pool } from './db/pool.js'
import { startBackupScheduler, stopBackupScheduler } from './services/backupScheduler.js'
import { startIdleSessionCleanup, stopIdleSessionCleanup } from './services/sessions.js'

const server = app.listen(config.port, () => {
  console.log(`[server] 已启动: http://localhost:${config.port} (env=${config.env})`)
  if (config.backupSchedulerEnabled) {
    startBackupScheduler()
  } else {
    console.log('[server] 已关闭内置备份调度（BACKUP_SCHEDULER_ENABLED=false），由独立备份节点执行')
  }
  startIdleSessionCleanup()
})

async function shutdown(signal) {
  console.log(`[server] 收到 ${signal}，正在关闭...`)
  stopBackupScheduler()
  stopIdleSessionCleanup()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5000).unref()
  try { await pool.end() } catch { /* 已关闭 */ }
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
