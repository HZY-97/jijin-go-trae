// @vitest-environment jsdom
/**
 * 「添加基金」全流程渲染测试。
 *
 * 守住这条链路：空账本 → 持仓页添加基金 → 自动获取费率 → 保存 →
 * 基金出现在持仓列表里（标记为待建仓）。
 *
 * 回归背景：以前 getPortfolio() 只把「有份额」的基金算作持仓，
 * 刚添加、还没记第一笔流水的基金被过滤掉了 —— 保存后列表里什么都没有，
 * 用户以为没保存成功。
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
const text = () => document.getElementById('root')?.textContent ?? ''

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
      if (prop === 'getImageData' || prop === 'createImageData') {
        return () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 })
      }
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} })
      }
      if (prop === 'getLineDash') return () => []
      if (prop === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      if (prop in target) return target[prop]
      return () => {}
    },
  })
  window.HTMLCanvasElement.prototype.getContext = (() => fakeCtx) as never
}

function findButton(label: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(label),
  ) as HTMLButtonElement | undefined
}

function setInput(el: HTMLInputElement, v: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )!.set!
  setter.call(el, v)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
}

let app: { unmount: () => void; use: (...args: unknown[]) => unknown; mount: (el: Element) => void } | null = null
let router: { push: (to: string) => Promise<unknown>; isReady: () => Promise<unknown> } | null = null

beforeAll(async () => {
  installDomStubs()
  kvStore.clear()
  const fetchImpl = routeFetch()
  getBytes.mockImplementation((url: string) => fetchImpl(url))

  document.body.innerHTML = '<div id="root"></div>'
  const { createApp } = await import('vue')
  const { default: App } = await import('../App.vue')
  const { router: r } = await import('../router')

  router = r as never
  const root = document.getElementById('root')
  if (!root) throw new Error('找不到 #root')

  app = createApp(App)
  app.use(r)
  await r.push('/holdings')
  await r.isReady()
  app.mount(root)
  await sleep(2000)
}, 60_000)

describe('添加基金', () => {
  it('保存后基金出现在持仓列表里，并标记为待建仓', async () => {
    // 打开弹窗
    findButton('添加基金')!.click()
    await sleep(500)
    expect(text()).toContain('添加基金')

    // 输入代码 → 自动获取费率
    const codeInput = document.querySelector(
      'input[placeholder="161725"]',
    ) as HTMLInputElement
    setInput(codeInput, '161725')
    await sleep(200)
    findButton('自动获取费率')!.click()
    await sleep(2500)
    expect(text()).toContain('已从天天基金获取')

    // 保存
    findButton('保存')!.click()
    await sleep(4000)

    // 弹窗关闭 + 基金出现在列表里
    expect(text()).not.toContain('费率决定隐性成本核算')
    expect(text()).toContain('招商中证白酒指数')
    expect(text()).toContain('待建仓')
    expect(text()).not.toContain('还没有持仓')

    // 账本里也确实写进去了
    const raw = kvStore.get('ledger:funds')
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toHaveLength(1)
  }, 40_000)

  it('待建仓的基金可以在「记一笔」里被选中', async () => {
    await router!.push('/transactions')
    await sleep(1200)

    findButton('记一笔')!.click()
    await sleep(600)

    const select = document.querySelector('select') as HTMLSelectElement
    expect(select).toBeTruthy()
    const options = Array.from(select.options).map((o) => o.textContent ?? '')
    expect(options.join('|')).toContain('招商中证白酒指数')
  }, 20_000)

  it('取消确认时不删除', async () => {
    await router!.push('/holdings')
    await sleep(1200)

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)

    const delBtn = document.querySelector(
      'button[aria-label="删除基金"]',
    ) as HTMLButtonElement
    expect(delBtn).toBeTruthy()
    delBtn.click()
    await sleep(1500)

    expect(text()).toContain('招商中证白酒指数')
    expect(kvStore.get('ledger:funds')).not.toBe('[]')

    confirmSpy.mockRestore()
  }, 20_000)

  it('删除按钮能移除基金，并从账本里清掉', async () => {
    await router!.push('/holdings')
    await sleep(1200)

    // jsdom 没有实现 confirm，桩掉它
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const delBtn = document.querySelector(
      'button[aria-label="删除基金"]',
    ) as HTMLButtonElement
    expect(delBtn).toBeTruthy()
    delBtn.click()
    await sleep(3000)

    expect(text()).toContain('已删除')
    // 列表里不再有这只基金（提示语里带基金名，所以断言代码）
    expect(text()).not.toContain('161725')
    expect(text()).toContain('还没有持仓')
    expect(kvStore.get('ledger:funds')).toBe('[]')

    confirmSpy.mockRestore()
  }, 20_000)
})

afterAll(() => {
  app?.unmount()
})
