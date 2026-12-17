const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const demoRoot = path.join(root, 'web', 'mobile-demo')
const requiredFiles = [
  'index.html',
  'vite.config.js',
  'src/main.js',
  'src/App.vue',
  'src/styles.css',
  'src/api/index.js',
  'src/platform/index.js',
  'src/mock/data.js',
  'src/components/LoginPanel.vue',
  'src/components/PlanPanel.vue',
  'src/components/IssuePanel.vue',
  'src/components/StatsPanel.vue',
  'src/components/MinePanel.vue',
]

const failures = []
const read = (relative) => fs.readFileSync(path.join(demoRoot, relative), 'utf8')

for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(demoRoot, file))) failures.push(`缺少文件：web/mobile-demo/${file}`)
}

if (failures.length === 0) {
  const platform = read('src/platform/index.js')
  const api = read('src/api/index.js')
  const app = read('src/App.vue')
  const mock = read('src/mock/data.js')
  const plan = read('src/components/PlanPanel.vue')
  const issue = read('src/components/IssuePanel.vue')
  const stats = read('src/components/StatsPanel.vue')
  const login = read('src/components/LoginPanel.vue')

  if (!platform.includes('#ifdef MP-WEIXIN')) failures.push('platform 缺少微信小程序条件编译标记')
  if (!platform.includes('#ifdef APP-HARMONY')) failures.push('platform 缺少鸿蒙条件编译标记')
  if (!platform.includes('requestSubscribe')) failures.push('platform 缺少订阅消息适配')
  if (!api.includes('USE_MOCK = true')) failures.push('API 层未启用 Mock')
  for (const name of ['listPlans', 'savePlan', 'listIssues', 'saveIssue', 'loadMatrix', 'summary', 'pivot']) {
    if (!api.includes(name)) failures.push(`API Mock 缺少方法：${name}`)
  }
  for (const name of ['LoginPanel', 'PlanPanel', 'IssuePanel', 'StatsPanel', 'MinePanel']) {
    if (!app.includes(name)) failures.push(`App.vue 未挂载组件：${name}`)
  }

  // 字段一致性：Mock 与组件必须采用后端权威字段名，禁止回退到 Demo 自造字段。
  const alignedTokens = {
    'mock/data.js': [mock, ['parent_id', 'completion_rate', 'owner_code', 'plan_end', 'image_url', 'ISS-issue-', 'byStatus', 'byPriority', 'overdueCount', 'personCodes', 'PRIORITY_CODES', 'STATUS_CODES', 'STAT_DIMS']],
    'PlanPanel.vue': [plan, ['parent_id', 'completion_rate', 'matrix.persons', 'cellRate']],
    'IssuePanel.vue': [issue, ['priority', 'PRIORITY_CODES', 'plan_end', 'image_url', 'version', 'STATUS_CODES']],
    'StatsPanel.vue': [stats, ['STAT_DIMS', 'STAT_TIME_FIELDS', 'STAT_GRANULARITIES', 'colTotals', 'pivot.matrix']],
    'LoginPanel.vue': [login, ['company_name', 'manager_phone', 'manager_email', 'projects:']],
  }
  for (const [label, [source, tokens]] of Object.entries(alignedTokens)) {
    for (const token of tokens) {
      if (!source.includes(token)) failures.push(`字段对齐失败：${label} 缺少 ${token}`)
    }
  }
  const legacyTokens = [
    [mock, 'mock/data.js', 'parentId'],
    [mock, 'mock/data.js', 'progress:'],
    [issue, 'IssuePanel.vue', 'row.due'],
    [issue, 'IssuePanel.vue', 'row.images'],
    [plan, 'PlanPanel.vue', 'row.parentId'],
    [plan, 'PlanPanel.vue', 'row.progress'],
  ]
  for (const [source, label, token] of legacyTokens) {
    if (source.includes(token)) failures.push(`字段对齐失败：${label} 仍在使用旧字段 ${token}`)
  }
}

const distIndex = path.join(demoRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物 dist/index.html，请先执行 npm run build:mobile-demo')

console.log('0.8 / 0.5a 验证矩阵')
console.log('----------------------------------------')
console.log('H5 构建与渲染：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('Mock 数据链路：' + (failures.some((f) => f.includes('API Mock')) ? 'PENDING' : 'PASS'))
console.log('字段对齐校验：' + (failures.some((f) => f.includes('字段对齐')) ? 'FAIL' : 'PASS'))
console.log('微信条件编译标记：' + (failures.some((f) => f.includes('微信小程序')) ? 'PENDING' : 'PASS'))
console.log('鸿蒙条件编译标记：' + (failures.some((f) => f.includes('鸿蒙')) ? 'PENDING' : 'PASS'))
console.log('Android/iOS 真机：PENDING（需 0A 签名/账号）')
console.log('微信小程序真机：PENDING（需 AppID/域名白名单）')
console.log('鸿蒙 NEXT 真机：PENDING（需 DevEco/调试证书）')
console.log('----------------------------------------')

if (failures.length) {
  console.error('验证失败：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log('结构验证通过：0.8 Demo 与 0.5a 工程骨架可用。')
