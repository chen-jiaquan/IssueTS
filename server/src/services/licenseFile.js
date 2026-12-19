// 加密许可文件：server/license（AES-256-GCM），只保存公司许可配置。
import crypto from 'node:crypto'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config/index.js'
import { ERR, HttpError } from '../utils/resp.js'

const MAGIC = 'ISSUESTS-LICENSE-V1'
let writeQueue = Promise.resolve()

const encode = (buffer) => Buffer.from(buffer).toString('base64url')
const decode = (value) => Buffer.from(String(value), 'base64url')

function deriveKey(salt) {
  const secret = String(config.license?.secret || '').trim()
  if (!secret) {
    throw new HttpError(500, ERR.SERVER, '未配置 LICENSE_FILE_SECRET，无法读取许可文件')
  }
  return crypto.scryptSync(secret, salt, 32)
}

function normalize(data = {}) {
  return {
    version: 1,
    updated_at: data.updated_at || new Date().toISOString(),
    auto_enable: data.auto_enable !== false,
    companies: Array.isArray(data.companies) ? data.companies : [],
  }
}

function encrypt(data) {
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(salt), iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(normalize(data)), 'utf8'), cipher.final()])
  return [MAGIC, encode(salt), encode(iv), encode(cipher.getAuthTag()), encode(ciphertext)].join('.')
}

function decrypt(payload) {
  const parts = String(payload).trim().split('.')
  if (parts.length !== 5 || parts[0] !== MAGIC) {
    throw new Error('许可文件格式非法')
  }
  const [, salt, iv, tag, ciphertext] = parts
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(decode(salt)), decode(iv))
  decipher.setAuthTag(decode(tag))
  const plain = Buffer.concat([decipher.update(decode(ciphertext)), decipher.final()]).toString('utf8')
  return normalize(JSON.parse(plain))
}

export function defaultLicenseFileData() {
  return normalize({})
}

// 导出许可文件：返回原始密文（不含解密），仅管理员可通过接口下载。
export async function readLicenseFileRaw() {
  let payload
  try {
    payload = await readFile(config.license.filePath)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new HttpError(500, ERR.SERVER,
        `许可文件不存在：${config.license.filePath}，请先执行 npm --prefix server run license:init`)
    }
    throw error
  }
  if (!payload.length || payload.toString('ascii', 0, MAGIC.length) !== MAGIC) {
    throw new HttpError(500, ERR.SERVER, '许可文件内容不合法，无法导出')
  }
  return payload
}

export async function readLicenseFile() {
  let payload
  try {
    payload = await readFile(config.license.filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new HttpError(500, ERR.SERVER,
        `许可文件不存在：${config.license.filePath}，请先执行 npm --prefix server run license:init`)
    }
    throw error
  }
  try {
    return decrypt(payload)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(500, ERR.SERVER, `许可文件解密失败：${error.message}`)
  }
}

export async function writeLicenseFile(data) {
  const payload = encrypt(data)
  const target = config.license.filePath
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  await writeFile(temporary, payload, { mode: 0o600 })
  await rename(temporary, target)
  return normalize(data)
}

// 串行化读-改-写，避免并发保存许可时相互覆盖。
export async function updateLicenseFile(mutator) {
  const run = writeQueue.then(async () => {
    const current = await readLicenseFile()
    const next = normalize((await mutator(current)) || current)
    await writeLicenseFile(next)
    return next
  })
  writeQueue = run.catch(() => {})
  return run
}
