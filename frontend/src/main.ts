import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { migrateToV2 } from './data/identity'
import './styles/global.css'

// 启动即执行 v1 -> v2 样品身份映射迁移：幂等，重复打开不会重复分配身份。
migrateToV2()

const app = createApp(App)
app.use(router)
app.mount('#app')
