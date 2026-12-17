import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: __dirname,
  // 独立缓存目录：避免覆盖正式 Web 应用的 web/node_modules/.vite 依赖预构建产物。
  cacheDir: path.join(__dirname, 'node_modules', '.vite'),
  plugins: [vue()],
  server: {
    port: 5174,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
