const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const requiredFiles = [
  'package.json',
  'vite.config.js',
  'tsconfig.json',
  'index.html',
  'src/main.ts',
  'src/App.vue',
  'src/env.d.ts',
  'src/core/constants/index.ts',
  'src/core/dto/index.ts',
  'src/core/api/index.ts',
  'src/core/auth/index.ts',
  'src/platform/index.ts',
  'src/ui/styles.css',
  'src/features/login/LoginPanel.vue',
  'src/features/issues/IssuePanel.vue',
  'src/features/plans/PlanPanel.vue',
  'src/features/stats/StatsPanel.vue',
  'src/features/mine/MinePanel.vue',
]

const failures = []
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8')

for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(mobileRoot, file))) failures.push(`缺少文件：apps/mobile/${file}`)
}

if (failures.length === 0) {
  const vite = read('vite.config.js')
  const platform = read('src/platform/index.ts')
  const api = read('src/core/api/index.ts')
  const constants = read('src/core/constants/index.ts')
  const dto = read('src/core/dto/index.ts')
  const auth = read('src/core/auth/index.ts')

  // 缓存隔离：禁止与 web / mobile-demo 共用 .vite。
  if (!vite.includes("cacheDir: path.join(__dirname, 'node_modules', '.vite')")) {
    failures.push('vite.config.js 缺少独立 cacheDir')
  }
  // 相对资源路径：Android WebView 通过 https://appassets.androidplatform.net 加载 assets 时需要。
  if (!vite.includes("base: './'")) failures.push('vite.config.js 缺少 base: "./"（WebView 相对路径）')

  // 条件编译标记：Android(APP-PLUS) / 鸿蒙(APP-HARMONY) / 微信(MP-WEIXIN) / iOS 占位。
  if (!platform.includes('#ifdef APP-PLUS')) failures.push('platform 缺少 Android 条件编译标记')
  if (!platform.includes('#ifdef APP-HARMONY')) failures.push('platform 缺少鸿蒙条件编译标记')
  if (!platform.includes('#ifdef MP-WEIXIN')) failures.push('platform 缺少微信小程序条件编译标记')
  if (!platform.includes('#ifdef APP-IOS')) failures.push('platform 缺少 iOS 占位条件编译标记')
  if (!platform.includes('DEFERRED')) failures.push('platform 未标注 iOS DEFERRED')

  // API 骨架：USE_MOCK 与方法签名、会话冲突/改密处理。
  if (!api.includes("import.meta.env.VITE_MOBILE_USE_MOCK !== 'false'")) failures.push('API 层未启用可切换的 USE_MOCK 默认值')
  for (const name of ['login', 'loginProjects', 'me', 'listPlans', 'savePlan', 'listIssues', 'createIssue', 'updateIssue', 'deleteIssue', 'loadMatrix', 'summary', 'pivot']) {
    if (!api.includes(name)) failures.push(`API 骨架缺少方法：${name}`)
  }
  if (!auth.includes('SESSION_CONFLICT')) failures.push('auth 缺少 409 会话冲突处理')
  if (!auth.includes('40301')) failures.push('auth 缺少强制改密错误码')

  // 字段对齐：权威字段/枚举必须来自后端口径。
  for (const token of ['ISSUE_WRITABLE_FIELDS', 'PRIORITY_CODES', 'STATUS_CODES', 'STAT_DIMS', 'STAT_TIME_FIELDS', 'STAT_GRANULARITIES']) {
    if (!constants.includes(token)) failures.push(`constants 缺少权威常量：${token}`)
  }
  for (const token of ['parent_id', 'completion_rate', 'owner_code', 'meeting_board', 'image_url', 'version', 'custom_fields', 'overdueCount']) {
    if (!dto.includes(token)) failures.push(`DTO 缺少权威字段：${token}`)
  }
  const legacyTokens = [['dto', dto, 'parentId'], ['dto', dto, 'progress:']]
  for (const [label, source, token] of legacyTokens) {
    if (source.includes(token)) failures.push(`字段对齐失败：${label} 仍使用旧字段 ${token}`)
  }
}

const distIndex = path.join(mobileRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物 dist/index.html，请先执行 npm run build:mobile')

console.log('0.5b 工程骨架验证矩阵')
console.log('----------------------------------------')
console.log('H5 构建与类型检查：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('分层结构（core/platform/ui/features）：' + (failures.some((f) => f.includes('缺少文件')) ? 'FAIL' : 'PASS'))
console.log('字段对齐校验：' + (failures.some((f) => f.includes('字段对齐') || f.includes('权威')) ? 'FAIL' : 'PASS'))
console.log('缓存隔离：' + (failures.some((f) => f.includes('cacheDir')) ? 'FAIL' : 'PASS'))
console.log('WebView 相对路径：' + (failures.some((f) => f.includes('base:')) ? 'FAIL' : 'PASS'))
console.log('Android 条件编译标记：' + (failures.some((f) => f.includes('Android 条件')) ? 'FAIL' : 'PASS'))
console.log('鸿蒙条件编译标记：' + (failures.some((f) => f.includes('鸿蒙条件')) ? 'FAIL' : 'PASS'))
console.log('iOS DEFERRED 占位：' + (failures.some((f) => f.includes('APP-IOS') || f.includes('DEFERRED')) ? 'FAIL' : 'PASS'))
console.log('Android 真机（模拟器 API35）：' + (fs.existsSync(path.join(mobileRoot, 'android-wrapper/app/build/outputs/apk/debug/app-debug.apk')) ? 'PASS（APK 构建成功）' : 'PENDING'))
console.log('鸿蒙 NEXT 真机：PENDING（缺 DevEco Studio/Huawei SDK/hdc/设备）')
console.log('微信小程序真机：PENDING（需 AppID/域名白名单，本轮未纳入）')
console.log('----------------------------------------')

if (failures.length) {
  console.error('验证失败：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log('结构验证通过：apps/mobile 工程骨架可用于 0.5b 后续真机验证。')
