/**
 * 外部接口代理：GET /ext?url=<encoded>，自定义请求头经 x-ext-headers 传入。
 *
 * 浏览器直接访问天天基金 / 新浪会被 CORS 拦截，所以由服务端代为请求。
 * 开发期由 Vite 中间件挂载（vite.config.ts），生产部署由 server.mjs 挂载。
 * 桌面端（Tauri）和安卓端（Capacitor）走原生 HTTP，不经过这里。
 */

export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36'

export async function handleExtProxy(req, res) {
  const target = new URL(req.url ?? '', 'http://localhost').searchParams.get('url')
  if (!target || !/^https?:\/\//.test(target)) {
    res.statusCode = 400
    res.end('missing url')
    return
  }

  let headers = { 'User-Agent': USER_AGENT }
  const raw = req.headers['x-ext-headers']
  if (raw) {
    try {
      headers = { ...headers, ...JSON.parse(Array.isArray(raw) ? raw[0] : raw) }
    } catch {
      /* 自定义头格式不对就只带 UA */
    }
  }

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
}
