import { createPlugin } from '@tauri-store/pinia'
import { createPinia } from 'pinia'
import { createApp } from 'vue'

import App from './App.vue'
import { i18n } from './locales/i18n'
import { syncGatewayToken } from './market/gatewayToken'
import router from './router'

import 'virtual:uno.css'

import './assets/css/global.scss'

const pinia = createPinia()
pinia.use(createPlugin({
  saveInterval: 1000,
  saveOnChange: true,
  saveStrategy: 'debounce',
}))

async function bootstrap() {
  const app = createApp(App).use(router).use(pinia).use(i18n)

  // 先由原生构建选定连接配置和凭据来源，再允许组件发起自选同步。
  await syncGatewayToken(pinia)

  app.mount('#app')
}

void bootstrap()
