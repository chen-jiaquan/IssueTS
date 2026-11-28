// 系统备份接口校验规则（仅管理员可访问）
import { body, param, query } from 'express-validator'

const scopeRule = (field = body) => field('scope').isIn(['all', 'projects']).withMessage('备份范围必须是 all 或 projects')
const projectsRule = [
  body('projects').optional({ nullable: true }).isArray().withMessage('projects 必须为数组'),
  body('projects.*').isString().trim().notEmpty().withMessage('项目编码非法'),
]
const backupDirRule = body('backup_dir').optional({ nullable: true }).isString().trim()
  .isLength({ max: 500 }).withMessage('备份目录最多 500 个字符')

export const backupConfigRules = [
  body('enabled').optional().isBoolean().withMessage('enabled 必须为布尔'),
  body('frequency').optional().isIn(['daily', 'interval']).withMessage('频率必须是 daily 或 interval'),
  body('hour').optional().isInt({ min: 0, max: 23 }).withMessage('小时须为 0-23'),
  body('minute').optional().isInt({ min: 0, max: 59 }).withMessage('分钟须为 0-59'),
  body('interval_hours').optional().isInt({ min: 1, max: 720 }).withMessage('间隔须为 1-720 小时'),
  scopeRule().optional(),
  ...projectsRule,
  backupDirRule,
  body('retention_days').optional().isInt({ min: 1, max: 365 }).withMessage('保留天数须为 1-365'),
]

export const runBackupRules = [
  body('mode').optional().isIn(['manual', 'auto']).withMessage('备份方式非法'),
  scopeRule().optional(),
  ...projectsRule,
  backupDirRule,
]

export const backupIdRules = [
  param('id').isInt({ min: 1 }).withMessage('备份记录 ID 非法'),
]

export const restoreBackupRules = [
  ...backupIdRules,
  body('confirm').isBoolean().custom((v) => v === true).withMessage('请确认恢复操作'),
]

export const browseBackupRules = [
  query('path').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }).withMessage('浏览路径非法'),
  query('kind').optional().isIn(['dir', 'file']).withMessage('浏览类型必须是 dir 或 file'),
]

export const restoreFileRules = [
  body('file_path').isString().trim().notEmpty().isLength({ max: 1000 }).withMessage('请选择备份文件'),
  body('confirm').isBoolean().custom((v) => v === true).withMessage('请确认恢复操作'),
]
