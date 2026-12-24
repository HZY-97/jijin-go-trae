/**
 * 外部数据访问基础设施：HTTP + 带 TTL 的持久化缓存（stale-while-error）。
 *
 * 缓存语义：
 * - 命中且未过期 → 直接返回；
 * - 命中但过期 → 尝试刷新；刷新失败 → 返回旧缓存并标记 stale，不抛错；
 * - 未命中且请求失败 → data 为 null，由调用方兜底。
 */

import { readJson, writeJson } from '../ledger'
import { getHttp } from '../platform'

const HTTP_RETRIES = 2

export class SourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SourceError'
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request(url: string, headers?: Record<string, string>): Promise<Uint8Array> {
  const http = await getHttp()
  let last: unknown
  for (let attempt = 0; attempt <= HTTP_RETRIES; attempt++) {
    try {
      return await http.getBytes(url, headers)
    } catch (err) {
      last = err
      if (attempt < HTTP_RETRIES) await sleep(600 * (attempt + 1))
    }
  }
  throw new SourceError(`请求失败 ${url}: ${last instanceof Error ? last.message : String(last)}`)
}

export async function getBytes(url: string, headers?: Record<string, string>): Promise<Uint8Array> {
  return request(url, headers)
}

export async function getText(url: string, headers?: Record<string, string>): Promise<string> {
  return new TextDecoder('utf-8').decode(await request(url, headers))
}

export async function getJson<T = unknown>(url: string, headers?: Record<string, string>): Promise<T> {
  const text = await getText(url, headers)
  try {
    return JSON.parse(text) as T
  } catch {
    throw new SourceError(`响应不是合法 JSON: ${url}`)
  }
}

/* ============================================================
   持久化缓存
   ============================================================ */

interface CachePayload {
  fetchedAt: number
  data: unknown
}

export class DiskCache {
  readonly key: string
  readonly ttl: number

  constructor(key: string, ttl: number) {
    this.key = key
    this.ttl = ttl
  }

  read(): Promise<CachePayload | null> {
    return readJson<CachePayload | null>(`cache:${this.key}`, null)
  }

  write(data: unknown): Promise<void> {
    return writeJson(`cache:${this.key}`, { fetchedAt: Date.now(), data } satisfies CachePayload)
  }
}

export interface Cached<T> {
  data: T | null
  stale: boolean
  error: string | null
}

/**
 * 同一个缓存 key 的在途请求：并发调用共用一次读缓存 + 抓取 + 落盘，结束后立刻清掉。
 * 组合刷新、详情页查净值、记一笔时查净值会同时要同一只基金的数据，不去重就是重复打上游。
 */
const inflight = new Map<string, Promise<Cached<unknown>>>()

const inflightKey = (key: string, force: boolean) => `${force ? 'force' : 'normal'}:${key}`

async function load<T>(
  cache: DiskCache,
  fetcher: () => Promise<T>,
  force: boolean,
): Promise<Cached<T>> {
  const hit = await cache.read()
  const fresh = hit !== null && Date.now() - hit.fetchedAt < cache.ttl
  if (fresh && !force) return { data: hit.data as T, stale: false, error: null }

  try {
    const data = await fetcher()
    await cache.write(data)
    return { data, stale: false, error: null }
  } catch (err) {
    if (hit !== null) {
      return { data: hit.data as T, stale: true, error: err instanceof Error ? err.message : String(err) }
    }
    return { data: null, stale: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function cached<T>(
  cache: DiskCache,
  fetcher: () => Promise<T>,
  force = false,
): Promise<Cached<T>> {
  const key = inflightKey(cache.key, force)
  // 普通调用可以搭「强制刷新」的车（拿到的只会更新）；
  // 强制刷新不能搭普通的车 —— 那趟可能直接命中缓存交差，等于没强制。
  const running =
    inflight.get(key) ?? (force ? undefined : inflight.get(inflightKey(cache.key, true)))
  if (running) return running as Promise<Cached<T>>

  const run = load(cache, fetcher, force)
  inflight.set(key, run)
  const clear = () => {
    if (inflight.get(key) === run) inflight.delete(key)
  }
  run.then(clear, clear)
  return run
}
