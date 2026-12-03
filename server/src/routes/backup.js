// 系统备份：全量/按项目、手工/自动、下载与恢复（仅系统管理员）
import { Router } from 'express'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { hasPerm, systemAdminOnly } from '../middleware/rbac.js'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { ok } from '../utils/resp.js'
import {
  getBackupConfig, saveBackupConfig, listBackupRecords, getBackupStats,
  runBackup, restoreBackup, getDownloadFile, browseBackupPath, restoreBackupFile, deleteBackupRecord,
} from '../services/backup.js'
import {
  backupConfigRules, runBackupRules, backupIdRules, restoreBackupRules,
  browseBackupRules, restoreFileRules,
} from '../schemas/backup.js'

const router = Router()
router.use(authRequired, loadProfile, systemAdminOnly, hasPerm('SECURITY_TAB_BACKUP'))

const actorOf = (req) => req.profile?.username || req.profile?.person || req.profile?.name || 'admin'

router.get('/config', asyncHandler(async (_req, res) => ok(res, await getBackupConfig())))
router.put('/config', backupConfigRules, validate,
  asyncHandler(async (req, res) => ok(res, await saveBackupConfig(req.body, actorOf(req)))))

router.get('/browse', browseBackupRules, validate,
  asyncHandler(async (req, res) => ok(res, await browseBackupPath(req.query.path, req.query.kind))))

router.get('/stats', asyncHandler(async (_req, res) => ok(res, await getBackupStats())))
router.get('/records', asyncHandler(async (req, res) => ok(res, await listBackupRecords(req.query.limit))))

router.post('/run', runBackupRules, validate,
  asyncHandler(async (req, res) => ok(res, await runBackup(req.body, actorOf(req)))))

router.get('/records/:id/download', backupIdRules, validate,
  asyncHandler(async (req, res) => {
    const { filePath, fileName } = await getDownloadFile(req.params.id)
    res.download(filePath, fileName)
  }))

router.post('/records/:id/restore', restoreBackupRules, validate,
  asyncHandler(async (req, res) => ok(res, await restoreBackup(req.params.id, actorOf(req)))))

router.delete('/records/:id', backupIdRules, validate,
  asyncHandler(async (req, res) => ok(res, await deleteBackupRecord(req.params.id))))

router.post('/restore-file', restoreFileRules, validate,
  asyncHandler(async (req, res) => ok(res, await restoreBackupFile(req.body.file_path, actorOf(req)))))

export default router
