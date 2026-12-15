import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 缓存层（stale-while-error）的行为约束。
 * 这是整个数据源层最容易出并发/竞态问题的地方，之前完全没有覆盖。
 */

const { store, getBytes } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  getBytes: vi.fn(),
}))

vi.mock('../ledger', () => ({
  readJson: async (key: string, fallback: unknown) => {
    const raw = store.get(key)
    if (raw == null) return fallback
    try {
      return JSON.parse(raw)
    } catch {
      return fallback
    }
  },
  writeJson: async (key: string, value: unknown) => {
    store.set(key, JSON.stringify(value))
  },
}))

vi.mock('../platform', () => ({
  getHttp: async () => ({ getBytes }),
}))

import * as base from '../datasources/base'

/** 造一条缓存记录 */
const seed = (key: string, data: unknown, ageMs = 0) => {
  store.set(`cache:${key}`, JSON.stringify({ fetchedAt: Date.now() - ageMs, data }))
}

beforeEach(() => {
  store.clear()
  getBytes.mockReset()
})

/* ============================================================
   DiskCache
   ============================================================ */

describe('DiskCache', () => {
  it('读写用 cache: 前缀落盘', async () => {
    const cache = new base.DiskCache('quote:161725', 600)
    await cache.write({ nav: 1.23 })
    expect(store.has('cache:quote:161725')).toBe(true)
    const hit = await cache.read()
    expect(hit?.data).toEqual({ nav: 1.23 })
    expect(typeof hit?.fetchedAt).toBe('number')
  })

  it('没有记录时 read 返回 null', async () => {
    expect(await new base.DiskCache('nope', 600).read()).toBeNull()
  })
})

/* ============================================================
   cached —— 缓存命中 / 过期 / 降级
   ============================================================ */

describe('cached', () => {
  it('缓存新鲜时直接返回，不发请求', async () => {
    seed('k', { v: 1 }, 100) // 100ms < TTL 600ms
    const fetcher = vi.fn()
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.data).toEqual({ v: 1 })
    expect(r.stale).toBe(false)
    expect(r.error).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('缓存过期时重新抓取并写回', async () => {
    seed('k', { v: 1 }, 10_000)
    const fetcher = vi.fn().mockResolvedValue({ v: 2 })
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(r.data).toEqual({ v: 2 })
    expect(r.stale).toBe(false)
    // 已写回新值
    expect((await new base.DiskCache('k', 600).read())?.data).toEqual({ v: 2 })
  })

  it('没有缓存时抓取并写回', async () => {
    const fetcher = vi.fn().mockResolvedValue({ v: 3 })
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.data).toEqual({ v: 3 })
    expect(r.stale).toBe(false)
    expect(store.has('cache:k')).toBe(true)
  })

  it('抓取失败但有旧缓存 → 返回旧值并标记 stale', async () => {
    seed('k', { v: 1 }, 10_000)
    const fetcher = vi.fn().mockRejectedValue(new Error('网络炸了'))
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.data).toEqual({ v: 1 })
    expect(r.stale).toBe(true)
    expect(r.error).toBe('网络炸了')
  })

  it('抓取失败且无缓存 → data 为 null 并带上错误', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('网络炸了'))
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.data).toBeNull()
    expect(r.stale).toBe(false)
    expect(r.error).toBe('网络炸了')
  })

  it('force=true 时即使缓存新鲜也重新抓取', async () => {
    seed('k', { v: 1 }, 1000)
    const fetcher = vi.fn().mockResolvedValue({ v: 2 })
    const r = await base.cached(new base.DiskCache('k', 600), fetcher, true)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(r.data).toEqual({ v: 2 })
  })

  it('非 Error 类型的抛错也能转成字符串', async () => {
    const fetcher = vi.fn().mockRejectedValue('字符串错误')
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.error).toBe('字符串错误')
  })
})

/* ============================================================
   HTTP 层
   ============================================================ */

describe('getBytes / getText / getJson', () => {
  it('getBytes 返回原始字节', async () => {
    getBytes.mockResolvedValue(new Uint8Array([1, 2, 3]))
    expect(await base.getBytes('https://x')).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('getText 按 UTF-8 解码', async () => {
    getBytes.mockResolvedValue(new TextEncoder().encode('中文 abc'))
    expect(await base.getText('https://x')).toBe('中文 abc')
  })

  it('getJson 解析 JSON', async () => {
    getBytes.mockResolvedValue(new TextEncoder().encode('{"a":1}'))
    expect(await base.getJson('https://x')).toEqual({ a: 1 })
  })

  it('getJson 遇到非法 JSON 抛 SourceError', async () => {
    getBytes.mockResolvedValue(new TextEncoder().encode('not json'))
    await expect(base.getJson('https://x')).rejects.toBeInstanceOf(base.SourceError)
  })

  it('请求失败会重试，累计 3 次后抛 SourceError', async () => {
    getBytes.mockRejectedValue(new Error('超时'))
    const start = Date.now()
    await expect(base.getBytes('https://x')).rejects.toBeInstanceOf(base.SourceError)
    expect(getBytes).toHaveBeenCalledTimes(3)
    expect(Date.now() - start).toBeGreaterThan(1500) // 600ms + 1200ms 退避
  }, 10_000)

  it('中途成功就不再重试', async () => {
    getBytes
      .mockRejectedValueOnce(new Error('第一次失败'))
      .mockResolvedValueOnce(new Uint8Array([9]))
    expect(await base.getBytes('https://x')).toEqual(new Uint8Array([9]))
    expect(getBytes).toHaveBeenCalledTimes(2)
  }, 10_000)

  it('错误信息里带上 URL', async () => {
    getBytes.mockRejectedValue(new Error('超时'))
    await expect(base.getBytes('https://example.com/api')).rejects.toThrow(/example\.com\/api/)
  }, 10_000)
})

describe('SourceError', () => {
  it('name 是 SourceError 且是 Error 的子类', () => {
    const e = new base.SourceError('x')
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('SourceError')
  })
})
