// 许可管理接口校验规则（仅管理员写操作）
import { body, param } from 'express-validator'

export const registrationTextRules = [
  body('project_registration').isString().trim().isLength({ max: 4000 }).withMessage('项目注册说明最多 4000 字符'),
  body('user_registration').isString().trim().isLength({ max: 4000 }).withMessage('用户注册说明最多 4000 字符'),
]

export const editionRules = [
  body('code').isString().trim().notEmpty().isLength({ max: 32 }).withMessage('版本编码必填'),
  body('name').isString().trim().notEmpty().isLength({ max: 64 }).withMessage('版本名称必填'),
  body('description').optional({ nullable: true }).isString().isLength({ max: 2000 }).withMessage('版本说明最多 2000 字符'),
  body('default_license_count').optional().isInt({ min: 0 }).withMessage('默认许可数须为非负整数'),
  body('max_projects').optional().isInt({ min: 0 }).withMessage('项目上限须为非负整数'),
  body('max_online_users').optional().isInt({ min: 0 }).withMessage('在线用户上限须为非负整数'),
  body('price').optional().isFloat({ min: 0 }).withMessage('收费金额须为非负数字'),
  body('enabled').optional().isBoolean().withMessage('enabled 必须为布尔'),
  body('sort').optional().isInt().withMessage('排序须为整数'),
]

export const editionCodeRules = [
  param('code').isString().trim().notEmpty().withMessage('版本编码非法'),
]

export const companyRules = [
  body('id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('公司许可记录 ID 非法'),
  body('company_name').isString().trim().notEmpty().isLength({ max: 128 }).withMessage('公司名称必填'),
  body('edition_code').optional({ nullable: true }).isString().trim(),
  body('license_count').isInt({ min: 0 }).withMessage('许可数须为非负整数'),
  body('project_count').optional({ nullable: true }).isInt({ min: 0 }).withMessage('关联项目数须为非负整数'),
  body('effective_date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('生效时间格式须为 YYYY-MM-DD'),
  body('expiry_date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('到期日格式须为 YYYY-MM-DD'),
  body('enabled').optional().isBoolean().withMessage('enabled 必须为布尔'),
  body('note').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('备注最多 255 字符'),
]

export const companyIdRules = [
  param('id').isInt({ min: 1 }).withMessage('公司许可记录 ID 非法'),
]

export const autoEnableRules = [
  body('enabled').isBoolean().withMessage('enabled 必须为布尔'),
]
