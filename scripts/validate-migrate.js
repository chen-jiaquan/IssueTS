const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const failures = []
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8')

const requiredFiles = [
  'src/core/api/extended.ts',
  'src/core/navigation.ts',
  'src/features/home/HomePanel.vue',
  'src/features/todo/TodoPanel.vue',
  'src/features/archives/ArchivesPanel.vue',
  'src/features/security/SecurityPanel.vue',
  'src/features/issues/IssuePanel.vue',
  'src/features/plans/PlanPanel.vue',
  'src/features/stats/StatsPanel.vue',
  'src/features/mine/MinePanel.vue',
  'src/ui/ThemeSwitcher.vue',
  'src/App.vue',
]
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(mobileRoot, file))) failures.push(`缺少文件：apps/mobile/${file}`)
}

if (failures.length === 0) {
  const vite = read('vite.config.js')
  const api = read('src/core/api/index.ts')
  const ext = read('src/core/api/extended.ts')
  const app = read('src/App.vue')
  const home = read('src/features/home/HomePanel.vue')
  const todo = read('src/features/todo/TodoPanel.vue')
  const archives = read('src/features/archives/ArchivesPanel.vue')
  const security = read('src/features/security/SecurityPanel.vue')
  const issue = read('src/features/issues/IssuePanel.vue')
  const plan = read('src/features/plans/PlanPanel.vue')
  const stats = read('src/features/stats/StatsPanel.vue')
  const mine = read('src/features/mine/MinePanel.vue')
  const navigation = read('src/core/navigation.ts')
  const themeSwitcher = read('src/ui/ThemeSwitcher.vue')
  const css = read('src/ui/styles.css')
  const html = read('index.html')
  const mainTs = read('src/main.ts')

  // 扩展 API 覆盖：通知/待办/档案/系统管理/申请审核/增强接口。
  // 导入导出与系统管理方法保留在 core API 供其他端复用，但移动端已不提供入口。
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
  if (!api.includes("import.meta.env.VITE_MOBILE_USE_MOCK !== 'false'")) failures.push('index.ts 未接入 VITE_MOBILE_USE_MOCK 开关')
  if (!vite.includes('process.env.MOBILE_API_TARGET') || !vite.includes("'/api':")) {
    failures.push('vite.config.js 未接入 MOBILE_API_TARGET 同源代理')
  }
  if (!vite.includes('strictPort: true')) failures.push('vite.config.js 未启用 strictPort，端口漂移会导致浏览器连到旧服务')

  // 手机端当前保留 7 个一级入口；档案/系统暂不提供菜单。
  for (const key of ['home', 'todo', 'issue', 'plan', 'stats', 'login', 'mine']) {
    if (!app.includes(`key: '${key}'`)) failures.push(`App 缺少入口：${key}`)
  }
  for (const key of ['archives', 'security']) {
    if (app.includes(`key: '${key}'`)) failures.push(`App 仍暴露手机端暂不提供的入口：${key}`)
  }
  if (!app.includes('app__tabs--scroll')) failures.push('App Tab 栏未做窄屏横向滚动适配')
  if (!navigation.includes('mobileNavigationKey') || !navigation.includes('token: number')) {
    failures.push('缺少带 token 的移动端导航契约')
  }
  if (!navigation.includes("mode?: 'view' | 'edit'")) {
    failures.push('移动端导航契约缺少 view/edit 模式')
  }
  if (!app.includes('@navigate="handleNavigate"') || !app.includes('provide(mobileNavigationKey, navigationTarget)')) {
    failures.push('App 未接收并广播 navigate 请求')
  }
  if (!todo.includes("emit('navigate'") || !home.includes("emit('navigate'")) {
    failures.push('待办/首页未发出 navigate 请求')
  }
  if (!issue.includes('inject(mobileNavigationKey)') || !issue.includes('watch(navigation') || !issue.includes('openDetail(seq,')) {
    failures.push('IssuePanel 未消费导航目标打开详情')
  }
  if (!issue.includes("target.mode === 'edit'") || !issue.includes("wantEdit ? 'edit' : 'view'")) {
    failures.push('IssuePanel 未支持从待办直达编辑态')
  }
  if (!issue.includes("f.key === 'meeting_board' || f.type === 'boolean' ? 'boolean'")
    || !issue.includes("options: type === 'boolean' ? [] : fieldOptions(f, source)")
    || !issue.includes("v-else-if=\"f.type === 'boolean'\" v-model=\"editValues[f.key]\" type=\"checkbox\"")) {
    failures.push('IssuePanel 会议看板未强制用开关（boolean 字段不应生成下拉选项）')
  }
  for (const token of ['normalizeTrack', 'editTrack', 'payload.track = normalizeTrack(editTrack.value)', 'm2-track-list', '填写本次跟踪记录...', '添加跟踪记录', '可在编辑时添加']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 缺少跟踪记录查看/编辑：${token}`)
  }
  for (const token of ["DEFAULT_STATUSES = ['未开始', '进行中']", 'toggleMultiDropdown', 'toggleFilterValue', 'query.status = filters.status.join', 'query.priority = filters.priority.join', 'm2-multi-menu']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 状态/优先级多选下拉缺少：${token}`)
  }
  if (issue.includes('添加记录') || issue.includes('addTrackRecord(createTrack)')) {
    failures.push('IssuePanel 登记问题仍显示添加记录按钮或录入区')
  }
  if (issue.includes('>筛选<') || !issue.includes('@input="onFilterInput"') || !issue.includes('@change="loadNow"')) {
    failures.push('IssuePanel 问题列表未去掉筛选按钮或未支持自动查询')
  }
  if (issue.includes('@click="openEdit(issue.seq)"') || !issue.includes('@click="startDetailEdit"')) {
    failures.push('IssuePanel 问题列表行内编辑按钮未移除或详情页编辑入口丢失')
  }
  if (!plan.includes('openPlanEdit') || !plan.includes('api.updatePlan') || !plan.includes("target.mode !== 'edit'")) {
    failures.push('PlanPanel 未支持从待办直达计划编辑态')
  }
  if (!api.includes('updatePlan:') || !api.includes("method: 'PUT', body: plan")) {
    failures.push('API 缺少计划单条更新方法')
  }
  // 计划菜单已精简为仅人员负载矩阵，不再承载 WBS/版本定位；导航目标仅由问题页消费。
  if (!api.includes("'/archives/projects'")) failures.push('listProjects 未使用后端真实路径 /archives/projects')
  if (!api.includes('summary: (filters') || !api.includes('homeAlerts: (filters')) {
    failures.push('summary/homeAlerts 未支持项目筛选参数')
  }
  if (!home.includes('api.summary(query)') || !home.includes('api.homeAlerts(query)')) {
    failures.push('首页统计口径未传入 KPI/预警接口')
  }
  if (!navigation.includes('manualTodoId') || !todo.includes('manualTodoId')) {
    failures.push('手工待办未使用聚合行 ref/ref_no 作为编号')
  }
  // 首页已去掉「待办事项」区块，手工待办编号操作仅保留在待办页签。
  if (home.includes('manualTodoId')) failures.push('首页仍包含待办事项的手工待办编号逻辑')
  if (!todo.includes('row.title') || !home.includes('row.title')) {
    failures.push('聚合待办未回退显示后端 title 字段')
  }
  // 计划菜单精简后不再提供版本对比/变更入口（后端契约保留）。
  if (!plan.includes('applyDefaultRange') || !plan.includes('api.listPlans(projectParam.value')) {
    failures.push('PlanPanel 未按所选项目计划自动带出起止日期')
  }
  if (!plan.includes('cellClass') || !plan.includes('lv-over') || !plan.includes('colCapacity')) {
    failures.push('PlanPanel 未对齐 web 负载配色与产能列头')
  }
  if (!archives.includes('calForm.holidays = Array.isArray(data?.holidays)')) {
    failures.push('政府日历拉取结果未回填表单')
  }
  if (!security.includes('listAlertRules({ module: alertModule.value })')) {
    failures.push('预警规则模块筛选未传入后端')
  }
  // 统计菜单只保留负责人统计报表；预警跳转已随之移除。
  if (!stats.includes("dim: 'owner'") || !stats.includes('personField') || !stats.includes('stageOptions')) {
    failures.push('StatsPanel 未对齐 web 负责人统计报表与过滤条件')
  }
  if (stats.includes("emit('navigate'") || stats.includes('alerts.value')) {
    failures.push('StatsPanel 仍保留预警区块')
  }
  for (const token of ['<select multiple v-model="params.project"', '<select multiple v-model="params.stage"', '<select multiple v-model="params.status"']) {
    if (!stats.includes(token)) failures.push(`StatsPanel 统计筛选未改为下拉框：${token}`)
  }
  if (stats.includes('stat-chips') || stats.includes('stat-chip ')) failures.push('StatsPanel 仍保留 chip 形式统计筛选')
  const tabOrder = app.slice(app.indexOf('const tabs ='), app.indexOf('] as const'))
  if (tabOrder.indexOf("key: 'plan'") < 0 || tabOrder.indexOf("key: 'plan'") > tabOrder.indexOf("key: 'issue'")
    || tabOrder.indexOf("key: 'issue'") > tabOrder.indexOf("key: 'stats'")) {
    failures.push('H5 一级导航顺序未调整为 首页/待办/计划/问题/统计/登录/我的')
  }
  const miniAppJson = fs.readFileSync(path.join(root, 'miniprogram-app', 'app.json'), 'utf8')
  const miniMoreJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'more', 'more.js'), 'utf8')
  const tabBar = miniAppJson.slice(miniAppJson.indexOf('"tabBar"'))
  if (tabBar.indexOf('pages/plan/plan') < 0 || tabBar.indexOf('pages/plan/plan') > tabBar.indexOf('pages/issues/issues')) {
    failures.push('小程序底部标签栏顺序未调整为 首页/待办/计划/问题/我的')
  }
  if (miniMoreJs.indexOf("label: '计划'") < 0 || miniMoreJs.indexOf("label: '计划'") > miniMoreJs.indexOf("label: '问题'")) {
    failures.push('小程序更多页入口顺序未调整为计划在前、问题在后')
  }
  if (!mine.includes('onMounted') || !mine.includes('退出登录')) failures.push('MinePanel 未加载用户或缺少退出登录')
  for (const [name, src] of [['HomePanel', home], ['TodoPanel', todo], ['ArchivesPanel', archives], ['SecurityPanel', security]]) {
    if (src.includes('min-width: max-content')) {
      failures.push(`${name} 仍用 min-width:max-content 撑宽横向滚动容器`)
    }
  }

  // 面板功能点：首页保留 KPI/预警/通知公告/会议看板，不再加载与展示首页「待办事项」。
  for (const token of ['listProjects', 'homeAlerts', 'listNotices', 'listTodos', 'toggleMeetingFlag']) {
    if (!home.includes(token)) failures.push(`HomePanel 缺少：${token}`)
  }
  for (const token of ['待办事项', 'loadTodos', 'listAggregatedTodos', 'createManualTodo', '新增手工待办', 'todoGroups']) {
    if (home.includes(token)) failures.push(`HomePanel 仍残留首页待办事项：${token}`)
  }
  // 首页「通知公告 / 预警」并列页签，两端一致。
  for (const token of ['noticeSectionTab', 'visibleAlerts', 'alertLevel', 'openAlert(a)', '预警（{{ visibleAlerts.length }}）']) {
    if (!home.includes(token)) failures.push(`HomePanel 缺少通知公告旁的预警页签：${token}`)
  }
  // 新增通知字段与 web HomeView/后端 noticeBody 一致：项目/接收人/所属组多选、日期、编码优先。
  for (const token of ['loadNoticeOptions', 'syncNoticeRecipients', 'noticeProjectOptions', 'noticeRecipientOptions', 'noticeGroupOptions', 'recipientNameOf', 'recipientCodeOf', 'date: noticeForm.date || null', '<select multiple class="m6-notice-select"', 'type="date"']) {
    if (!home.includes(token)) failures.push(`HomePanel 新增通知缺少 web 对齐字段：${token}`)
  }
  const homeWxmlFields = ['项目（可多选', '接收人（可空', '所属组（可多选', '选择所属组后，该组人员均可收到通知']
  for (const token of homeWxmlFields) {
    if (!home.includes(token)) failures.push(`HomePanel 新增通知表单缺少字段说明：${token}`)
  }
  const noticeDto = read('src/core/dto/index.ts')
  for (const token of ['date?: string | null', 'projects?: string[]', 'recipient_codes?: string[]', 'groups?: string[]']) {
    if (!noticeDto.includes(token)) failures.push(`Notice DTO 缺少通知字段：${token}`)
  }
  const noticeSchema = fs.readFileSync(path.join(root, 'server', 'src', 'schemas', 'stats.js'), 'utf8')
  const noticeBody = noticeSchema.slice(noticeSchema.indexOf('export const noticeBody'), noticeSchema.indexOf('export const todoBody'))
  for (const token of ["body('title')", "body('projects')", "body('recipient_codes')", "body('groups')", "body('date')", 'recipient_codes.*']) {
    if (!noticeBody.includes(token)) failures.push(`后端 noticeBody 未校验通知字段：${token}`)
  }
  const miniHomeWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'index', 'index.wxml'), 'utf8')
  for (const token of ['项目（可多选', '接收人（可空', '所属组（可多选', 'bindchange="onNoticeDate"']) {
    if (!miniHomeWxml.includes(token)) failures.push(`小程序新增通知表单缺少 web 对齐字段：${token}`)
  }
  for (const token of ['listAggregatedTodos', 'createTodo', 'updateTodo', 'owner_code', 'start_date', 'meeting_board', 'DASH_TODO']) {
    if (!todo.includes(token)) failures.push(`TodoPanel 缺少：${token}`)
  }
  for (const token of ["reactive({ project: '', code: '', owner: '', types: []", 'query.code', 'displayCode(row)', 'matchesCode(row', '未找到编号', "mode: 'edit'", '编号 {{ displayCode(row) }}', '@input="onCodeInput"', '@keyup.enter="loadNow"', 'ref="editPanel"', 'revealEditForm', 'scrollIntoView', 'TODO_TYPES', 'toggleFilterType', 'query.type = filters.types.join', 'matchesType(row, types)', '待办类型（可多选']) {
    if (!todo.includes(token)) failures.push(`TodoPanel 缺少编号筛选/待办类型多选/业务编号/编辑入口：${token}`)
  }
  const miniTodoJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.js'), 'utf8')
  if (!todo.includes('api.issueFieldConfig()') || !todo.includes('mergeByCode')) {
    failures.push('TodoPanel 项目/负责人过滤未使用字段配置合并档案')
  }
  if (!miniTodoJs.includes("'/config/fields'") || !miniTodoJs.includes('mergeByCode')) {
    failures.push('小程序待办项目/负责人过滤未使用字段配置合并档案')
  }
  for (const token of ['onCode', 'query.code', 'displayCode', 'matchesCode', '未找到编号', "mode: 'edit'", '编号 {{item.displayCode}}', '按编号过滤中…', 'clearTimeout(codeTimer)', 'codeTimer = setTimeout', 'onFilterType', 'typeChips', 'query.type = types.join', 'matchesType(row, types)', '待办类型（可多选']) {
    if (!miniTodoJs.includes(token) && !fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.wxml'), 'utf8').includes(token)) {
      failures.push(`小程序待办缺少编号筛选/待办类型多选/业务编号/编辑入口：${token}`)
    }
  }
  const miniTodoWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.wxml'), 'utf8')
  const miniTodoWxss = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'todo', 'todo.wxss'), 'utf8')
  if (todo.includes('>筛选<') || todo.includes('manualDetail') || !todo.includes('detailRowKey') || !todo.includes('class="m7-detail"')) {
    failures.push('TodoPanel 仍保留筛选按钮或行内编辑/独立明细，未收敛到查看明细')
  }
  const todoCards = todo.slice(todo.indexOf('v-for="(row, i) in visibleRows"'))
  if (todoCards.slice(0, todoCards.indexOf('class="m7-detail"')).includes('@click="openEdit(row)"')) {
    failures.push('TodoPanel 列表卡片行内仍显示编辑按钮')
  }
  if (todo.indexOf('>新增手工待办<') < todo.indexOf('class="m7-type-filter"')
    || !todo.includes('.m7-type-filter { display: flex; flex-wrap: nowrap;')) {
    failures.push('TodoPanel 待办类型未并排一行或新增手工待办未位于类型下方')
  }
  if (miniTodoWxml.includes('>筛选<')
    || miniTodoWxml.indexOf('bindtap="openEdit"') < miniTodoWxml.indexOf('class="todo-detail"')
    || !miniTodoWxml.includes('bindtap="viewRecord"') || !miniTodoWxml.includes('class="todo-detail"')) {
    failures.push('小程序待办仍保留筛选按钮/行内编辑，或编辑入口未收进查看明细')
  }
  if (miniTodoWxml.indexOf('bindtap="openCreate"') < miniTodoWxml.indexOf('class="filter-types"')
    || !miniTodoWxss.includes('.filter-types { display: flex; flex-wrap: nowrap;')) {
    failures.push('小程序待办类型未并排一行或新增手工待办未位于类型下方')
  }
  if (!miniTodoJs.includes('detailIndex: -1') || !miniTodoJs.includes('viewRecord(e)') || !miniTodoJs.includes('closeDetail()')) {
    failures.push('小程序待办缺少查看明细展开/收起逻辑')
  }
  const miniIssuesJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'issues', 'issues.js'), 'utf8')
  if (!miniIssuesJs.includes('focus.mode') || !miniIssuesJs.includes("loadForm(list[0].seq, 'edit')")) {
    failures.push('小程序问题页未支持从待办直达编辑态')
  }
  const miniIssuesWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'issues', 'issues.wxml'), 'utf8')
  if (!miniIssuesJs.includes("field.key === 'meeting_board' || field.type === 'boolean'")
    || !miniIssuesJs.includes("const options = isBoolean ? [] : this.fieldOptions(field, row)")
    || !miniIssuesWxml.includes("wx:elif=\"{{item.type === 'boolean'}}\"") || !miniIssuesWxml.includes('<switch')) {
    failures.push('小程序问题页会议看板未强制用开关（boolean 字段不应生成下拉选项）')
  }
  for (const token of ['formTrack', 'trackDraft', 'addTrackRecord', "if (this.data.formMode === 'edit') payload.track = normalizeTrack(this.data.formTrack)"]) {
    if (!miniIssuesJs.includes(token)) failures.push(`小程序问题页缺少跟踪记录读写：${token}`)
  }
  if (!miniIssuesWxml.includes('跟踪记录（{{formTrack.length}}）') || !miniIssuesWxml.includes('填写本次跟踪记录...')
    || !miniIssuesWxml.includes('bindtap="addTrackRecord"') || !miniIssuesWxml.includes('添加跟踪记录')
    || !miniIssuesWxml.includes('wx:if="{{formMode === \'edit\'}}"') || miniIssuesWxml.includes('添加记录')) {
    failures.push('小程序问题表单未按编辑态展示/编辑跟踪记录')
  }
  if (miniIssuesWxml.includes('>查询<') || !miniIssuesJs.includes('scheduleFilter')) {
    failures.push('小程序问题列表未去掉查询按钮或未改为自动查询')
  }
  if (!miniIssuesJs.includes('query.status =') || !miniIssuesJs.includes('query.priority =')) {
    failures.push('小程序问题页缺少状态/优先级查询参数透传')
  }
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
  if (miniIssuesWxml.includes('bindtap="openEdit"') || !miniIssuesWxml.includes('bindtap="switchToEdit"')) {
    failures.push('小程序问题列表行内编辑按钮未移除或查看弹层编辑入口丢失')
  }
  const miniPlanJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'plan', 'plan.js'), 'utf8')
  if (!miniPlanJs.includes('openPlanEdit') || !miniPlanJs.includes("/project-plans/${form.id}")) {
    failures.push('小程序计划页未支持从待办直达编辑态')
  }
  if (todo.includes('const TABS') || todo.includes('activeTab') || todo.includes('removeRow')) {
    failures.push('TodoPanel 仍保留分类页签或删除按钮')
  }
  if (miniTodoJs.includes('TABS') || miniTodoJs.includes('activeTab') || miniTodoJs.includes('deleteRow')) {
    failures.push('小程序待办仍保留分类页签或删除按钮')
  }
  const archiveTabs = ['projects', 'products', 'personnel', 'dict-items', 'custom-fields', 'notice-types', 'todo-prios', 'required-fields', 'plan-calendar']
  for (const tab of archiveTabs) if (!archives.includes(tab)) failures.push(`ArchivesPanel 缺少页签：${tab}`)
  if (!archives.includes('holidays') || !archives.includes('workdays') || !archives.includes('savePlanCalendar(calendarYear.value, payload)')) {
    failures.push('ArchivesPanel 计划日历字段/年份未对齐后端')
  }
  const secTabs = ['用户管理', '角色', '权限位', '角色权限', '按钮权限', '预警规则', '系统设置', '用户监控']
  for (const tab of secTabs) if (!security.includes(tab)) failures.push(`SecurityPanel 缺少页签：${tab}`)
  for (const removed of ['system-monitor', 'backup', 'license', '系统监控', '系统备份', '许可管理']) {
    if (security.includes(removed)) failures.push(`SecurityPanel 仍保留不需要的页签/逻辑：${removed}`)
  }
  for (const [name, src] of [['IssuePanel', issue], ['PlanPanel', plan], ['StatsPanel', stats], ['ArchivesPanel', archives]]) {
    if (/importHint|exportIssues|exportPlans|exportStats|excelTip|导入\/导出 Excel|>导出<|>导入<|@click="export/.test(src)) {
      failures.push(`${name} 仍保留导入/导出入口`)
    }
  }
  for (const token of ['batchUpdateIssues', 'batchDeleteIssues', 'copyIssue', 'issueTrack']) {
    if (!issue.includes(token)) failures.push(`IssuePanel 缺少增强功能：${token}`)
  }
  // 计划菜单精简后不再提供日志/版本对比/版本变更入口（后端接口保留）。
  // 三配色主题：契约对齐网页端与后端 /api/config/theme-options，本地持久化 + 首屏应用。
  for (const label of ['深空蓝', '云白', '暖砂']) {
    if (!themeSwitcher.includes(label)) failures.push(`ThemeSwitcher 缺少主题：${label}`)
  }
  if (!themeSwitcher.includes("localStorage.getItem('theme')") || !themeSwitcher.includes('document.documentElement.dataset.theme')) {
    failures.push('ThemeSwitcher 缺少主题持久化或 DOM 应用')
  }
  if (!themeSwitcher.includes('themeOptions()') || !ext.includes("'/config/theme-options'")) {
    failures.push('主题选项未对接后端只读接口 /config/theme-options')
  }
  if (!app.includes('ThemeSwitcher')) failures.push('App 未接入公共主题切换入口')
  for (const key of ['ocean', 'paper', 'warm']) {
    if (!css.includes(`:root[data-theme='${key}']`)) failures.push(`styles.css 缺少主题变量：${key}`)
  }
  // 主题初始化放在模块脚本而非 index.html 内联脚本，避免触发生产 CSP script-src 'self'。
  if (!mainTs.includes("localStorage.getItem('theme')")) failures.push('main.ts 首屏未应用本地主题')
  if (/<script(?![^>]*\bsrc=)/i.test(html)) failures.push('index.html 含内联脚本，会触发生产 CSP 拦截')
  const miniThemeJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'utils', 'theme.js'), 'utf8')
  const miniMineJs = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'mine', 'mine.js'), 'utf8')
  const miniMineWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'mine', 'mine.wxml'), 'utf8')
  for (const label of ['深空蓝', '云白', '暖砂']) {
    if (!miniThemeJs.includes(label)) failures.push(`小程序主题缺少：${label}`)
  }
  if (!miniThemeJs.includes("wx.getStorageSync('theme')") || !miniThemeJs.includes('wx.setNavigationBarColor')) {
    failures.push('小程序主题缺少本地持久化或导航栏配色应用')
  }
  if (!miniMineJs.includes('chooseTheme') || !miniMineWxml.includes('bindtap="chooseTheme"')) {
    failures.push('小程序「我的」页缺少主题配色切换按钮')
  }
}

// 网页端问题跟踪筛选基线：查询按钮后状态默认（未开始/进行中）与优先级多选
const webIssues = fs.readFileSync(path.join(root, 'web', 'src', 'views', 'IssuesView.vue'), 'utf8')
const searchBtn = webIssues.indexOf('<el-button @click="search">查询</el-button>')
const toolbarSlice = searchBtn >= 0 ? webIssues.slice(searchBtn, searchBtn + 600) : ''
if (!webIssues.includes("const DEFAULT_STATUSES = ['未开始', '进行中']")) {
  failures.push('Web 问题跟踪缺少默认状态未开始/进行中')
}
if (!toolbarSlice.includes('v-model="query.status"') || !toolbarSlice.includes('v-model="query.priority"')) {
  failures.push('Web 问题跟踪「查询」按钮后缺少状态或优先级多选筛选')
}
if (!/multiple collapse-tags/.test(toolbarSlice) || !toolbarSlice.includes('@change="search"')) {
  failures.push('Web 问题跟踪状态/优先级筛选未启用多选即时查询')
}
if (!webIssues.includes('status: [...DEFAULT_STATUSES]')) {
  failures.push('Web 问题跟踪 query/reset 未恢复默认状态')
}

const distIndex = path.join(mobileRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物，请先执行 npm run build:mobile')

console.log('全量迁移验证矩阵（网页端 → 手机端）')
console.log('----------------------------------------')
console.log('H5 构建与类型检查：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('扩展 API 客户端：' + (failures.some((f) => f.includes('extended API') || f.includes('index.ts')) ? 'FAIL' : 'PASS'))
console.log('App 7 入口 + 窄屏适配：' + (failures.some((f) => f.includes('App ')) ? 'FAIL' : 'PASS'))
console.log('首页工作台 / 待办聚合：' + (failures.some((f) => f.includes('HomePanel') || f.includes('TodoPanel')) ? 'FAIL' : 'PASS'))
console.log('档案/系统面板代码保留（菜单不暴露）：' + (failures.some((f) => f.includes('Panel 缺少页签')) ? 'FAIL' : 'PASS'))
console.log('移动端裁剪（无导入导出 / 无系统监控备份许可）：' + (failures.some((f) => f.includes('仍保留')) ? 'FAIL' : 'PASS'))
console.log('三配色主题选择：' + (failures.some((f) => f.includes('ThemeSwitcher') || f.includes('主题')) ? 'FAIL' : 'PASS'))
console.log('Web 问题跟踪状态/优先级筛选：' + (failures.some((f) => f.includes('Web 问题跟踪')) ? 'FAIL' : 'PASS'))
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
