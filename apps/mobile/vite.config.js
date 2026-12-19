import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: __dirname,
  // 相对资源路径：让 H5 产物可用 file:// 在 Android WebView 中加载（0.5b 验证壳）。
  base: './',
  // 独立缓存目录：禁止与 web/node_modules/.vite 或 web/mobile-demo 共用。
  cacheDir: path.join(__dirname, 'node_modules', '.vite'),
  plugins: [vue()],
  server: {
    port: 5175,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
