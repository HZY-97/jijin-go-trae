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

  it('缓存过期时先返回旧值，同时后台重抓并写回', async () => {
    seed('k-expired', { v: 1 }, 10_000)
    const fetcher = vi.fn().mockResolvedValue({ v: 2 })
    const r = await base.cached(new base.DiskCache('k-expired', 600), fetcher)
    // 调用方不等网络：立刻拿到旧值，也不算降级
    expect(r.data).toEqual({ v: 1 })
    expect(r.stale).toBe(false)
    expect(r.error).toBeNull()
    // 后台重抓完成后新值落盘
    await vi.waitFor(async () => {
      expect((await new base.DiskCache('k-expired', 600).read())?.data).toEqual({ v: 2 })
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('没有缓存时抓取并写回', async () => {
    const fetcher = vi.fn().mockResolvedValue({ v: 3 })
    const r = await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(r.data).toEqual({ v: 3 })
    expect(r.stale).toBe(false)
    expect(store.has('cache:k')).toBe(true)
  })

  it('后台重抓失败不影响已返回的旧值，下一次读取才标记 stale', async () => {
    seed('k-fail', { v: 1 }, 10_000)
    const fetcher = vi.fn().mockRejectedValue(new Error('网络炸了'))
    const first = await base.cached(new base.DiskCache('k-fail', 600), fetcher)
    expect(first.data).toEqual({ v: 1 })
    expect(first.stale).toBe(false)
    expect(first.error).toBeNull()

    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    const second = await base.cached(new base.DiskCache('k-fail', 600), fetcher)
    expect(second.data).toEqual({ v: 1 })
    expect(second.stale).toBe(true)
    expect(second.error).toBe('网络炸了')
  })

  it('强制刷新抓取失败时回退旧值并标记 stale', async () => {
    seed('k-force-fail', { v: 1 }, 0)
    const fetcher = vi.fn().mockRejectedValue(new Error('网络炸了'))
    const r = await base.cached(new base.DiskCache('k-force-fail', 600), fetcher, true)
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
   cached —— 同 key 在途去重
   ============================================================ */

describe('cached 在途去重', () => {
  /** 手工控制抓取何时结束，才能造出「在途」窗口 */
  function deferred<T>() {
    let resolve!: (v: T) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  it('同 key 并发只抓一次，两个调用拿到同一份结果', async () => {
    const gate = deferred<{ v: number }>()
    const fetcher = vi.fn(() => gate.promise)

    const p1 = base.cached(new base.DiskCache('k', 600), fetcher)
    const p2 = base.cached(new base.DiskCache('k', 600), fetcher)
    gate.resolve({ v: 1 })

    expect(await p1).toEqual({ data: { v: 1 }, stale: false, error: null })
    expect(await p2).toEqual({ data: { v: 1 }, stale: false, error: null })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('不同 key 互不干扰', async () => {
    const f1 = vi.fn().mockResolvedValue({ v: 1 })
    const f2 = vi.fn().mockResolvedValue({ v: 2 })
    const [a, b] = await Promise.all([
      base.cached(new base.DiskCache('k1', 600), f1),
      base.cached(new base.DiskCache('k2', 600), f2),
    ])
    expect(f1).toHaveBeenCalledTimes(1)
    expect(f2).toHaveBeenCalledTimes(1)
    expect(a.data).toEqual({ v: 1 })
    expect(b.data).toEqual({ v: 2 })
  })

  it('请求结束后不留残留，下一次调用重新走缓存', async () => {
    const fetcher = vi.fn().mockResolvedValue({ v: 1 })
    await base.cached(new base.DiskCache('k', 600), fetcher)
    // 上一轮已写回新鲜缓存，第二次不该再抓
    await base.cached(new base.DiskCache('k', 600), fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('force 不搭普通在途请求的车（那趟可能直接命中缓存交差）', async () => {
    const gate = deferred<{ v: number }>()
    const normal = vi.fn(() => gate.promise)
    const forced = vi.fn().mockResolvedValue({ v: 2 })

    const p1 = base.cached(new base.DiskCache('k', 600), normal)
    const p2 = base.cached(new base.DiskCache('k', 600), forced, true)
    gate.resolve({ v: 1 })

    expect((await p1).data).toEqual({ v: 1 })
    expect(await p2).toEqual({ data: { v: 2 }, stale: false, error: null })
    expect(forced).toHaveBeenCalledTimes(1)
  })

  it('后台重抓同一个 key 只跑一次', async () => {
    seed('k-reval', { v: 1 }, 10_000)
    const gate = deferred<{ v: number }>()
    const fetcher = vi.fn(() => gate.promise)

    // 连续两次过期读取：都立刻拿旧值，重抓只有一趟
    await base.cached(new base.DiskCache('k-reval', 600), fetcher)
    await base.cached(new base.DiskCache('k-reval', 600), fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)

    gate.resolve({ v: 2 })
    await vi.waitFor(async () => {
      expect((await new base.DiskCache('k-reval', 600).read())?.data).toEqual({ v: 2 })
    })
  })

  it('普通调用可以搭 force 在途请求的车（拿到的只会更新）', async () => {
    const gate = deferred<{ v: number }>()
    const forced = vi.fn(() => gate.promise)
    const normal = vi.fn().mockResolvedValue({ v: 9 })

    const p1 = base.cached(new base.DiskCache('k', 600), forced, true)
    const p2 = base.cached(new base.DiskCache('k', 600), normal)
    gate.resolve({ v: 2 })

    expect((await p1).data).toEqual({ v: 2 })
    expect((await p2).data).toEqual({ v: 2 })
    expect(normal).not.toHaveBeenCalled()
  })

  it('在途失败不会留下残留，后续调用能重新抓', async () => {
    const gate = deferred<{ v: number }>()
    const failing = vi.fn(() => gate.promise)
    const p1 = base.cached(new base.DiskCache('k', 600), failing)
    const p2 = base.cached(new base.DiskCache('k', 600), failing)
    gate.reject(new Error('网络炸了'))

    expect((await p1).error).toBe('网络炸了')
    expect((await p2).error).toBe('网络炸了')
    expect(failing).toHaveBeenCalledTimes(1)

    const retry = vi.fn().mockResolvedValue({ v: 3 })
    expect((await base.cached(new base.DiskCache('k', 600), retry)).data).toEqual({ v: 3 })
    expect(retry).toHaveBeenCalledTimes(1)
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
