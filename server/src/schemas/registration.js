// 登录页用户注册入参校验：名称/岗位/所属公司/手机号/邮箱/所属项目必填，人员编码由系统生成
import { body, query } from 'express-validator'

export const registrationRules = [
  body('name').isString().trim().notEmpty().withMessage('名称必填')
    .isLength({ max: 64 }).withMessage('名称最多 64 位'),
  body('password').isString().withMessage('登录密码必填').bail()
    .isLength({ min: 6, max: 64 }).withMessage('登录密码须为 6-64 位'),
  body('role').isString().trim().notEmpty().withMessage('岗位必填'),
  body('company_name').isString().trim().notEmpty().isLength({ max: 128 })
    .withMessage('所属公司必填（最多 128 字符）'),
  body('phone').isString().withMessage('手机号必填').bail().trim()
    .notEmpty().withMessage('手机号必填').bail()
    .isLength({ max: 32 }).withMessage('手机号最多 32 字符'),
  body('email').isString().trim().notEmpty().isEmail().isLength({ max: 128 }).withMessage('邮箱必填且格式非法'),
  body('group').optional({ nullable: true }).isString().isLength({ max: 64 }).withMessage('所属组最多 64 位'),
  body('projects').isArray({ min: 1, max: 1 }).withMessage('所属项目必填且只能选择一个'),
  body('projects.*').isString().trim().notEmpty().withMessage('所属项目编码非法'),
]

export const personnelDuplicateRules = [
  query('company_name').isString().trim().notEmpty().isLength({ max: 128 })
    .withMessage('公司名称必填（最多 128 字符）'),
  query('name').isString().trim().notEmpty().isLength({ max: 64 })
    .withMessage('姓名必填（最多 64 字符）'),
]

export const registrationReviewRules = [
  body('approve').isBoolean().withMessage('审核结果必须为布尔'),
  body('note').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('审核意见最多 255 字符'),
]
