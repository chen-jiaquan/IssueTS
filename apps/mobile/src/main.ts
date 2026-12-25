import { createApp } from 'vue'
import App from './App.vue'
import { configureDevApiBase } from './core/api'
import './ui/styles.css'

// Android 调试壳可通过 ?api_base=http://10.0.2.2:3000/api 注入本机后端地址（离线 assets 模式联调）。
configureDevApiBase(new URLSearchParams(window.location.search).get('api_base'))

// 应用本地主题（与网页端 theme 契约一致）；放在模块脚本而非 index.html 内联脚本，
// 避免触发生产 CSP 的 script-src 'self' 拦截。
try {
  const saved = localStorage.getItem('theme')
  document.documentElement.dataset.theme = saved && ['ocean', 'paper', 'warm'].includes(saved) ? saved : 'ocean'
} catch {
  document.documentElement.dataset.theme = 'ocean'
}

createApp(App).mount('#app')
