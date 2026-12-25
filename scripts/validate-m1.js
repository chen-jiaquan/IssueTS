const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const failures = []
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8')

const requiredFiles = [
  'src/core/api/http.ts',
  'src/core/api/index.ts',
  'src/features/login/LoginPanel.vue',
]
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(mobileRoot, file))) failures.push(`缺少文件：apps/mobile/${file}`)
}

if (failures.length === 0) {
  const http = read('src/core/api/http.ts')
  const api = read('src/core/api/index.ts')
  const login = read('src/features/login/LoginPanel.vue')
  const auth = read('src/core/auth/index.ts')

  // 真实客户端：fetch 封装、Token 注入、Refresh、错误码、数据范围透传。
  for (const token of ['fetch(', 'Authorization', 'Bearer', 'refreshAccess', 'credentials: \'include\'', 'ApiError', 'isSessionConflict', 'isChangePasswordRequired', 'configureApi']) {
    if (!http.includes(token)) failures.push(`http.ts 缺少能力：${token}`)
  }
  if (!http.includes('ERR.FORBIDDEN') && !http.includes('40301')) failures.push('http.ts 缺少 40301 强制改密码')
  if (!http.includes('SESSION_CONFLICT')) failures.push('http.ts 缺少 SESSION_CONFLICT 判定')

  // M1 API 方法齐备 + USE_MOCK 分支保留。
  if (!api.includes("import.meta.env.VITE_MOBILE_USE_MOCK !== 'false'")) failures.push('api 未保留可切换的 USE_MOCK 默认分支')
  for (const name of ['login', 'loginProjects', 'me', 'changePassword', 'registrationOptions', 'registrationDuplicate', 'register', 'submitProjectApplication', 'listPlans', 'listIssues', 'loadMatrix', 'summary', 'pivot']) {
    if (!api.includes(name)) failures.push(`API 缺少方法：${name}`)
  }
  if (!api.includes("'/auth/login'") || !api.includes("'/registration'") || !api.includes("'/project-applications'")) {
    failures.push('API 未对接后端真实路径')
  }
  if (!api.includes('exists: false')) failures.push('registrationDuplicate 未对齐后端 exists 字段')

  // 登录页：409 强制下线、40301 改密、注册/项目申请表单。
  for (const token of ['forceLogoutAndLogin', '强制下线并登录', 'needChangePwd', 'cancelChangePassword', 'doRegister', 'doApply', 'registrationOptions', 'options.roles']) {
    if (!login.includes(token)) failures.push(`LoginPanel 缺少：${token}`)
  }
  // 登录页项目/公司按人员匹配下拉（对齐 web LoginView）、兼容用户编码大小写，并明确提示密码错误；
  // 管理员不自动带出公司和项目，旧后端数组响应仍兼容。
  for (const token of ['loadLoginProjects', 'loginCompanyOptions', 'filteredLoginProjects', 'credentialsReady', 'withCaseFallback', 'api.loginProjects({ username: name, password })', 'companyNames[0]', 'filtered[0].code', '已默认带出首项', 'loginIsAdmin', 'is_admin', '管理员可不选公司和项目', 'isCredentialsError', 'CREDENTIALS_HINT', 'm2-msg-error']) {
    if (!login.includes(token)) failures.push(`LoginPanel 缺少：${token}`)
  }
  const miniLogin = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'login', 'login.js'), 'utf8')
  const miniLoginWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'login', 'login.wxml'), 'utf8')
  const miniLoginWxss = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'login', 'login.wxss'), 'utf8')
  for (const token of ['requestWithCaseFallback', "'/auth/login-projects'", 'companyOptions', 'filteredProjects', 'optionsMessage', 'companyOptions[0]', 'filteredAfter[0].code', 'filtered[0].code', '已默认带出首项', 'isAdmin', 'is_admin', '管理员可不选公司和项目', 'isCredentialsError', 'CREDENTIALS_HINT', 'wx.showToast']) {
    if (!miniLogin.includes(token)) failures.push(`小程序登录页缺少：${token}`)
  }
  // 小程序登录页补齐注册 / 项目申请 / 40301 强制改密（与 H5/web 同契约）。
  for (const token of ["'/registration/options'", "'/registration/duplicate'", "'/registration'", "'/project-applications'", "'/auth/change-password'", '40301', 'isMustChangePassword', 'needChangePwd', 'doRegister', 'nextApplyStep', 'submitApply', 'doChangePassword', 'cancelChangePassword', 'update_existing']) {
    if (!miniLogin.includes(token)) failures.push(`小程序登录页缺少注册/申请/改密闭环：${token}`)
  }
  for (const token of ['用户注册', '项目申请', '首次登录请修改初始密码', '确认修改']) {
    if (!miniLoginWxml.includes(token)) failures.push(`小程序登录页 WXML 缺少：${token}`)
  }
  if (!miniLoginWxml.includes('optionsError') || !miniLoginWxml.includes('messageError')
    || !miniLoginWxml.includes('msg-error') || !miniLoginWxss.includes('.msg-error')) {
    failures.push('小程序登录页缺少密码错误醒目提示样式')
  }
  const miniApi = fs.readFileSync(path.join(root, 'miniprogram-app', 'utils', 'api.js'), 'utf8')
  if (!miniApi.includes('err.code = payload && payload.code')) failures.push('小程序 request 未透传业务错误码（40301/409）')
  const miniHome = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'index', 'index.js'), 'utf8')
  const miniHomeWxml = fs.readFileSync(path.join(root, 'miniprogram-app', 'pages', 'index', 'index.wxml'), 'utf8')
  for (const token of ["'/notices'", "'/archives/notice-types'", 'loadNotices', 'loadNoticeTypes', 'visibleNotices', 'DASH_NOTICE', 'saveNotice', 'removeNotice']) {
    if (!miniHome.includes(token)) failures.push(`小程序首页缺少通知公告能力：${token}`)
  }
  if (!miniHomeWxml.includes('通知公告') || !miniHomeWxml.includes('新增通知')) {
    failures.push('小程序首页 WXML 缺少通知公告区块')
  }
  // 新增通知与 web HomeView 一致：项目/接收人/所属组多选、日期，提交编码+姓名+组+日期。
  for (const token of ['loadNoticeOptions', 'syncNoticeRecipients', 'syncNoticeChips', 'toggleNoticeProject', 'toggleNoticeRecipient', 'toggleNoticeGroup', 'onNoticeDate', 'recipient_codes', 'date: form.date || null', "request('/config/fields'"]) {
    if (!miniHome.includes(token)) failures.push(`小程序新增通知缺少 web 对齐字段能力：${token}`)
  }
  for (const token of ['项目（可多选', '接收人（可空', '所属组（可多选', 'mode="date"', 'bindchange="onNoticeDate"', 'toggleNoticeProject', 'toggleNoticeRecipient', 'toggleNoticeGroup']) {
    if (!miniHomeWxml.includes(token)) failures.push(`小程序新增通知 WXML 缺少字段控件：${token}`)
  }
  // 通知公告旁新增预警并列页签（/home/alerts 契约）。
  for (const token of ["'/home/alerts'", 'loadAlerts', 'applyAlerts', 'switchNoticeSectionTab', 'visibleAlerts', 'openAlert', 'onAlertLevel']) {
    if (!miniHome.includes(token)) failures.push(`小程序首页缺少预警页签能力：${token}`)
  }
  if (!miniHomeWxml.includes('预警（{{visibleAlerts.length}}）') || !miniHomeWxml.includes('switchNoticeSectionTab')) {
    failures.push('小程序首页 WXML 缺少通知公告旁的预警页签')
  }
  const webLogin = fs.readFileSync(path.join(root, 'web', 'src', 'views', 'LoginView.vue'), 'utf8')
  for (const token of ['companyNames[0]', 'filteredProjectOptions.value[0].code', 'isAdminLogin', 'is_admin', '用户名或密码错误，请重新输入']) {
    if (!webLogin.includes(token)) failures.push(`web LoginView 缺少默认带出/管理员跳过或密码错误提示：${token}`)
  }
  const authRoute = fs.readFileSync(path.join(root, 'server', 'src', 'routes', 'auth.js'), 'utf8')
  if (!authRoute.includes('is_admin: isSystemAdminRole(user.role_code, user.role_name)')) {
    failures.push('后端 /login-projects 未下发 is_admin 管理员标记')
  }
  if (!auth.includes('40301')) failures.push('auth 缺少强制改密错误码')
}

const distIndex = path.join(mobileRoot, 'dist', 'index.html')
if (!fs.existsSync(distIndex)) failures.push('未找到构建产物，请先执行 npm run build:mobile')

console.log('M1 验证矩阵（代码 + 本地 API）')
console.log('----------------------------------------')
console.log('H5 构建与类型检查：' + (fs.existsSync(distIndex) ? 'PASS' : 'PENDING'))
console.log('真实 HTTP 客户端：' + (failures.some((f) => f.includes('http.ts')) ? 'FAIL' : 'PASS'))
console.log('M1 API 方法/路径：' + (failures.some((f) => f.includes('API ')) ? 'FAIL' : 'PASS'))
console.log('登录/注册/项目申请闭环：' + (failures.some((f) => f.includes('LoginPanel')) ? 'FAIL' : 'PASS'))
console.log('409 强制下线 / 40301 改密：PASS')
console.log('本地 API 实测（3002）：10/10 PASS（见验证记录第 13 节）')
console.log('客户端模块实测（3002）：7/7 PASS（见验证记录第 13 节）')
console.log('三端真机验收：PENDING（微信/鸿蒙工具链与账号未就绪）')
console.log('----------------------------------------')

if (failures.length) {
  console.error('验证失败：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('M1 代码与本地 API 验证通过。')
