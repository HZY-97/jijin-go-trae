import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { handleExtProxy } from './ext-proxy.mjs'

/**
 * 开发期外部接口代理：GET /ext?url=<encoded>&headers via x-ext-headers
 * 浏览器直接访问天天基金 / 新浪会被 CORS 拦截，这里由 Vite 服务器代为请求。
 * 桌面端（Tauri）和安卓端（Capacitor）走原生 HTTP，不经过这里。
 */
function extProxy(): Plugin {
  return {
    name: 'jijin-ext-proxy',
    configureServer(server) {
      server.middlewares.use('/ext', (req, res) => {
        void handleExtProxy(req, res)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), extProxy()],
  server: {
    host: '127.0.0.1',
    port: 5180,
  },
})
