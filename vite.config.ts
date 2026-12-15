import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36'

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
        const target = new URL(req.url ?? '', 'http://localhost').searchParams.get('url')
        if (!target || !/^https?:\/\//.test(target)) {
          res.statusCode = 400
          res.end('missing url')
          return
        }

        let headers: Record<string, string> = { 'User-Agent': USER_AGENT }
        const raw = req.headers['x-ext-headers']
        if (raw) {
          try {
            headers = { ...headers, ...JSON.parse(Array.isArray(raw) ? raw[0] : raw) }
          } catch {
            /* 自定义头格式不对就只带 UA */
          }
        }

        void (async () => {
          try {
            const upstream = await fetch(target, { headers, signal: AbortSignal.timeout(20000) })
            res.statusCode = upstream.status
            upstream.headers.forEach((value, key) => {
              if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(key.toLowerCase())) {
                res.setHeader(key, value)
              }
            })
            res.end(Buffer.from(await upstream.arrayBuffer()))
          } catch (err) {
            res.statusCode = 502
            const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : ''
            res.end(err instanceof Error ? `${err.message}${cause}` : String(err))
          }
        })()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), extProxy()],
  server: {
    host: '127.0.0.1',
    port: 5180,
  },
  build: {
    // 主包 ~800 KB，其中 ~570 KB 是 echarts（已按需注册 tree-shake 过）。
    // 这个体积对本项目不构成问题（本地优先，exe / apk 都是内嵌整份 dist），
    // 所以把警告阈值放宽到刚好盖住现状 —— 真塞进大依赖时仍会报。
    chunkSizeWarningLimit: 1000,
  },
})
