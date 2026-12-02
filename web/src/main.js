import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import App from './App.vue'
import router from './router'
import './styles/theme.css'

// 在挂载前应用已保存的主题；放在 JS 中而非内联脚本，以便启用严格 CSP。
document.documentElement.dataset.theme = localStorage.getItem('theme') || 'ocean'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(ElementPlus, { locale: zhCn })
app.mount('#app')
