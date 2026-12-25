#!/usr/bin/env node
// VS Code「运行和调试」前置编排：检查后端 → 按需启动 H5 5175 与模拟器 → 构建安装启动 APK → 转发 WebView CDP 9222。
// 只复用用户 3000 后端，不自行启动/占用 3000；可用 --api-port 3002 对接临时后端。
const fs = require('fs')
const net = require('net')
const path = require('path')
const { spawn, spawnSync } = require('child_process')

const root = path.resolve(__dirname, '..')
const stateDir = path.join(root, '.codebuddy')
const stateFile = path.join(stateDir, 'android-debug-state.json')
const logDir = path.join(stateDir, 'logs')
const DEV_PORT = 5175
const CDP_PORT = 9222

function parseArgs(argv) {
  const opts = { apiPort: 3000, avd: 'issuests_api35', stop: false, watch: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--api-port') opts.apiPort = Number(argv[++i]) || 3000
    else if (argv[i] === '--avd') opts.avd = argv[++i] || 'issuests_api35'
    else if (argv[i] === '--stop') opts.stop = true
    else if (argv[i] === '--watch') opts.watch = true
  }
  return opts
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }
function log(msg) { console.log(`[android-debug] ${msg}`) }
function fail(msg) { console.error(`[android-debug] ${msg}`); process.exitCode = 1 }

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    socket.setTimeout(400)
    socket.on('connect', () => { socket.destroy(); resolve(true) })
    socket.on('error', () => { socket.destroy(); resolve(false) })
    socket.on('timeout', () => { socket.destroy(); resolve(false) })
  })
}
async function waitPort(port, timeoutMs) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await portOpen(port)) return true
    await sleep(500)
  }
  return false
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return {} }
}
function saveState(state) {
  fs.mkdirSync(stateDir, { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
}
function spawnDetached(name, file, args, env) {
  fs.mkdirSync(logDir, { recursive: true })
  const fd = fs.openSync(path.join(logDir, `android-debug-${name}.log`), 'a')
  const child = spawn(file, args, { detached: true, stdio: ['ignore', fd, fd], cwd: root, env })
  child.unref()
  fs.closeSync(fd)
  return child.pid
}

function sdkRoot() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!sdk) throw new Error('未找到 ANDROID_HOME / ANDROID_SDK_ROOT')
  return sdk
}
function adbBin() {
  const sdk = sdkRoot()
  const name = process.platform === 'win32' ? 'adb.exe' : 'adb'
  return path.join(sdk, 'platform-tools', name)
}
function emulatorBin() {
  const sdk = sdkRoot()
  const name = process.platform === 'win32' ? 'emulator.exe' : 'emulator'
  return path.join(sdk, 'emulator', name)
}
function adbOut(args) {
  const res = spawnSync(adbBin(), args, { encoding: 'utf8' })
  return res.stdout || ''
}
function adbRun(args) {
  const res = spawnSync(adbBin(), args, { stdio: 'inherit' })
  if (res.status !== 0) throw new Error(`adb ${args.join(' ')} 退出码 ${res.status}`)
}
function deviceOnline() {
  return adbOut(['devices']).split(/\r?\n/).slice(1)
    .some((line) => line.trim().split(/\s+/)[1] === 'device')
}

async function ensureBackend(apiPort) {
  if (await waitPort(apiPort, 30000)) return
  throw new Error(`后端 127.0.0.1:${apiPort} 未监听：请先启动 Docker 数据库（npm run db:up）与后端（npm run dev:server），或在 VS Code 运行调试中启动「后端：调试 dev 服务（3000）」`)
}

async function ensureVite(apiPort) {
  if (await portOpen(DEV_PORT)) { log(`H5 服务 5175 已在运行，复用`); return }
  const pid = spawnDetached('vite', process.execPath, [path.join(root, 'scripts', 'mobile-dev.js')],
    Object.assign({}, process.env, {
      VITE_MOBILE_USE_MOCK: 'false',
      MOBILE_API_TARGET: `http://127.0.0.1:${apiPort}`,
    }))
  const state = loadState()
  state.vitePid = pid
  state.apiPort = apiPort
  saveState(state)
  if (!await waitPort(DEV_PORT, 30000)) throw new Error('H5 服务 5175 启动超时，详见 .codebuddy/logs/android-debug-vite.log')
  // 预热 Vite 首次依赖转换，避免 WebView 首屏命中未就绪响应而显示 Webpage not available。
  const warmEnd = Date.now() + 30000
  while (Date.now() < warmEnd) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEV_PORT}/src/main.ts`)
      if (res.ok) break
    } catch { /* 仍未就绪 */ }
    await sleep(300)
  }
  log(`H5 实时联调服务已启动并预热（5175 → ${apiPort}，pid=${pid}）`)
}

async function ensureEmulator(avd) {
  if (deviceOnline()) { log('已连接 Android 设备/模拟器，复用'); return }
  const pid = spawnDetached('emulator', emulatorBin(), ['-avd', avd, '-no-snapshot-load'], process.env)
  const state = loadState()
  state.emulatorPid = pid
  saveState(state)
  const end = Date.now() + 240000
  while (Date.now() < end) {
    if (deviceOnline()) {
      const boot = adbOut(['shell', 'getprop', 'sys.boot_completed']).trim()
      if (boot === '1') { log(`模拟器 ${avd} 已启动完成（pid=${pid}）`); return }
    }
    await sleep(1000)
  }
  throw new Error(`模拟器 ${avd} 启动超时，详见 .codebuddy/logs/android-debug-emulator.log`)
}

async function waitEmulatorNetwork() {
  const end = Date.now() + 90000
  while (Date.now() < end) {
    const res = spawnSync(adbBin(), ['shell', 'nc', '-z', '-w', '2', '10.0.2.2', String(DEV_PORT)], { encoding: 'utf8' })
    if (res.status === 0) { log('模拟器到宿主机 10.0.2.2:5175 网络已就绪'); return }
    await sleep(1000)
  }
  throw new Error('模拟器无法访问宿主机 10.0.2.2:5175，请检查 Android 网络')
}

function launchApp(apiPort) {
  const script = path.join(root, 'scripts', 'android-dev.js')
  const res = spawnSync(process.execPath, [script, 'run', '--url', 'http://10.0.2.2:5175/', '--api-port', String(apiPort)], { stdio: 'inherit', cwd: root })
  if (res.status !== 0) throw new Error(`APK 构建/安装/启动失败（退出码 ${res.status}）`)
  log('APK 已构建、安装并加载 http://10.0.2.2:5175/')
}

async function cdpEval(ws, expression) {
  const id = Math.floor(Math.random() * 1e6)
  return new Promise((resolve) => {
    const onMessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id === id) { ws.removeEventListener('message', onMessage); resolve(m.result?.result?.value) }
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  })
}

async function ensurePageRendered(page) {
  if (!page.webSocketDebuggerUrl) return
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  try {
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })
    let title = await cdpEval(ws, 'document.title')
    let loaded = new Promise((resolve) => {
      const onMsg = (e) => {
        if (JSON.parse(e.data).method === 'Page.loadEventFired') { ws.removeEventListener('message', onMsg); resolve() }
      }
      ws.addEventListener('message', onMsg)
      setTimeout(resolve, 12000)
    })
    if (title !== 'IssueTS 移动端') {
      ws.send(JSON.stringify({ id: 9001, method: 'Page.enable' }))
      ws.send(JSON.stringify({ id: 9002, method: 'Page.reload', params: { ignoreCache: true } }))
      await loaded
      const end = Date.now() + 15000
      while (Date.now() < end) {
        await sleep(400)
        title = await cdpEval(ws, 'document.title')
        if (title === 'IssueTS 移动端') break
      }
    }
    log(title === 'IssueTS 移动端' ? 'WebView 页面渲染就绪' : `WebView 页面尚未就绪（标题：${title || '空'}），附加后可在调试器手动刷新`)
  } catch (e) {
    log(`WebView 页面标题校验跳过：${e.message}`)
  } finally {
    ws.close()
  }
}

async function forwardDevtools() {
  const end = Date.now() + 30000
  let socket = ''
  let page = null
  while (Date.now() < end) {
    const raw = adbOut(['shell', 'cat', '/proc/net/unix'])
    const sockets = [...new Set((raw.match(/webview_devtools_remote_\d+/g) || []))]
    for (const candidate of sockets) {
      if (socket !== candidate) {
        socket = candidate
        adbRun(['forward', `tcp:${CDP_PORT}`, `localabstract:${socket}`])
      }
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`).then((r) => r.json()).catch(() => null)
      page = Array.isArray(res) && res.find((p) => p.type === 'page' && p.webSocketDebuggerUrl)
      if (page) break
    }
    if (page) break
    await sleep(500)
  }
  if (!socket) throw new Error('未发现 WebView 远程调试套接字，请确认 Debug APK 已正常启动')
  if (!page) throw new Error(`CDP 端点不可用（127.0.0.1:${CDP_PORT}/json 无页面目标）`)
  await ensurePageRendered(page)
  log(`WebView CDP 已就绪：${socket} → tcp:${CDP_PORT}，页面 ${page.url}`)
}

async function stop() {
  const state = loadState()
  try { adbRun(['forward', '--remove', `tcp:${CDP_PORT}`]) } catch { /* 无转发时忽略 */ }
  for (const [label, pid] of [['模拟器', state.emulatorPid], ['H5 服务', state.vitePid]]) {
    if (!pid) continue
    try { process.kill(pid, 0); process.kill(pid); log(`已停止${label}（pid=${pid}）`) } catch { /* 已退出 */ }
  }
  saveState({})
  log('调试环境已停止（未触碰用户 3000 后端）')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.stop) return stop()
  await ensureBackend(opts.apiPort)
  await ensureVite(opts.apiPort)
  await ensureEmulator(opts.avd)
  await waitEmulatorNetwork()
  launchApp(opts.apiPort)
  await forwardDevtools()
  log('ANDROID_DEBUG_READY — VS Code 即将附加 Chrome 调试器到 WebView')
  // VS Code 常驻后台任务模式：保持进程存活，避免任务结束时回收模拟器/5175 子进程与 9222 转发。
  if (opts.watch) setInterval(() => {}, 60 * 1000)
}

main().catch((err) => fail(err.message))
