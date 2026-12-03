// 统一响应包裹与错误码（见 docs/API契约.md 第 0 节）
import crypto from 'node:crypto'

export const ERR = {
  VALIDATION: 40001, // 400 参数校验失败
  UNAUTHORIZED: 40101, // 401 未登录/令牌失效
  FORBIDDEN: 40301, // 403 权限位不足/账号停用
  SCOPE: 40302, // 403 数据范围越界
  NOT_FOUND: 40401,
  CONFLICT: 40901,
  RATE_LIMIT: 42901, // 429 请求过于频繁（登录失败锁定等）
  SERVER: 50000,
}

// 同一响应的成功/失败/日志共用 requestId，并挂到 res.locals 供中间件读取。
export function requestIdOf(res) {
  if (res?.locals?.requestId) return res.locals.requestId
  const requestId = crypto.randomUUID()
  if (res?.locals) res.locals.requestId = requestId
  return requestId
}

export function ok(res, data = null, message = 'ok') {
  res.json({ code: 0, message, data, requestId: requestIdOf(res) })
}

export function fail(res, httpStatus, code, message, details) {
  res.status(httpStatus).json({ code, message, ...(details ? { details } : {}), requestId: requestIdOf(res) })
}

// 业务异常：throw new HttpError(401, ERR.UNAUTHORIZED, '令牌失效')
export class HttpError extends Error {
  constructor(httpStatus, code, message, details) {
    super(message)
    this.httpStatus = httpStatus
    this.code = code
    this.details = details
  }
}
