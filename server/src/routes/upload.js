// 图片上传（见 docs/API契约.md 第 7 节）：multipart 字段 file，image/*，≤5MB
import { Router } from 'express'
import crypto from 'node:crypto'
import { mkdir, writeFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { asyncHandler } from '../middleware/error.js'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { hasPerm } from '../middleware/rbac.js'
import { uploadImage, detectImageExt } from '../services/excel.js'
import { config } from '../config/index.js'
import { ok, fail, ERR } from '../utils/resp.js'

const router = Router()

// Excel 导入失败清单：私有目录 + HMAC 签名短链，链接 30 分钟后失效。
// 校验用 timingSafeEqual，避免时序侧信道；文件名白名单与 realpath 双重防路径穿越。
router.get('/import-failure/:name', asyncHandler(async (req, res) => {
  const name = String(req.params.name || '')
  if (!/^import-failed-\d+-[0-9a-f]{32}\.xlsx$/.test(name)) {
    return fail(res, 400, ERR.VALIDATION, '文件名非法')
  }
  const exp = Number(req.query.exp)
  const token = String(req.query.token || '')
  const expected = crypto.createHmac('sha256', config.jwt.secret).update(`${name}:${exp}`).digest('hex')
  const valid = Number.isSafeInteger(exp) && exp >= Date.now()
    && token.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))
  if (!valid) return fail(res, 403, ERR.FORBIDDEN, '下载链接无效或已过期')
  const base = path.resolve(config.failFileDir)
  const file = await realpath(path.join(base, name)).catch(() => null)
  if (!file || !file.startsWith(base + path.sep)) return fail(res, 404, ERR.NOT_FOUND, '文件不存在')
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.sendFile(file)
}))

router.post('/image', authRequired, loadProfile, (req, res, next) => {
  // ISSUE_CREATE 或 ISSUE_EDIT 任一即可上传
  if (!req.profile.perms.some((p) => ['ISSUE_CREATE', 'ISSUE_EDIT'].includes(p))) {
    return fail(res, 403, ERR.FORBIDDEN, '无权限：ISSUE_UPLOAD')
  }
  uploadImage(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return fail(res, 400, ERR.VALIDATION, '文件过大（上限 5 MB）')
      return next(err)
    }
    next()
  })
}, asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, 400, ERR.VALIDATION, '缺少 file 字段')
  // 扩展名只由文件魔数决定，忽略客户端 mimetype 与 originalname。
  const ext = detectImageExt(req.file.buffer)
  if (!ext) return fail(res, 400, ERR.VALIDATION, '图片内容与声明类型不符或格式不支持')
  await mkdir(config.uploadDir, { recursive: true })
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`
  await writeFile(path.join(config.uploadDir, name), req.file.buffer)
  ok(res, { url: `/uploads/${name}`, size: req.file.size })
}))

export default router
