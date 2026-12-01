/**
 * 网页形态的生产服务器：托管打包后的前端，并把 /ext 外部接口代理挂上。
 *
 * 浏览器形态无法直接跨域访问天天基金 / 新浪财经，行情与费率必须经服务端转发，
 * 所以网页形态不能只靠静态托管，需要这个零依赖的 Node 进程。
 * 桌面端（Tauri）与安卓端（Capacitor）走原生 HTTP，不经过这里。
 *
 * 用法：先 `npm run build`，再 `PORT=8000 node server.mjs`。
 * 静态根目录默认是脚本同级的 dist/，可用 PUBLIC_DIR 覆盖。
 */

import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleExtProxy } from './ext-proxy.mjs'

const PUBLIC_DIR = resolve(
  process.env.PUBLIC_DIR ?? fileURLToPath(new URL('./dist/', import.meta.url)),
)
const PORT = Number(process.env.PORT || 8000)
const HOST = '0.0.0.0'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
}

/** 把请求路径映射到 public/ 内的文件，挡住 ../ 之类的路径穿越。 */
function resolveInPublic(pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const target = resolve(join(PUBLIC_DIR, decoded))
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + sep)) return null
  return target
}

function statFile(path) {
  try {
    return statSync(path)
  } catch {
    return undefined
  }
}

function serveFile(req, res, path, immutable) {
  const stat = statFile(path)
  if (!stat || !stat.isFile()) return false

  res.statusCode = 200
  res.setHeader('Content-Type', MIME[extname(path).toLowerCase()] ?? 'application/octet-stream')
  res.setHeader('Content-Length', String(stat.size))
  res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')

  if (req.method === 'HEAD') {
    res.end()
    return true
  }
  createReadStream(path).pipe(res)
  return true
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')

  if (url.pathname === '/ext') {
    void handleExtProxy(req, res)
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.end('method not allowed')
    return
  }

  const target = resolveInPublic(url.pathname)
  if (target) {
    const stat = statFile(target)
    if (stat && stat.isDirectory()) {
      if (serveFile(req, res, join(target, 'index.html'), false)) return
    } else if (serveFile(req, res, target, url.pathname.startsWith('/assets/'))) {
      return
    }
  }

  // 客户端路由（/holdings、/fund/xxx 等）没有对应文件，回退到 index.html
  if (!extname(url.pathname) && serveFile(req, res, join(PUBLIC_DIR, 'index.html'), false)) return

  res.statusCode = 404
  res.end('not found')
})

server.listen(PORT, HOST, () => {
  console.log(`基金做T助手 web server listening on http://${HOST}:${PORT}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
