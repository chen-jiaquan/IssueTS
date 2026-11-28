// 自动备份调度：每分钟检查一次到期任务，任务本身沿用 backup service。
import { getBackupConfig, markAutoSchedule, runBackup } from './backup.js'

let timer = null
let checking = false

function isDue(cfg) {
  if (!cfg?.enabled || !cfg.next_run_at) return false
  return new Date(cfg.next_run_at).getTime() <= Date.now()
}

async function check() {
  if (checking) return
  checking = true
  try {
    const cfg = await getBackupConfig()
    if (!isDue(cfg)) return
    await markAutoSchedule('running')
    const record = await runBackup({
      mode: 'auto', scope: cfg.scope, projects: cfg.projects, backup_dir: cfg.backup_dir,
    }, 'system-scheduler')
    await markAutoSchedule('success')
    console.log(`[backup] 自动备份完成：record #${record.id}`)
  } catch (err) {
    try { await markAutoSchedule('failed') } catch { /* 配置表不可用时忽略 */ }
    console.error(`[backup] 自动备份失败：${err?.message || err}`)
  } finally {
    checking = false
  }
}

export function startBackupScheduler() {
  if (timer) return
  timer = setInterval(check, 60 * 1000)
  timer.unref?.()
  console.log('[backup] 自动备份调度已启动')
  check()
}

export function stopBackupScheduler() {
  if (!timer) return
  clearInterval(timer)
  timer = null
  console.log('[backup] 自动备份调度已停止')
}
