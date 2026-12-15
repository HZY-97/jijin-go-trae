// @vitest-environment jsdom
/**
 * 空账本渲染测试。
 *
 * 应用不再预置任何演示数据，新用户打开看到的就是空账本 ——
 * 这里守住「空状态要有引导、不能报错、不能白屏」。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { routeFetch } from './fixtures'

const { getBytes } = vi.hoisted(() => ({ getBytes: vi.fn() }))

vi.mock('../lib/platform', () => ({
  detectPlatform: () => 'node',
  getKv: async () => ({
    get: async () => null,
    set: async () => {},
    describe: async () => '测试内存',
  }),
  getHttp: async () => ({ getBytes }),
}))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function installDomStubs() {
  if (!window.matchMedia) {
    const fake = () => ({
      matches: false,
      media: '',
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })
    window.matchMedia = fake as unknown as typeof window.matchMedia
  }
  if (!window.ResizeObserver) {
    class FakeResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = FakeResizeObserver as never
    globalThis.ResizeObserver = FakeResizeObserver as never
  }
  const fakeCtx = new Proxy({} as Record<string, unknown>, {
    get: (target, prop: string) => {
      if (prop === 'canvas') return document.createElement('canvas')
      if (prop === 'measureText') return () => ({ width: 10 })
      if (prop === 'getImageData' || prop === 'createImageData')
        return () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 })
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient')
        return () => ({ addColorStop() {} })
      if (prop === 'getLineDash') return () => []
      if (prop === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      if (prop in target) return target[prop]
      return () => {}
    },
  })
  window.HTMLCanvasElement.prototype.getContext = (() => fakeCtx) as never
}

let app: {
  unmount: () => void
  use: (...args: unknown[]) => unknown
  mount: (el: Element) => void
} | null = null
let router: { push: (to: string) => Promise<unknown>; isReady: () => Promise<unknown> } | null = null

const text = () => document.getElementById('root')?.textContent ?? ''

beforeAll(async () => {
  installDomStubs()
  document.body.innerHTML = '<div id="root"></div>'

  const fetchImpl = routeFetch()
  getBytes.mockImplementation((url: string) => fetchImpl(url))

  const { createApp } = await import('vue')
  const { default: App } = await import('../App.vue')
  const { router: r } = await import('../router')

  router = r as never
  const root = document.getElementById('root')
  if (!root) throw new Error('找不到 #root')

  app = createApp(App)
  app.use(r)
  await r.push('/')
  await r.isReady()
  app.mount(root)

  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && !text().includes('组合总览')) {
    await sleep(300)
  }
  await sleep(1200)
}, 40_000)

describe('空账本', () => {
  it('总览页给出添加基金的引导', () => {
    const body = text()
    expect(body).toContain('还没有任何持仓')
    expect(body).toContain('添加基金')
  })

  it('金额显示为 0 而不是 NaN', () => {
    expect(text()).not.toContain('NaN')
    expect(text()).toContain('¥0.00')
  })

  it('持仓页显示空状态而不是报错', async () => {
    await router!.push('/holdings')
    await sleep(1000)
    expect(text()).toContain('还没有持仓')
    expect(text()).not.toContain('NaN')
  })

  it('流水页显示空状态', async () => {
    await router!.push('/transactions')
    await sleep(1000)
    expect(text()).toContain('没有符合条件的流水')
  })

  it('成本页正常渲染且无 NaN', async () => {
    await router!.push('/cost')
    await sleep(1000)
    expect(text()).not.toContain('NaN')
  })
})

afterAll(() => {
  app?.unmount()
})
