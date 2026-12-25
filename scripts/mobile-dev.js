#!/usr/bin/env node
// 移动端 H5 实时联调服务：默认真实 API（/api 代理用户 dev 后端 3000），避免直接用 dev:mobile 误入 Mock 模式。
const path = require('path')
const { spawnSync } = require('child_process')

const root = path.resolve(__dirname, '..')
const env = Object.assign({}, process.env, {
  VITE_MOBILE_USE_MOCK: process.env.VITE_MOBILE_USE_MOCK || 'false',
  MOBILE_API_TARGET: process.env.MOBILE_API_TARGET || 'http://127.0.0.1:3000',
})
console.log(`[mobile-dev] VITE_MOBILE_USE_MOCK=${env.VITE_MOBILE_USE_MOCK} MOBILE_API_TARGET=${env.MOBILE_API_TARGET}`)
const res = spawnSync(
  process.execPath,
  [path.join(root, 'apps', 'mobile', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'apps/mobile/vite.config.js'],
  { stdio: 'inherit', cwd: root, env },
)
process.exit(res.status ?? 1)
