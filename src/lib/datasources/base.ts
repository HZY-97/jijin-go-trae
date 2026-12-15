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
  private readonly key: string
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

export async function cached<T>(
  cache: DiskCache,
  fetcher: () => Promise<T>,
  force = false,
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
