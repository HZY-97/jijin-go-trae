import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 原生平台分支（Tauri / Capacitor）。
 *
 * 单独一个文件：vi.mock 是文件级的，���原生插件的替身隔离在这里，
 * 不影响 platform.test.ts 里 web / node 分支的用例。
 */

const { fsMock, pathMock, prefMock, capHttpMock, tauriHttpMock } = vi.hoisted(() => ({
  fsMock: {
    exists: vi.fn(async () => false),
    readTextFile: vi.fn(async () => ''),
    writeTextFile: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    copyFile: vi.fn(async () => undefined),
  },
  pathMock: {
    appDataDir: vi.fn(async () => '/home/u/.app/com.huizeyu.jijinhelper'),
    join: vi.fn((...parts: string[]) => parts.join('/')),
  },
  prefMock: {
    get: vi.fn(async (): Promise<{ value: string | null }> => ({ value: null })),
    set: vi.fn(async () => undefined),
  },
  capHttpMock: { get: vi.fn(async () => ({ status: 200, data: new ArrayBuffer(0) })) },
  tauriHttpMock: {
    fetch: vi.fn(async () => ({ status: 200, arrayBuffer: async () => new ArrayBuffer(4) })),
  },
}))

vi.mock('@tauri-apps/plugin-fs', () => fsMock)
vi.mock('@tauri-apps/api/path', () => pathMock)
vi.mock('@tauri-apps/plugin-http', () => tauriHttpMock)
vi.mock('@capacitor/preferences', () => ({ Preferences: prefMock }))
vi.mock('@capacitor/core', () => ({ CapacitorHttp: capHttpMock }))

const g = globalThis as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  fsMock.exists.mockResolvedValue(false)
  prefMock.get.mockResolvedValue({ value: null })
})

afterEach(() => {
  delete g.__TAURI_INTERNALS__
  delete g.Capacitor
  vi.resetModules()
})

/* ============================================================
   Tauri
   ============================================================ */

describe('Tauri 存储', () => {
  beforeEach(() => {
    g.__TAURI_INTERNALS__ = {}
  })

  it('describe 返回应用数据目录', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.describe()).toBe('/home/u/.app/com.huizeyu.jijinhelper')
  })

  it('写入前建目录并写文件', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('ledger:funds', '[]')
    expect(fsMock.mkdir).toHaveBeenCalledWith('/home/u/.app/com.huizeyu.jijinhelper', {
      recursive: true,
    })
    expect(fsMock.writeTextFile).toHaveBeenCalledWith(
      '/home/u/.app/com.huizeyu.jijinhelper/ledger_funds.json',
      '[]',
    )
  })

  it('文件已存在时先留一份 .bak', async () => {
    fsMock.exists.mockResolvedValue(true)
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('ledger:funds', '[]')
    expect(fsMock.copyFile).toHaveBeenCalledWith(
      '/home/u/.app/com.huizeyu.jijinhelper/ledger_funds.json',
      '/home/u/.app/com.huizeyu.jijinhelper/ledger_funds.json.bak',
    )
  })

  it('备份失败不影响写入', async () => {
    fsMock.exists.mockResolvedValue(true)
    fsMock.copyFile.mockRejectedValue(new Error('磁盘满了'))
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('ledger:funds', '[]')
    expect(fsMock.writeTextFile).toHaveBeenCalled()
  })

  it('文件不存在时返回 null', async () => {
    fsMock.exists.mockResolvedValue(false)
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.get('ledger:funds')).toBeNull()
  })

  it('读取已有文件', async () => {
    fsMock.exists.mockResolvedValue(true)
    fsMock.readTextFile.mockResolvedValue('[{"a":1}]')
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.get('ledger:funds')).toBe('[{"a":1}]')
  })

  it('读取出错时返回 null 而不是抛错', async () => {
    fsMock.exists.mockResolvedValue(true)
    fsMock.readTextFile.mockRejectedValue(new Error('读不了'))
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.get('ledger:funds')).toBeNull()
  })

  it('键里的非法字符换成下划线', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('cache:quote:161725', 'x')
    expect(fsMock.writeTextFile).toHaveBeenCalledWith(
      '/home/u/.app/com.huizeyu.jijinhelper/cache_quote_161725.json',
      'x',
    )
  })
})

describe('Tauri HTTP', () => {
  beforeEach(() => {
    g.__TAURI_INTERNALS__ = {}
  })

  it('走 plugin-http 的原生请求', async () => {
    const { getHttp } = await import('../platform')
    const http = await getHttp()
    const bytes = await http.getBytes('https://example.com/x', { A: 'b' })
    expect(tauriHttpMock.fetch).toHaveBeenCalledWith('https://example.com/x', {
      headers: expect.objectContaining({ 'User-Agent': expect.any(String), A: 'b' }),
    })
    expect(bytes).toBeInstanceOf(Uint8Array)
  })

  it('HTTP 4xx/5xx 抛错', async () => {
    tauriHttpMock.fetch.mockResolvedValue({
      status: 500,
      arrayBuffer: async () => new ArrayBuffer(0),
    })
    const { getHttp } = await import('../platform')
    const http = await getHttp()
    await expect(http.getBytes('https://example.com/x')).rejects.toThrow(/HTTP 500/)
  })
})

/* ============================================================
   Capacitor
   ============================================================ */

describe('Capacitor 存储', () => {
  beforeEach(() => {
    g.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }
  })

  it('describe 说明是应用私有存储', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.describe()).toContain('应用私有存储')
  })

  it('读写都带 jijin: 前缀', async () => {
    const { getKv } = await import('../platform')
    const kv = await getKv()
    await kv.set('ledger:funds', '[]')
    expect(prefMock.set).toHaveBeenCalledWith({ key: 'jijin:ledger:funds', value: '[]' })

    prefMock.get.mockResolvedValue({ value: '[{"a":1}]' })
    expect(await kv.get('ledger:funds')).toBe('[{"a":1}]')
  })

  it('没有值时返回 null', async () => {
    prefMock.get.mockResolvedValue({ value: null })
    const { getKv } = await import('../platform')
    const kv = await getKv()
    expect(await kv.get('ledger:funds')).toBeNull()
  })
})

describe('Capacitor HTTP', () => {
  beforeEach(() => {
    g.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }
  })

  it('走 CapacitorHttp 原生请求', async () => {
    const { getHttp } = await import('../platform')
    const http = await getHttp()
    const bytes = await http.getBytes('https://example.com/x', { A: 'b' })
    expect(capHttpMock.get).toHaveBeenCalledWith({
      url: 'https://example.com/x',
      headers: expect.objectContaining({ A: 'b' }),
      responseType: 'arraybuffer',
    })
    expect(bytes).toBeInstanceOf(Uint8Array)
  })

  it('HTTP 错误状态抛错', async () => {
    capHttpMock.get.mockResolvedValue({ status: 403, data: new ArrayBuffer(0) })
    const { getHttp } = await import('../platform')
    const http = await getHttp()
    await expect(http.getBytes('https://example.com/x')).rejects.toThrow(/HTTP 403/)
  })
})
