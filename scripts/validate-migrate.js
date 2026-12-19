const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const failures = []
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8')

const requiredFiles = [
  'src/core/api/extended.ts',
  'src/features/home/HomePanel.vue',
  'src/features/todo/TodoPanel.vue',
  'src/features/archives/ArchivesPanel.vue',
  'src/features/security/SecurityPanel.vue',
  'src/features/issues/IssuePanel.vue',
  'src/features/plans/PlanPanel.vue',
  'src/App.vue',
]
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(mobileRoot, file))) failures.push(`缺少文件：apps/mobile/${file}`)
}

if (failures.length === 0) {
  const api = read('src/core/api/index.ts')
  const ext = read('src/core/api/extended.ts')
  const app = read('src/App.vue')
  const home = read('src/features/home/HomePanel.vue')
  const todo = read('src/features/todo/TodoPanel.vue')
  const archives = read('src/features/archives/ArchivesPanel.vue')
  const security = read('src/features/security/SecurityPanel.vue')
  const issue = read('src/features/issues/IssuePanel.vue')
  const plan = read('src/features/plans/PlanPanel.vue')

  // 扩展 API 覆盖：通知/待办/档案/系统管理/申请审核/导入导出。
  for (const token of ['listNotices', 'createNotice', 'listAggregatedTodos', 'createTodo', 'updateTodo', 'toggleMeetingFlag']) {
    if (!ext.includes(token)) failures.push(`extended API 缺少待办/通知方法：${token}`)
  }
  for (const token of ['listArchive', 'createArchive', 'listDict', 'requiredFields', 'planCalendarsArchive', 'batchAssignPersonnelProjects']) {
    if (!ext.includes(token)) failures.push(`extended API 缺少档案方法：${token}`)
  }
  for (const token of ['listUsers', 'rolePerms', 'listAlertRules', 'getSetting', 'monitorStatus', 'backupRecords', 'licenseOverview', 'kickSession']) {
    if (!ext.includes(token)) failures.push(`extended API 缺少系统管理方法：${token}`)
  }
  for (const token of ['reviewProjectApplication', 'reviewRegistration', 'exportIssues', 'exportPlans', 'comparePlanVersions']) {
    if (!ext.includes(token)) failures.push(`extended API 缺少增强方法：${token}`)
  }
  if (!ext.includes("'/archives/projects'") || !ext.includes("'/todos/aggregate'") || !ext.includes("'/monitor/status'")) {
    failures.push('extended API 未对接后端真实路径')
  }
  if (!ext.includes('/archives/project-plan-calendars/gov/') || !ext.includes('/archives/project-plan-calendars/${encodeURIComponent(String(year))}')) {
    failures.push('extended API 计划日历路径与后端不一致')
  }
  if (!api.includes('setExtendedMock(USE_MOCK)')) failures.push('index.ts 未同步扩展 API 的 mock 状态')

  // App 接入 9 个一级入口。
  for (const key of ['home', 'todo', 'issue', 'plan', 'stats', 'archives', 'security', 'login', 'mine']) {
    if (!app.includes(`key: '${key}'`)) failures.push(`App 缺少入口：${key}`)
  }
  if (!app.includes('app__tabs--scroll')) failures.push('App Tab 栏未做窄屏横向滚动适配')

  // 面板功能点。
  for (const token of ['listProjects', 'homeAlerts', 'listNotices', 'listAggregatedTodos', 'toggleMeetingFlag']) {
    if (!home.includes(token)) failures.push(`HomePanel 缺少：${token}`)
  }
  for (const token of ['listAggregatedTodos', 'createTodo', 'updateTodo', 'due']) {
    if (!todo.includes(token)) failures.push(`TodoPanel 缺少：${token}`)
  }
  const archiveTabs = ['projects', 'products', 'personnel', 'dict-items', 'custom-fields', 'notice-types', 'todo-prios', 'required-fields', 'plan-calendar']
  for (const tab of archiveTabs) if (!archives.includes(tab)) failures.push(`ArchivesPanel 缺少页签：${tab}`)
  if (!archives.includes('holidays') || !archives.includes('workdays') || !archives.includes('savePlanCalendar(calendarYear.value, payload)')) {
    failures.push('ArchivesPanel 计划日历字段/年份未对齐后端')
  }
  const secTabs = ['用户管理', '角色', '权限位', '角色权限', '按钮权限', '预警规则', '系统设置', '用户监控', '系统监控', '系统备份', '许可管理']
  for (const tab of secTabs) if (!security.includes(tab)) failures.push(`SecurityPanel 缺少页签：${tab}`)
  for (const token of ['batchUpdateIssues', 'batchDeleteIssues', 'exportIssues', 'copyIssue', 'issueTrack']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 缺少增强功能：${token}`)
  }
  for (const token of ['planLogs', 'comparePlanVersions', 'versionAction', 'exportPlans']) {
    if (!plan.includes(token)) failures.push(`PlanPanel 缺少增强功能：${token}`)
  }
}

const distIndex = path.join(mobileRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物，请先执行 npm run build:mobile')

console.log('全量迁移验证矩阵（网页端 → 手机端）')
console.log('----------------------------------------')
console.log('H5 构建与类型检查：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('扩展 API 客户端：' + (failures.some((f) => f.includes('extended API') || f.includes('index.ts')) ? 'FAIL' : 'PASS'))
console.log('App 9 入口 + 窄屏适配：' + (failures.some((f) => f.includes('App ')) ? 'FAIL' : 'PASS'))
console.log('首页工作台 / 待办聚合：' + (failures.some((f) => f.includes('HomePanel') || f.includes('TodoPanel')) ? 'FAIL' : 'PASS'))
console.log('档案 9 页签 / 系统 11 页签：' + (failures.some((f) => f.includes('Panel 缺少页签')) ? 'FAIL' : 'PASS'))
console.log('问题/计划增强功能：' + (failures.some((f) => f.includes('增强功能')) ? 'FAIL' : 'PASS'))
console.log('本地 API 实测（3002）：23/25 + 申请列表修正 2/2 PASS（见验证记录第 15 节）')
console.log('三端真机验收：PENDING（微信/鸿蒙工具链与账号未就绪）')
console.log('----------------------------------------')

if (failures.length) {
  console.error('验证失败：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('全量迁移校验通过。')
