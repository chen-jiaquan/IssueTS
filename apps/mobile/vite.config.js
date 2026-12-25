import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// 本机联调目标：VS Code 任务通过 MOBILE_API_TARGET 注入；默认走用户 dev 后端 3000。
const apiTarget = process.env.MOBILE_API_TARGET || 'http://127.0.0.1:3000'

export default defineConfig({
  root: __dirname,
  // 相对资源路径：让 H5 产物可用 file:// 在 Android WebView 中加载（0.5b 验证壳）。
  base: './',
  // 独立缓存目录：禁止与 web/node_modules/.vite 或 web/mobile-demo 共用。
  cacheDir: path.join(__dirname, 'node_modules', '.vite'),
  plugins: [vue()],
  server: {
    port: 5175,
    // 端口被占用时直接失败，禁止静默漂移到 5176 导致浏览器仍连旧 Mock 服务。
    strictPort: true,
    // Android 模拟器经 10.0.2.2 访问宿主机 dev server；浏览器仍可访问 127.0.0.1。
    host: '0.0.0.0',
    allowedHosts: ['127.0.0.1', 'localhost', '10.0.2.2', '10.0.3.2'],
    // /api 同源代理：浏览器仍访问 5175，无跨域；真实后端地址由任务环境变量决定。
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
