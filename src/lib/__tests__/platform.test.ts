import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectPlatform } from '../platform'

const g = globalThis as Record<string, unknown>

/** 够用的 IndexedDB 替身：open / transaction / get / put */
function fakeIdb(data = new Map<string, string>(), opts: { failOpen?: boolean } = {}) {
  const store = {
    get(key: string) {
      const request: Record<string, unknown> = { result: undefined, error: null }
      queueMicrotask(() => {
        request.result = data.get(key)
        ;(request.onsuccess as (() => void) | undefined)?.()
      })
      return request
    },
    put(value: string, key: string) {
      data.set(key, value)
      return { onsuccess: null, onerror: null }
    },
  }
  const db = {
    objectStoreNames: { contains: (name: string) => name === 'kv' },
    createObjectStore: () => store,
    transaction: () => {
      const tx: Record<string, unknown> = { objectStore: () => store, error: null }
      queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.())
      return tx
    },
  }
  const factory = {
    open: () => {
      const request: Record<string, unknown> = { result: db, error: null }
      queueMicrotask(() => {
        if (opts.failOpen) {
          request.error = new Error('打不开')
          ;(request.onerror as (() => void) | undefined)?.()
          return
        }
        ;(request.onupgradeneeded as (() => void) | undefined)?.()
        ;(request.onsuccess as (() => void) | undefined)?.()
      })
      return request
    },
  }
  return { factory, data }
}

function fakeLocalStorage(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries))
  return {
    store,
    get length() {
      return store.size
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
  }
}

afterEach(() => {
  delete g.__TAURI_INTERNALS__
  delete g.Capacitor
  delete g.window
  vi.resetModules()
})

describe('detectPlatform', () => {
  it('没有 window 时是 node', () => {
    expect(detectPlatform()).toBe('node')
  })

  it('有 window 时是 web', () => {
    g.window = {}
    expect(detectPlatform()).toBe('web')
  })

  it('Tauri 优先于浏览器环境', () => {
    g.window = {}
    g.__TAURI_INTERNALS__ = {}
    expect(detectPlatform()).toBe('tauri')
  })

  it('Capacitor 原生环境是 android', () => {
    g.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }
    expect(detectPlatform()).toBe('android')
  })

  it('Capacitor 的 ios 平台', () => {
    g.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' }
    expect(detectPlatform()).toBe('ios')
  })

  it('Capacitor 存在但不是原生平台时按普通网页处理', () => {
    g.window = {}
    g.Capacitor = { isNativePlatform: () => false, getPlatform: () => 'android' }
    expect(detectPlatform()).toBe('web')
  })

  it('Capacitor 缺少 getPlatform 时按 android 处理', () => {
    g.Capacitor = { isNativePlatform: () => true }
    expect(detectPlatform()).toBe('android')
  })
})

describe('KV 存储按环境选实现', () => {
  it('node 环境用内存 Map', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.describe()).toContain('内存')
  })

  it('node 环境内存 KV 可读写', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.get('ledger:funds')).toBeNull()
    await kv.set('ledger:funds', '[]')
    expect(await kv.get('ledger:funds')).toBe('[]')
  })

  it('浏览器环境优先用 IndexedDB，不再写 localStorage', async () => {
    const idb = fakeIdb()
    const ls = fakeLocalStorage()
    g.window = { indexedDB: idb.factory, localStorage: ls }
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.describe()).toContain('IndexedDB')

    await kv.set('ledger:funds', '[]')
    expect(await kv.get('ledger:funds')).toBe('[]')
    expect(idb.data.get('ledger:funds')).toBe('[]')
    expect(ls.store.size).toBe(0)
  })

  it('旧 localStorage 数据迁移到 IndexedDB 后删掉', async () => {
    const idb = fakeIdb()
    const ls = fakeLocalStorage({
      'jijin:ledger:funds': '[{"a":1}]',
      'jijin:ledger:trades': '[]',
      'other-app': 'x', // 不带前缀的键不动
    })
    g.window = { indexedDB: idb.factory, localStorage: ls }
    const { getKv } = await import('../platform')
    const kv = await getKv()

    expect(await kv.get('ledger:funds')).toBe('[{"a":1}]')
    expect(idb.data.get('ledger:trades')).toBe('[]')
    expect(ls.store.has('jijin:ledger:funds')).toBe(false)
    expect(ls.store.get('other-app')).toBe('x')
  })

  it('IndexedDB 里已有的键不被旧数据覆盖', async () => {
    const idb = fakeIdb(new Map([['ledger:funds', '[{"new":1}]']]))
    const ls = fakeLocalStorage({ 'jijin:ledger:funds': '[{"old":1}]' })
    g.window = { indexedDB: idb.factory, localStorage: ls }
    const { getKv } = await import('../platform')
    const kv = await getKv()

    expect(await kv.get('ledger:funds')).toBe('[{"new":1}]')
    expect(ls.store.has('jijin:ledger:funds')).toBe(false)
  })

  it('IndexedDB 打不开时退回 localStorage', async () => {
    const idb = fakeIdb(new Map(), { failOpen: true })
    const ls = fakeLocalStorage()
    g.window = { indexedDB: idb.factory, localStorage: ls }
    const { getKv } = await import('../platform')
    const kv = await getKv()

    expect(await kv.describe()).toContain('localStorage')
    await kv.set('k', 'v')
    expect(ls.store.get('jijin:k')).toBe('v')
  })

  it('浏览器没有 IndexedDB 时退回 localStorage', async () => {
    g.window = {
      localStorage: {
        store: new Map<string, string>(),
        getItem(k: string) {
          return this.store.get(k) ?? null
        },
        setItem(k: string, v: string) {
          this.store.set(k, v)
        },
      },
    }
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.describe()).toContain('localStorage')

    await kv.set('k', 'v')
    expect(await kv.get('k')).toBe('v')
  })

  it('退回 localStorage 时键统一加 jijin: 前缀', async () => {
    g.window = {
      localStorage: {
        store: new Map<string, string>(),
        getItem(k: string) {
          return this.store.get(k) ?? null
        },
        setItem(k: string, v: string) {
          this.store.set(k, v)
        },
      },
    }
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('ledger:funds', '[]')
    const raw = (g.window as { localStorage: { store: Map<string, string> } }).localStorage.store
    expect([...raw.keys()]).toEqual(['jijin:ledger:funds'])
  })
})

describe('HTTP 传输按环境选实现', () => {
  it('node 环境用 fetch', async () => {
    const { getHttp } = await import('../platform')
    const http = await getHttp()
    expect(typeof http.getBytes).toBe('function')
  })

  it('node 环境真的发请求并带上 User-Agent', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      seen.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      return Promise.resolve({
        status: 200,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })
    }) as unknown as typeof fetch
    try {
      const { getHttp } = await import('../platform')
      const http = await getHttp()
      const bytes = await http.getBytes('https://example.com/x', { A: 'b' })
      expect(bytes).toEqual(new Uint8Array([1, 2, 3]))
      expect(seen[0].url).toBe('https://example.com/x')
      expect(seen[0].headers['User-Agent']).toBeTruthy()
      expect(seen[0].headers.A).toBe('b')
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('node 环境 HTTP 错误状态抛错', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (() =>
      Promise.resolve({ status: 404, arrayBuffer: async () => new ArrayBuffer(0) })) as unknown as typeof fetch
    try {
      const { getHttp } = await import('../platform')
      const http = await getHttp()
      await expect(http.getBytes('https://example.com/x')).rejects.toThrow(/HTTP 404/)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('浏览器环境请求走 /ext 代理', async () => {
    g.window = {}
    const seen: string[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = ((input: unknown) => {
      seen.push(typeof input === 'string' ? input : (input as Request).url)
      return Promise.resolve(new Response(new Uint8Array([1])))
    }) as typeof fetch
    try {
      const { getHttp } = await import('../platform')
      const http = await getHttp()
      await http.getBytes('https://example.com/x', { A: 'b' })
      expect(seen[0]).toContain('/ext?url=')
      expect(seen[0]).toContain(encodeURIComponent('https://example.com/x'))
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
