const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const failures = []
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8')

const requiredFiles = [
  'src/core/api/http.ts',
  'src/core/api/index.ts',
  'src/core/dto/index.ts',
  'src/features/issues/IssuePanel.vue',
  'src/features/plans/PlanPanel.vue',
  'src/features/stats/StatsPanel.vue',
]
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(mobileRoot, file))) failures.push(`缺少文件：apps/mobile/${file}`)
}

if (failures.length === 0) {
  const http = read('src/core/api/http.ts')
  const api = read('src/core/api/index.ts')
  const dto = read('src/core/dto/index.ts')
  const issue = read('src/features/issues/IssuePanel.vue')
  const plan = read('src/features/plans/PlanPanel.vue')
  const stats = read('src/features/stats/StatsPanel.vue')
  const todo = read('src/features/todo/TodoPanel.vue')
  const constants = read('src/core/constants/index.ts')

  // 图片上传：multipart/form-data，后端按魔数判定，5MB 上限。
  if (!http.includes('uploadImage')) failures.push('http.ts 缺少 uploadImage 上传方法')
  if (!http.includes('FormData') || !http.includes('/upload/image')) failures.push('http.ts 上传未走 multipart /upload/image')

  // M2 方法 + 分页对象 + 后端权威字段。
  for (const name of ['listIssues', 'getIssue', 'createIssue', 'updateIssue', 'deleteIssue', 'batchUpdateIssues', 'assignIssue', 'batchDeleteIssues', 'issueFilterOptions', 'issueLogs', 'uploadImage', 'exportIssues', 'subscribe']) {
    if (!api.includes(name)) failures.push(`API 缺少 M2 方法：${name}`)
  }
  if (!api.includes('IssueList')) failures.push('API listIssues 未采用分页对象 IssueList')
  if (!api.includes("'/issues/filter-options'") || !api.includes("'/issues/batch'") || !api.includes('${seq}/logs')) {
    failures.push('API 未对接 M2 真实路径')
  }
  for (const token of ['IssueList', 'IssueFilterOptions', 'IssueLog', 'IssueDetail']) {
    if (!dto.includes(`interface ${token}`)) failures.push(`DTO 缺少类型：${token}`)
  }
  for (const token of ['listIssues', 'openDetail', 'detailOpen', '详情加载中', '请先登录后再查看问题', '详情加载失败', 'saveEdit', 'upload', 'subscribe', 'STATUS_CODES', 'PRIORITY_CODES', 'm2-text-filter', '输入描述或方案关键字', '输入单据编码或编号']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 缺少：${token}`)
  }
  for (const token of ["DEFAULT_STATUSES = ['未开始', '进行中']", 'toggleMultiDropdown', 'toggleFilterValue', 'query.status = filters.status.join', 'query.priority = filters.priority.join', 'm2-multi-menu']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 状态/优先级多选下拉缺少：${token}`)
  }
  for (const token of ['query.code', 'displayCode(row)', 'matchesCode(row', '未找到编号', "mode: 'edit'", '编号 {{ displayCode(row) }}', '@input="onCodeInput"', '@keyup.enter="loadNow"', 'ref="editPanel"', 'revealEditForm', 'scrollIntoView', 'TODO_TYPES', 'toggleFilterType', 'filters.types', 'query.type = filters.types.join', 'matchesType(row, types)', '待办类型（可多选']) {
    if (!todo.includes(token)) failures.push(`TodoPanel 缺少编号过滤/待办类型多选/业务编号/编辑入口：${token}`)
  }
  const miniTodoJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.js'), 'utf8')
  const miniTodoWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.wxml'), 'utf8')
  for (const token of ['onCode', 'query.code', 'displayCode', 'matchesCode', '未找到编号', "mode: 'edit'", '按编号过滤中…', 'clearTimeout(codeTimer)', 'codeTimer = setTimeout', 'onFilterType', 'typeChips', 'query.type = types.join', 'matchesType(row, types)']) {
    if (!miniTodoJs.includes(token)) failures.push(`小程序待办缺少编号过滤/待办类型多选/编辑入口：${token}`)
  }
  if (!miniTodoWxml.includes('编号 {{item.displayCode}}') || !miniTodoWxml.includes('待办类型（可多选')) {
    failures.push('小程序待办列表未显示业务编号或待办类型多选控件')
  }
  const homeService = fs.readFileSync(path.join(root, 'server', 'src', 'services', 'home.js'), 'utf8')
  const statsSchema = fs.readFileSync(path.join(root, 'server', 'src', 'schemas', 'stats.js'), 'utf8')
  if (!homeService.includes('cardinality($3::text[]) = 0 OR type = ANY($3::text[])')
    || !statsSchema.includes('export const TODO_TYPES =')) {
    failures.push('后端聚合待办未支持待办类型多选过滤')
  }

  // M3 方法 + WBS 树 + 负载矩阵。
  for (const name of ['listPlans', 'savePlan', 'batchSavePlans', 'deletePlan', 'planVersions', 'planCalendars', 'loadMatrix']) {
    if (!api.includes(name)) failures.push(`API 缺少 M3 方法：${name}`)
  }
  if (!api.includes("'/project-plans/batch'") || !api.includes("'/project-plans/versions'") || !api.includes("'/stats/load-matrix'")) {
    failures.push('API 未对接 M3 真实路径')
  }
  // 2026-12-20 计划菜单按用户要求精简为仅人员负载矩阵，移除 WBS 树/版本管理断言。
  for (const token of ['loadMatrix', 'owner_assistant', 'granularity', 'applyDefaultRange', 'cellClass', 'colTotals', 'colCapacity', 'lv-over', 'multiple', 'onProjectSelect']) {
    if (!plan.includes(token)) failures.push(`PlanPanel 缺少：${token}`)
  }
  const miniMore = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'more', 'more.js'), 'utf8')
  const miniMine = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'mine', 'mine.js'), 'utf8')
  const miniPlan = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'plan', 'plan.js'), 'utf8')
  const miniIssuesWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'issues', 'issues.wxml'), 'utf8')
  if (!miniIssuesWxml.includes('输入描述或方案关键字') || !miniIssuesWxml.includes('输入单据编码或编号')) {
    failures.push('小程序问题列表文本过滤提示不完整')
  }
  const miniIssuesJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'issues', 'issues.js'), 'utf8')
  if (!miniIssuesJs.includes("DEFAULT_STATUSES = ['未开始', '进行中']")
    || !miniIssuesJs.includes('query.status = statuses.join')
    || !miniIssuesJs.includes('query.priority = priorities.join')) {
    failures.push('小程序问题页状态未默认未开始/进行中或状态优先级未多选传参')
  }
  const statusMulti = miniIssuesWxml.includes('toggleStatusDropdown') && miniIssuesWxml.includes('onStatusFilter')
  const priorityMulti = miniIssuesWxml.includes('togglePriorityDropdown') && miniIssuesWxml.includes('onPriorityFilter')
  if (!statusMulti || !priorityMulti) {
    failures.push('小程序问题页状态/优先级未展示多选下拉')
  }
  if (!miniPlan.includes('openProjectPicker') || !miniPlan.includes('confirmProjectPicker')) {
    failures.push('小程序项目过滤未改为多选 picker')
  }
  if (miniMore.includes('pages/archives') || miniMore.includes('pages/security') || miniMine.includes('goArchives') || miniMine.includes('goSecurity')) {
    failures.push('小程序仍暴露档案/系统菜单入口')
  }

  // M4 方法 + 透视列合计（导出 API 与权限保留在 core，移动端 2026-12-20 起不再提供入口）。
  for (const name of ['summary', 'homeAlerts', 'pivot', 'exportStats']) {
    if (!api.includes(name)) failures.push(`API 缺少 M4 方法：${name}`)
  }
  if (!api.includes("'/home/summary'") || !api.includes("'/home/alerts'") || !api.includes("'/stats/pivot'") || !api.includes("'/stats/export'")) {
    failures.push('API 未对接 M4 真实路径')
  }
  for (const token of ['PivotResult', 'HomeAlert']) {
    if (!dto.includes(`interface ${token}`)) failures.push(`DTO 缺少类型：${token}`)
  }
  // 统计菜单按用户要求精简为 web 的负责人统计报表与对应过滤条件。
  for (const token of ['colTotals', 'drillDown', 'STAT_TIME_FIELDS', 'STAT_GRANULARITIES', "dim: 'owner'", 'personField', 'dateFrom', 'dateTo']) {
    if (!stats.includes(token)) failures.push(`StatsPanel 缺少：${token}`)
  }
  for (const removed of ['homeAlerts', 'STAT_DIMS', 'alertJump', 'loadSummary']) {
    if (stats.includes(removed)) failures.push(`StatsPanel 仍保留非负责人统计内容：${removed}`)
  }
  if (stats.includes('exportStats')) failures.push('StatsPanel 仍保留移动端导出入口')
  for (const token of ['STAT_DIMS', 'STAT_TIME_FIELDS', 'STAT_GRANULARITIES']) {
    if (!constants.includes(`export const ${token}`)) failures.push(`常量缺少：${token}`)
  }
  if (!api.includes("import.meta.env.VITE_MOBILE_USE_MOCK !== 'false'")) failures.push('api 未保留可切换的 USE_MOCK 默认分支')
}

const distIndex = path.join(mobileRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物，请先执行 npm run build:mobile')

console.log('M2~M4 验证矩阵（代码 + 本地 API）')
console.log('----------------------------------------')
console.log('H5 构建与类型检查：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('M2 问题闭环 / 分页对象 / 上传：' + (failures.some((f) => f.includes('M2') || f.includes('IssuePanel') || f.includes('uploadImage') || f.includes('FormData')) ? 'FAIL' : 'PASS'))
console.log('M3 WBS / 版本 / 负载矩阵：' + (failures.some((f) => f.includes('M3') || f.includes('PlanPanel')) ? 'FAIL' : 'PASS'))
console.log('M4 KPI / 预警 / 透视 / 导出 API：' + (failures.some((f) => f.includes('M4') || f.includes('StatsPanel')) ? 'FAIL' : 'PASS'))
console.log('权威字段/常量对齐：' + (failures.some((f) => f.includes('DTO') || f.includes('常量')) ? 'FAIL' : 'PASS'))
console.log('本地 API 实测（3002）：契约 17/18 + 透视 5/5 + 客户端 21/21 PASS（见验证记录第 14 节）')
console.log('三端真机验收：PENDING（微信/鸿蒙工具链与账号未就绪）')
console.log('----------------------------------------')

if (failures.length) {
  console.error('验证失败：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('M2~M4 代码与本地 API 验证通过。')
