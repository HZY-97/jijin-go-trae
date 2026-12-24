/**
 * 平台适配层：HTTP 传输与 KV 存储。
 *
 *  - web（浏览器 / Vite 开发）：外部接口经 Vite 的 /ext 代理绕过 CORS；存储用 IndexedDB（旧 localStorage 数据自动迁移）
 *  - tauri（桌面）：plugin-http 原生发请求（无 CORS）；存储用应用数据目录下的 JSON 文件
 *  - android / ios（Capacitor）：CapacitorHttp 原生请求；存储用 Preferences
 *  - node（脚本测试）：fetch + 内存 Map
 *
 * 上层代码只依赖 HttpTransport / KvStore 两个接口，不感知具体平台。
 */

import type { Platform } from '../types'

export interface HttpTransport {
  getBytes(url: string, headers?: Record<string, string>): Promise<Uint8Array>
}

export interface KvStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  /** 存储位置说明，设置页展示用 */
  describe(): Promise<string>
}

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const KV_PREFIX = 'jijin:'

export function detectPlatform(): Platform {
  const g = globalThis as Record<string, unknown>
  if (typeof g.__TAURI_INTERNALS__ !== 'undefined') return 'tauri'
  const cap = g.Capacitor as { isNativePlatform?: () => boolean; getPlatform?: () => string } | undefined
  if (cap?.isNativePlatform?.()) {
    return cap.getPlatform?.() === 'ios' ? 'ios' : 'android'
  }
  if (typeof window === 'undefined') return 'node'
  return 'web'
}

function withUA(headers?: Record<string, string>): Record<string, string> {
  return { 'User-Agent': USER_AGENT, ...(headers ?? {}) }
}

function checkStatus(status: number, url: string): void {
  if (status >= 400) throw new Error(`HTTP ${status} ${url}`)
}

/* ============================================================
   HTTP 传输
   ============================================================ */

const nodeHttp: HttpTransport = {
  async getBytes(url, headers) {
    const res = await fetch(url, { headers: withUA(headers), signal: AbortSignal.timeout(20000) })
    checkStatus(res.status, url)
    return new Uint8Array(await res.arrayBuffer())
  },
}

/** 浏览器里不能直接访问第三方接口（CORS），交给 Vite 开发服务器转发。 */
const webHttp: HttpTransport = {
  async getBytes(url, headers) {
    const res = await fetch(`/ext?url=${encodeURIComponent(url)}`, {
      headers: { 'x-ext-headers': JSON.stringify(headers ?? {}) },
      signal: AbortSignal.timeout(25000),
    })
    checkStatus(res.status, url)
    return new Uint8Array(await res.arrayBuffer())
  },
}

async function tauriHttp(): Promise<HttpTransport> {
  const { fetch } = await import('@tauri-apps/plugin-http')
  return {
    async getBytes(url, headers) {
      const res = await fetch(url, { headers: withUA(headers) })
      checkStatus(res.status, url)
      return new Uint8Array(await res.arrayBuffer())
    },
  }
}

async function capacitorHttp(): Promise<HttpTransport> {
  const { CapacitorHttp } = await import('@capacitor/core')
  return {
    async getBytes(url, headers) {
      const res = await CapacitorHttp.get({
        url,
        headers: withUA(headers),
        responseType: 'arraybuffer',
      })
      checkStatus(res.status, url)
      return new Uint8Array(res.data as ArrayBuffer)
    },
  }
}

let httpPromise: Promise<HttpTransport> | null = null

export function getHttp(): Promise<HttpTransport> {
  httpPromise ??= (async () => {
    switch (detectPlatform()) {
      case 'tauri':
        return tauriHttp()
      case 'android':
      case 'ios':
        return capacitorHttp()
      case 'web':
        return webHttp
      default:
        return nodeHttp
    }
  })()
  return httpPromise
}

/* ============================================================
   KV 存储
   ============================================================ */

const memoryKv: KvStore = (() => {
  const map = new Map<string, string>()
  return {
    get: async (key) => map.get(KV_PREFIX + key) ?? null,
    set: async (key, value) => {
      map.set(KV_PREFIX + key, value)
    },
    describe: async () => '内存（脚本测试）',
  }
})()

const localStorageKv: KvStore = {
  async get(key) {
    return window.localStorage.getItem(KV_PREFIX + key)
  },
  async set(key, value) {
    window.localStorage.setItem(KV_PREFIX + key, value)
  },
  async describe() {
    return '浏览器 localStorage（清浏览器数据会丢失，请定期导出备份）'
  },
}

/* ---------- 浏览器：IndexedDB ----------
   localStorage 只有约 5 MB 配额，而且是同步写 —— 账本一大就写不进去、
   还会卡住主线程。IndexedDB 容量随磁盘可用空间，写入异步不阻塞。 */

const IDB_NAME = 'jijin-helper'
const IDB_STORE = 'kv'

function openIdb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(IDB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IDB_STORE)) {
        request.result.createObjectStore(IDB_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB 被其他标签页占用'))
  })
}

function idbGet(db: IDBDatabase, key: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key)
    request.onsuccess = () => resolve((request.result as string | undefined) ?? null)
    request.onerror = () => reject(request.error)
  })
}

function idbSet(db: IDBDatabase, key: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 写入被中止'))
  })
}

/**
 * 旧版本把账本存在 localStorage（键带 jijin: 前缀）。
 * 先全部写进 IndexedDB、成功后才删 localStorage —— 中途中断时旧数据完好，
 * 下次会重跑；IndexedDB 里已有的键以 IndexedDB 为准。
 */
async function migrateFromLocalStorage(db: IDBDatabase): Promise<void> {
  const ls = window.localStorage
  if (!ls || typeof ls.length !== 'number' || typeof ls.key !== 'function') return

  const pending: [string, string][] = []
  for (let i = 0; i < ls.length; i++) {
    const full = ls.key(i)
    if (!full?.startsWith(KV_PREFIX)) continue
    const raw = ls.getItem(full)
    if (raw != null) pending.push([full.slice(KV_PREFIX.length), raw])
  }
  if (!pending.length) return

  for (const [key, raw] of pending) {
    if ((await idbGet(db, key)) === null) await idbSet(db, key, raw)
  }
  for (const [key] of pending) ls.removeItem(KV_PREFIX + key)
}

async function webKv(): Promise<KvStore> {
  const factory = window.indexedDB
  if (!factory) return localStorageKv
  try {
    const db = await openIdb(factory)
    await migrateFromLocalStorage(db)
    return {
      get: (key) => idbGet(db, key),
      set: (key, value) => idbSet(db, key, value),
      describe: async () =>
        '浏览器 IndexedDB（容量随磁盘可用空间，清浏览器数据会丢失，请定期导出备份）',
    }
  } catch {
    // 隐私模式等场景下 IndexedDB 不可用，退回 localStorage（旧数据原样还在）
    return localStorageKv
  }
}

/** 桌面端：应用数据目录下每个 key 一个 JSON 文件，写入前保留 .bak。 */
async function tauriKv(): Promise<KvStore> {
  const fs = await import('@tauri-apps/plugin-fs')
  const { appDataDir, join } = await import('@tauri-apps/api/path')
  const dir = await appDataDir()
  const fileFor = (key: string) =>
    join(dir, key.replace(/[^A-Za-z0-9._-]/g, '_') + '.json')

  return {
    async get(key) {
      const file = await fileFor(key)
      if (!(await fs.exists(file))) return null
      try {
        return await fs.readTextFile(file)
      } catch {
        return null
      }
    },
    async set(key, value) {
      const file = await fileFor(key)
      await fs.mkdir(dir, { recursive: true })
      if (await fs.exists(file)) {
        try {
          await fs.copyFile(file, `${file}.bak`)
        } catch {
          /* 备份失败不影响写入 */
        }
      }
      await fs.writeTextFile(file, value)
    },
    async describe() {
      return dir
    },
  }
}

async function capacitorKv(): Promise<KvStore> {
  const { Preferences } = await import('@capacitor/preferences')
  return {
    get: async (key) => (await Preferences.get({ key: KV_PREFIX + key })).value,
    set: async (key, value) => {
      await Preferences.set({ key: KV_PREFIX + key, value })
    },
    async describe() {
      return '应用私有存储（卸载 app 会清除，请定期导出备份）'
    },
  }
}

let kvPromise: Promise<KvStore> | null = null

export function getKv(): Promise<KvStore> {
  kvPromise ??= (async () => {
    switch (detectPlatform()) {
      case 'tauri':
        return tauriKv()
      case 'android':
      case 'ios':
        return capacitorKv()
      case 'web':
        return webKv()
      default:
        return memoryKv
    }
  })()
  return kvPromise
}
