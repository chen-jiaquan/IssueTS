// 校验规则：与 docs/API契约.md 第 8 节对齐
import { body } from 'express-validator'

export const loginRules = [
  body('username').isString().trim().notEmpty().withMessage('用户名必填'),
  body('password').isString().notEmpty().withMessage('密码必填'),
  // 管理员可不选；非管理员由服务层校验项目权限
  body('project').optional({ nullable: true }).isString().trim().withMessage('项目编码格式非法'),
  body('company').optional({ nullable: true }).isString().trim().withMessage('公司名称格式非法'),
  body('forceLogout').optional().isBoolean().withMessage('forceLogout 须为布尔值'),
]

// refreshToken 优先从 HttpOnly Cookie 读取，body 传参仅为兼容旧客户端，故这里允许缺省。
export const refreshRules = [
  body('refreshToken').optional().isString().notEmpty().withMessage('refreshToken 格式非法'),
]

// 首次登录/管理员重置后的改密：长度口径与用户管理保持一致（6-64 位）。
export const changePasswordRules = [
  body('old_password').isString().notEmpty().withMessage('原密码必填'),
  body('new_password').isString().isLength({ min: 6, max: 64 }).withMessage('新密码须为 6-64 位'),
]
