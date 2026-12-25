#!/usr/bin/env node
// Android 开发调试一键脚本：工具链探测、资源同步、APK 构建、安装启动、模拟器与日志。
// 不启动/占用后端 3000；联调时复用用户 dev 后端或由独立任务启动 3002。
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const root = path.resolve(__dirname, '..')
const mobileRoot = path.join(root, 'apps', 'mobile')
const wrapper = path.join(mobileRoot, 'android-wrapper')
const distDir = path.join(mobileRoot, 'dist')
const assetsDir = path.join(wrapper, 'app', 'src', 'main', 'assets')
const apkPath = path.join(wrapper, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const ACTIVITY = 'com.issuests.mobile/.MainActivity'
const ASSET_URL = 'https://appassets.androidplatform.net/assets/index.html'
const LOCAL_HOSTS = '(10\\.0\\.2\\.2|10\\.0\\.3\\.2|127\\.0\\.0\\.1|localhost)'
const URL_RE = new RegExp(`^https?://${LOCAL_HOSTS}(:\\d+)?(/.*)?$`)
const API_BASE_RE = new RegExp(`^https?://${LOCAL_HOSTS}(:\\d+)?/api/?$`)

function parseArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url' || arg === '--api-base' || arg === '--avd' || arg === '--lines' || arg === '--api-port') {
      opts[arg.slice(2)] = argv[++i] || ''
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else if (!opts.command) {
      opts.command = arg
    }
  }
  return opts
}

function run(file, args, opts = {}) {
  const res = spawnSync(file, args, { stdio: 'inherit', cwd: opts.cwd || root, env: opts.env || process.env })
  if (res.error) throw new Error(`${file} 执行失败：${res.error.message}`)
  if (res.status !== 0) throw new Error(`${file} 退出码 ${res.status}`)
}

function output(file, args, opts = {}) {
  const res = spawnSync(file, args, { encoding: 'utf8', cwd: opts.cwd || root, env: opts.env || process.env })
  if (res.error) throw new Error(`${file} 执行失败：${res.error.message}`)
  return res.stdout || ''
}

function sdkRoot() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!sdk) throw new Error('未找到 ANDROID_HOME / ANDROID_SDK_ROOT，请先配置 Android SDK 路径')
  if (!fs.existsSync(sdk)) throw new Error(`Android SDK 目录不存在：${sdk}`)
  return sdk
}

function findTool(sdk, dir, name, extra) {
  const candidates = []
  if (extra) candidates.push(extra)
  const base = path.join(sdk, dir)
  if (fs.existsSync(base)) {
    candidates.push(path.join(base, name))
    for (const entry of fs.readdirSync(base).sort().reverse()) {
      candidates.push(path.join(base, entry, name))
    }
  }
  return candidates.find((p) => fs.existsSync(p)) || name
}

function findGradle(sdk) {
  if (process.env.GRADLE_HOME) {
    const home = process.env.GRADLE_HOME
    const jar = fs.readdirSync(path.join(home, 'lib')).find((f) => /^gradle-launcher-.*\.jar$/.test(f))
    if (jar) return { home, jar: path.join(home, 'lib', jar) }
  }
  const base = path.join(sdk, 'gradle')
  if (fs.existsSync(base)) {
    for (const entry of fs.readdirSync(base).sort().reverse()) {
      const home = path.join(base, entry)
      const jar = fs.existsSync(path.join(home, 'lib'))
        ? fs.readdirSync(path.join(home, 'lib')).find((f) => /^gradle-launcher-.*\.jar$/.test(f))
        : null
      if (jar) return { home, jar: path.join(home, 'lib', jar) }
    }
  }
  throw new Error('未找到 Gradle 8.x，请安装到 Android SDK 的 gradle 目录或配置 GRADLE_HOME')
}

function tools() {
  const sdk = sdkRoot()
  return {
    sdk,
    adb: findTool(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb', process.env.ADB),
    emulator: findTool(sdk, 'emulator', process.platform === 'win32' ? 'emulator.exe' : 'emulator', process.env.EMULATOR),
    gradle: findGradle(sdk),
    java: process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java',
  }
}

function gradleExec(t, args) {
  run(t.java, ['-Dorg.gradle.appname=gradle', '-classpath', t.gradle.jar, 'org.gradle.launcher.GradleMain', ...args], {
    cwd: wrapper,
    env: Object.assign({}, process.env, { GRADLE_HOME: t.gradle.home }),
  })
}

function requireDevice(t) {
  const list = output(t.adb, ['devices']).split(/\r?\n/).slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols.length >= 2 && cols[1] === 'device')
    .map((cols) => cols[0])
  if (!list.length) {
    throw new Error('没有已连接的 Android 设备或模拟器，请先运行 `node scripts/android-dev.js emu` 或连接真机并开启 USB 调试')
  }
  return list
}

function validateUrl(url) {
  if (url === ASSET_URL || URL_RE.test(url)) return url
  throw new Error(`--url 仅允许本地开发地址或 ${ASSET_URL}，收到：${url}`)
}
function validateApiBase(value) {
  if (API_BASE_RE.test(value)) return value
  throw new Error('--api-base 仅允许本机 /api 地址，例如 http://10.0.2.2:3000/api')
}

function syncAssets() {
  if (!fs.existsSync(distDir)) throw new Error('未找到 apps/mobile/dist，请先执行 npm run build:mobile')
  fs.rmSync(assetsDir, { recursive: true, force: true })
  fs.mkdirSync(assetsDir, { recursive: true })
  fs.cpSync(distDir, assetsDir, { recursive: true })
  const index = path.join(assetsDir, 'index.html')
  if (!fs.existsSync(index)) throw new Error('同步后的 assets 缺少 index.html')
  const html = fs.readFileSync(index, 'utf8')
  if (html.includes('src="/assets/') || html.includes('href="/assets/')) {
    throw new Error('H5 产物包含绝对路径资源引用，请检查 vite.config.js 的 base: "./"')
  }
  console.log(`[android] 已同步 H5 产物 → ${path.relative(root, assetsDir)}`)
}

function buildH5() {
  run(process.execPath, [path.join(mobileRoot, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'apps/mobile/vite.config.js'])
}

function buildApk(t) {
  gradleExec(t, ['assembleDebug'])
  if (!fs.existsSync(apkPath)) throw new Error('assembleDebug 未生成 app-debug.apk')
  console.log(`[android] APK 就绪：${path.relative(root, apkPath)} (${fs.statSync(apkPath).size} bytes)`)
}

function checkPort(port, label) {
  const script = `const s=require('net').connect(${port},'127.0.0.1');s.on('connect',()=>{console.log('OPEN');s.destroy()});s.on('error',()=>console.log('CLOSED'))`
  const state = output(process.execPath, ['-e', script]).trim()
  if (state !== 'OPEN') console.warn(`[android] 前置依赖未就绪：${label}（127.0.0.1:${port}）未监听，请先启动`)
}

function startActivity(t, opts) {
  const args = ['shell', 'am', 'start', '-n', ACTIVITY]
  if (opts.url) args.push('--es', 'url', validateUrl(opts.url))
  if (opts['api-base']) args.push('--es', 'api_base', validateApiBase(opts['api-base']))
  run(t.adb, args)
  if (opts.url && opts.url !== ASSET_URL) {
    console.log('[android] 调试地址已下发；若使用 10.0.2.2:5175，请先启动 `npm run dev:mobile:real` 与后端 3000')
    console.log('[android] WebView 调试可在 Chrome 打开 chrome://inspect，或执行 adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>')
  }
  if ((opts.url && opts.url.includes('10.0.2.2:5175')) || opts['api-base']) {
    checkPort(Number(opts['api-port']) || 3000, '后端 dev 服务（npm run dev:server）')
    if (opts.url && opts.url.includes('10.0.2.2:5175')) checkPort(5175, 'H5 实时联调服务（npm run dev:mobile:real）')
  }
}

function help() {
  console.log(`Android 开发调试脚本
用法：node scripts/android-dev.js <command> [options]

命令：
  env        输出工具链与设备信息
  emu        启动 AVD（默认 issuests_api35，可用 --avd 指定）
  emu:stop   停止模拟器
  devices    列出已连接设备
  build      构建 H5 → 同步 assets → assembleDebug
  install    安装 APK（可带 --url / --api-base）
  start      启动 MainActivity（可带 --url / --api-base）
  run        build + install + start
  logcat     实时日志；--lines 200 输出最近 200 行后退出

选项：
  --url <地址>       http://10.0.2.2:5175/（默认离线 assets）
  --api-base <地址>  http://10.0.2.2:3000/api（离线包直连后端，需后端 CORS_ORIGINS 含 https://appassets.androidplatform.net；否则用 --url 走 Vite 代理）
  --avd <名称>       模拟器名称（默认 issuests_api35）

示例：
  node scripts/android-dev.js run --url http://10.0.2.2:5175/
  node scripts/android-dev.js start --api-base http://10.0.2.2:3000/api
`)
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || !opts.command) { help(); return }
  const t = tools()
  switch (opts.command) {
    case 'env':
      console.log(`ANDROID_HOME=${t.sdk}`)
      console.log(`JAVA=${t.java}`)
      console.log(`GRADLE=${t.gradle.home}`)
      console.log(`ADB=${t.adb}`)
      console.log(`EMULATOR=${t.emulator}`)
      console.log(`APK=${fs.existsSync(apkPath) ? '已生成' : '未生成'}`)
      console.log(`DEVICES=${requireDevice(t).join(',') || '无'}`)
      break
    case 'emu':
      run(t.emulator, ['-avd', opts.avd || 'issuests_api35', '-no-snapshot-load'])
      break
    case 'emu:stop':
      run(t.adb, ['emu', 'kill'])
      break
    case 'devices':
      console.log(output(t.adb, ['devices']).trim())
      break
    case 'build':
      buildH5()
      syncAssets()
      buildApk(t)
      break
    case 'install':
      requireDevice(t)
      if (!fs.existsSync(apkPath)) throw new Error('未找到 APK，请先执行 build')
      run(t.adb, ['install', '-r', apkPath])
      break
    case 'start':
      requireDevice(t)
      startActivity(t, opts)
      break
    case 'run':
      buildH5()
      syncAssets()
      buildApk(t)
      requireDevice(t)
      run(t.adb, ['install', '-r', apkPath])
      startActivity(t, opts)
      break
    case 'logcat':
      requireDevice(t)
      if (opts.lines) {
        run(t.adb, ['logcat', '-d', '-t', String(Number(opts.lines) || 200), '-v', 'time'])
      } else {
        run(t.adb, ['logcat', '-c'])
        run(t.adb, ['logcat', '-v', 'time'])
      }
      break
    default:
      throw new Error(`未知命令：${opts.command}（用 --help 查看用法）`)
  }
}

try {
  main()
} catch (err) {
  console.error(`[android] ${err.message}`)
  process.exitCode = 1
}
