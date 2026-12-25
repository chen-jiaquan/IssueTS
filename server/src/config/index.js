import dotenv from 'dotenv'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// 优先级：环境变量 > 根目录 .env > config/app.env
const candidates = [
  path.resolve(__dirname, '../../../.env'),
  path.resolve(process.cwd(), 'config/app.env'),
  path.resolve(process.cwd(), '.env'),
]
const envFile = candidates.find((p) => existsSync(p))
if (envFile) dotenv.config({ path: envFile })

const num = (v, d) => (v !== undefined && v !== '' ? Number(v) : d)
const bool = (v, d = false) => (v === undefined ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()))

const configEnv = () => (process.env.NODE_ENV || 'development').toLowerCase()
const configEnvIsProduction = () => configEnv() === 'production'
const DEFAULT_JWT_SECRET = 'dev-only-secret-change-me'
const jwtSecret = process.env.JWT_SECRET || DEFAULT_JWT_SECRET
// 仅 development/test 允许内置默认密钥；production、staging 等其它环境必须显式配置。
const defaultSecretAllowed = configEnv() === 'development' || configEnv() === 'test'
if (!defaultSecretAllowed && (jwtSecret === DEFAULT_JWT_SECRET || jwtSecret.length < 32)) {
  throw new Error('[config] 必须配置 JWT_SECRET（至少 32 位随机字符串），禁止使用默认值启动')
}

const privateDir = path.resolve(process.env.PRIVATE_DIR || path.resolve(__dirname, '../../../private'))

export const config = {
  env: process.env.NODE_ENV || 'development',
  projectRoot: path.resolve(__dirname, '../../..'),
  port: num(process.env.APP_PORT, 3000),
  corsOrigins: String(process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  db: {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: num(process.env.POSTGRES_PORT, 5432),
    user: process.env.POSTGRES_USER || 'issue',
    password: process.env.POSTGRES_PASSWORD || '',
    database: process.env.POSTGRES_DB || 'issue_tracker',
    poolMax: num(process.env.PG_POOL_MAX, 20),
  },
  jwt: {
    secret: jwtSecret,
    issuer: 'issuests',
    audience: 'issuests-web',
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL || '7d',
  },
  redis: {
    enabled: bool(process.env.REDIS_ENABLED, false),
    host: process.env.REDIS_HOST || 'localhost',
    port: num(process.env.REDIS_PORT, 6379),
    password: process.env.REDIS_PASSWORD || '',
  },
  uploadDir: process.env.UPLOAD_DIR || path.resolve(__dirname, '../../../uploads'),
  // 私有文件目录：Excel 导入失败清单不再放入公网 /uploads，只能通过签名短链下载。
  license: {
    secret: process.env.LICENSE_FILE_SECRET || '',
    filePath: process.env.LICENSE_FILE_PATH || path.resolve(__dirname, '../../license'),
  },
  privateDir,
  failFileDir: path.join(privateDir, 'import-failures'),
  publicDir: path.resolve(__dirname, '../../../public'),
  backupDir: process.env.BACKUP_DIR || path.resolve(__dirname, '../../../backups'),
  postgresContainer: process.env.POSTGRES_CONTAINER ?? 'issuests-postgres',
  // 多机部署扩展开关：单机默认保持原有行为；拆分为多副本/独立节点后按需关闭
  runMigrationsOnStart: bool(process.env.RUN_MIGRATIONS_ON_START, true),
  backupSchedulerEnabled: bool(process.env.BACKUP_SCHEDULER_ENABLED, true),
  allowRuntimeEnvWrite: bool(process.env.ALLOW_RUNTIME_ENV_WRITE, true),
}

// 实际读取的环境文件路径，供系统设置类接口持久化端口配置。
export const envFilePath = envFile || candidates[0]
