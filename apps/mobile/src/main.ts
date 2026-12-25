import { createApp } from 'vue'
import App from './App.vue'
import { configureDevApiBase } from './core/api'
import './ui/styles.css'

// Android 调试壳可通过 ?api_base=http://10.0.2.2:3000/api 注入本机后端地址（离线 assets 模式联调）。
configureDevApiBase(new URLSearchParams(window.location.search).get('api_base'))

createApp(App).mount('#app')
