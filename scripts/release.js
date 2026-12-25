// 发版脚本：按白名单生成 Docker 生产发布包（源码 + 交付文档 + manifest + tar 归档）
// 用法：node scripts/release.js [--version=1.0.0] [--enterprise]
//   --enterprise  额外附带 API契约.md 与 架构设计.md（企业版/有对接需求的客户）
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, copyFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : null
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = argValue('version') || pkg.version
const enterprise = args.includes('--enterprise')
// 企业版带独立后缀，避免覆盖最小客户包
const bundleName = `issuets-v${version}-source${enterprise ? '-enterprise' : ''}`
const outDir = path.join(root, 'dist', bundleName)
const archive = path.join(root, 'dist', `${bundleName}.tar.gz`)

const ROOT_FILES = [
  'Dockerfile', 'docker-compose.yml', 'docker-compose.dev.yml',
  '.dockerignore', '.env.example', 'README.md',
]
const ROOT_DIRS = ['deploy', 'nginx', 'config', 'server', 'web']
// H5 构建源码单独精细携带：不整目录复制 apps/，避免夹带 android-wrapper 与 Gradle 缓存。
const MOBILE_ROOT = path.join(root, 'apps', 'mobile')
const MOBILE_FILES = ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.js']
const MOBILE_DIRS = ['src']
const BASIC_DOCS = ['docs/首次安装与初始化.md']
const ENTERPRISE_DOCS = ['docs/API契约.md', 'docs/架构设计.md']
const DOCS = enterprise ? [...BASIC_DOCS, ...ENTERPRISE_DOCS] : BASIC_DOCS

// 目录递归复制时排除的内容：密钥、运行时数据、构建产物、内部文档与大型原型
const EXCLUDES = new Set([
  'node_modules', '.git', '.env', 'public', 'dist', 'logs', 'pgdata', 'runtime',
  'uploads', 'private', 'backups', 'license', 'coverage', '.nyc_output',
  '.playwright-cli', '.vscode', 'docs',
])
const isExcluded = (name) => EXCLUDES.has(name) || name.startsWith('.env.') && name !== '.env.example' || name.endsWith('.log') || name.endsWith('.pem') || name.endsWith('.key') || name.endsWith('.crt') || name.endsWith('.zip')

// Windows 检出（core.autocrlf=true）会让 .sh 带 CRLF，Linux 容器执行 entrypoint 时报
// "no such file or directory"；发布包统一把 shell 脚本归一为 LF。
function copyFile(src, dest) {
  if (src.endsWith('.sh')) writeFileSync(dest, readFileSync(src, 'utf8').replace(/\r\n/g, '\n'))
  else copyFileSync(src, dest)
}

function copyDir(src, dest) {
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (isExcluded(entry.name)) continue
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) copyDir(from, to)
    else copyFile(from, to)
  }
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function listFiles(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) listFiles(full, base, out)
    else out.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return out
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

for (const file of ROOT_FILES) {
  const src = path.join(root, file)
  if (!existsSync(src)) throw new Error(`缺少发版必需文件：${file}`)
  copyFile(src, path.join(outDir, file))
}
for (const dir of ROOT_DIRS) {
  const src = path.join(root, dir)
  if (!existsSync(src)) throw new Error(`缺少发版必需目录：${dir}`)
  copyDir(src, path.join(outDir, dir))
}
if (!existsSync(MOBILE_ROOT)) throw new Error('缺少发版必需目录：apps/mobile')
const mobileDest = path.join(outDir, 'apps', 'mobile')
mkdirSync(mobileDest, { recursive: true })
for (const file of MOBILE_FILES) {
  const src = path.join(MOBILE_ROOT, file)
  if (existsSync(src)) copyFile(src, path.join(mobileDest, file))
}
for (const dir of MOBILE_DIRS) {
  copyDir(path.join(MOBILE_ROOT, dir), path.join(mobileDest, dir))
}
for (const doc of DOCS) {
  const src = path.join(root, doc)
  if (!existsSync(src)) throw new Error(`缺少发版文档：${doc}`)
  const dest = path.join(outDir, doc)
  mkdirSync(path.dirname(dest), { recursive: true })
  copyFileSync(src, dest)
}

const files = listFiles(outDir)
  .filter((f) => f !== 'manifest.json')
  .sort()
  .map((f) => ({ path: f, sha256: sha256(path.join(outDir, f)), size: statSync(path.join(outDir, f)).size }))

writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify({
  name: 'IssueTS Docker 生产发布包',
  version,
  generatedAt: new Date().toISOString(),
  docs: DOCS,
  excluded: [...EXCLUDES],
  files,
}, null, 2)}\n`)

let archived = false
if (existsSync(archive)) rmSync(archive, { force: true })
// 用相对路径调用，避免 Windows 盘符被 GNU tar 当成远程主机（"Cannot connect to E:"）
const tar = spawnSync('tar', ['-czf', `${bundleName}.tar.gz`, bundleName], {
  cwd: path.dirname(outDir),
  stdio: 'ignore',
})
archived = tar.status === 0 && existsSync(archive)

console.log(`发布包已生成：${path.relative(root, outDir)}`)
console.log(`  版本：${version}，文件数：${files.length}，文档：${DOCS.join(', ')}`)
console.log(`  manifest：manifest.json（含每个文件的 SHA256）`)
if (archived) console.log(`  归档：${path.relative(root, archive)}`)
else console.log('  归档：tar 不可用，已保留解压目录，可自行打包')
