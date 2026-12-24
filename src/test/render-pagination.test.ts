// @vitest-environment jsdom
/**
 * 流水页分页渲染测试。
 *
 * 账本里有上百笔流水时，页面不能一次把全部行渲染出来 ——
 * 这里守住「一页只渲染一页、能翻页」。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { routeFetch } from './fixtures'

const { kvStore, getBytes } = vi.hoisted(() => ({
  kvStore: new Map<string, string>(),
  getBytes: vi.fn(),
}))

vi.mock('../lib/platform', () => ({
  detectPlatform: () => 'node',
  getKv: async () => ({
    get: async (key: string) => kvStore.get(key) ?? null,
    set: async (key: string, value: string) => {
      kvStore.set(key, value)
    },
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

/** 120 笔买入：日期从 2026-01-01 起每天一笔，id 递增 */
const TOTAL = 120

function makeTrades() {
  return Array.from({ length: TOTAL }, (_, i) => {
    const month = String(Math.floor(i / 28) + 1).padStart(2, '0')
    const day = String((i % 28) + 1).padStart(2, '0')
    return {
      id: `p${String(i).padStart(3, '0')}`,
      fundCode: '161725',
      date: `2026-${month}-${day}`,
      side: 'buy' as const,
      shares: 100,
      nav: 0.6,
      amount: 60,
      feeRate: 0.12,
      fee: 0.07,
    }
  })
}

let app: { unmount: () => void; use: (...args: unknown[]) => unknown; mount: (el: Element) => void } | null = null

const text = () => document.getElementById('root')?.textContent ?? ''
const rows = () => Array.from(document.querySelectorAll('tbody tr'))

beforeAll(async () => {
  installDomStubs()
  const fetchImpl = routeFetch()
  getBytes.mockImplementation((url: string) => fetchImpl(url))

  const ledger = await import('../lib/ledger')
  await ledger.replaceFunds([
    {
      fund: {
        code: '161725',
        name: '招商中证白酒指数(LOF)A',
        category: '指数型',
        company: '招商基金',
      },
      fee: {
        subscribeRate: 0.12,
        dailyHoldRate: 0.6,
        redeemTiers: [
          { minDays: 0, maxDays: 6, rate: 1.5 },
          { minDays: 7, maxDays: 29, rate: 0.75 },
          { minDays: 30, maxDays: null, rate: 0 },
        ],
        minSubscribe: 10,
      },
      feeSource: 'seed',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ])
  await ledger.replaceTrades(makeTrades())

  document.body.innerHTML = '<div id="root"></div>'
  const { createApp } = await import('vue')
  const { default: App } = await import('../App.vue')
  const { router: r } = await import('../router')

  const root = document.getElementById('root')
  if (!root) throw new Error('找不到 #root')

  app = createApp(App)
  app.use(r)
  await r.push('/transactions')
  await r.isReady()
  app.mount(root)

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !text().includes('交易流水')) {
    await sleep(300)
  }
  await sleep(1200)
}, 60_000)

describe('流水页分页', () => {
  it('一页只渲染 50 笔，并给出页码', () => {
    expect(rows().length).toBe(50)
    expect(text()).toContain('第 1 / 3 页')
    expect(text()).toContain('共 120 笔')
    // 最新的一笔排在最前（p119 → 2026-05-08）
    expect(rows()[0].textContent).toContain('2026-05-08')
  })

  it('下一页翻到第二页', async () => {
    const next = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '下一页',
    )
    expect(next).toBeTruthy()
    next!.click()
    await sleep(600)

    expect(text()).toContain('第 2 / 3 页')
    expect(rows().length).toBe(50)
    // 第二页第一条是第 51 新的一笔（p069 → 2026-03-14）
    expect(rows()[0].textContent).toContain('2026-03-14')
  })

  it('最后一页只有剩下的 20 笔，且不能再往后翻', async () => {
    const next = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '下一页',
    )
    next!.click()
    await sleep(600)

    expect(text()).toContain('第 3 / 3 页')
    expect(rows().length).toBe(20)
    const nextAgain = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '下一页',
    )
    expect(nextAgain!.disabled).toBe(true)
  })
})

afterAll(() => {
  app?.unmount()
})
