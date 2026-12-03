import { fail, ERR, requestIdOf } from '../utils/resp.js'

export function notFound(req, res) {
  fail(res, 404, ERR.NOT_FOUND, '接口不存在', { path: req.originalUrl })
}

export function errorHandler(err, req, res, _next) {
  const requestId = requestIdOf(res)
  // multer 上传限制：文件过大等给出明确提示，避免 500
  if (err.code === 'LIMIT_FILE_SIZE') {
    const limitMb = err.limitMb || (err.limit ? Math.round(err.limit / 1024 / 1024) : 20)
    return fail(res, 400, ERR.VALIDATION, `文件过大（上限 ${limitMb} MB）`)
  }
  // HttpError：业务异常（含 code/details）
  if (err.httpStatus) {
    return fail(res, err.httpStatus, err.code ?? ERR.SERVER, err.message, err.details)
  }
  const status = err.status || err.statusCode || 500
  if (status >= 500) {
    // 与 app.js 的 safe-url 一致：不把 query string（可能含姓名等个人信息）写进日志。
    const safeUrl = String(req.originalUrl || '').split('?')[0]
    console.error(`[error] ${requestId} ${req.method} ${safeUrl}:`, err.stack || err.message)
  }
  // 框架产生的 4xx（JSON 解析失败、路由参数错误等）统一映射为校验错误码。
  const code = status >= 500 ? ERR.SERVER : ERR.VALIDATION
  fail(res, status, code, status >= 500 ? '服务器内部错误' : err.message)
}

// async 路由包装，异常自动进入 errorHandler
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
}
