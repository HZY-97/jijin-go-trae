// @vitest-environment jsdom
/**
 * 渲染冒烟测试：真实挂载整个应用，验证各页面能渲染出来。
 *
 * 这是唯一能挡住「页面改坏了但逻辑层测试全绿」的测试 —— 单元测试只覆盖逻辑层，
 * 视图层的渲染错误要靠这里。
 *
 * 数据源在 platform.ts 那一层被替换成固定响应，所以不碰外网。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { routeFetch } from './fixtures'
import { seedDemoData } from './demoData'

/**
 * 用内存 KV + 固定响应替换平台适配层 —— 渲染测试不碰外网。
 * （必须用 vi.hoisted，mock 工厂在模块求值前就要拿到这些引用）
 */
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

/* ============================================================
   环境补丁：jsdom 缺的东西
   ============================================================ */

function installDomStubs() {
  // matchMedia：主题跟随系统要用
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

  // ResizeObserver：ECharts 容器尺寸监听
  if (!window.ResizeObserver) {
    class FakeResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = FakeResizeObserver as never
    globalThis.ResizeObserver = FakeResizeObserver as never
  }

  // canvas：ECharts 的 CanvasRenderer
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/* ============================================================
   测试
   ============================================================ */

let app: { unmount: () => void; use: (...args: unknown[]) => unknown; mount: (el: Element) => void } | null = null
let router: {
  push: (to: string) => Promise<unknown>
  isReady: () => Promise<unknown>
} | null = null

const text = () => document.getElementById('root')?.textContent ?? ''

/* ---------- 表单交互辅助 ---------- */

const valueSetter = Object.getOwnPropertyDescriptor(
  window.HTMLInputElement.prototype,
  'value',
)!.set!

/** 给输入框赋值并派发 input 事件（Vue 的 v-model / @input 才会响应） */
function setVal(el: HTMLInputElement, v: string) {
  valueSetter.call(el, v)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
}

/** 按标签文字找输入框 —— 比按下标稳，字段增删不会串位 */
function field(...labels: string[]): HTMLInputElement {
  for (const label of labels) {
    const el = Array.from(document.querySelectorAll('label')).find((l) =>
      l.querySelector('span')?.textContent?.trim().startsWith(label),
    )?.querySelector('input')
    if (el) return el as HTMLInputElement
  }
  throw new Error(`找不到「${labels.join(' / ')}」输入框`)
}

/** 打开「记一笔」弹窗。先关掉上一个用例可能残留的弹窗，否则表单状态不会重置 */
function openModal() {
  const cancel = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === '取消',
  )
  cancel?.click()
  const btn = Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('记一笔'),
  )
  if (!btn) throw new Error('找不到「记一笔」按钮')
  btn.click()
}

/** 关掉弹窗，避免影响下一个用例 */
function closeModal() {
  const cancel = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === '取消',
  )
  cancel?.click()
}

beforeAll(async () => {
  installDomStubs()
  const fetchImpl = routeFetch()
  getBytes.mockImplementation((url: string) => fetchImpl(url))

  // 应用运行时不再自动播种，这里手动造一份"有数据"的账本
  await seedDemoData()
  // jsdom 的初始文档是空的，手工造一个挂载点
  document.body.innerHTML = '<div id="root"></div>'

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

  // 等 store 拉完数据（种子 + 行情）
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !text().includes('组合总览')) {
    await sleep(300)
  }
  await sleep(1500)
}, 60_000)

describe('应用渲染', () => {
  it('总览页渲染出关键指标', () => {
    const body = text()
    expect(body).toContain('组合总览')
    expect(body).toContain('持仓成本')
    expect(body).toContain('持仓盈亏')
    expect(body).toContain('已实现盈亏')
    expect(body).toContain('总盈亏')
    expect(body).toContain('隐性成本')
    expect(body).not.toContain('做 T 净收益')
  })

  it('基金详情页渲染出批次明细与成本变化曲线', async () => {
    await router!.push('/fund/161725')
    await sleep(2000)
    const body = text()
    expect(body).toContain('净值走势')
    expect(body).toContain('持仓批次')
    expect(body).toContain('买入净值')
    expect(body).toContain('持有天数')
    expect(body).toContain('已实现盈亏')
    // 成本变化曲线：演示数据里 161725 有 7 笔操作
    expect(body).toContain('持仓成本变化')
    expect(body).toContain('共 7 笔操作')
    expect(body).toContain('原始成本价（不含买入费）')
  })

  it('基金详情页的「流水」标签列出这只基金的全部流水', async () => {
    await router!.push('/fund/161725')
    await sleep(1500)

    // 默认停在「概览」标签
    expect(text()).toContain('净值走势')

    // 切到「流水」标签
    const tabBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim().startsWith('流水'),
    )
    expect(tabBtn).toBeTruthy()
    tabBtn!.click()
    await sleep(800)

    const body = text()
    // 演示数据里 161725 有 7 笔（t1–t7）
    expect(body).toContain('共 7 笔')
    expect(body).toContain('累计买入')
    expect(body).toContain('净投入')
    expect(body).toContain('记一笔')
    // 表头
    expect(body).toContain('费率')
    expect(body).toContain('费用')
    // 这只基金的流水备注
    expect(body).toContain('建仓')
    expect(body).toContain('做T卖出')
    // 不该出现别的基金的流水
    expect(body).not.toContain('易方达蓝筹精选混合')
  })

  it('基金详情页的「流水」标签可以直接编辑某一笔流水', async () => {
    await router!.push('/fund/161725')
    await sleep(1500)

    const tabBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim().startsWith('流水'),
    )
    tabBtn!.click()
    await sleep(800)

    // 点第一行的「编辑」
    const editBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '编辑',
    )
    expect(editBtn).toBeTruthy()
    editBtn!.click()
    await sleep(600)

    const body = text()
    expect(body).toContain('编辑流水')
    // 弹窗里的基金是当前这只基金
    const select = document.querySelector('select') as HTMLSelectElement | null
    expect(select?.value).toBe('161725')
  })

  it('全局流水页按日期倒序列出全部流水', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    const body = text()
    expect(body).toContain('交易流水')
    expect(body).toContain('共 20 笔')
    // 第一行是最新的一笔（260108 的 2026-11-17 卖出）
    const rows = Array.from(document.querySelectorAll('tbody tr'))
    expect(rows.length).toBe(20)
    expect(rows[0].textContent).toContain('2026-11-17')
    // 倒序：最后一行是最早的一笔（110022 的 2026-01-15）
    expect(rows[rows.length - 1].textContent).toContain('2026-01-15')
  })

  it('持仓页渲染出「已实现」列', async () => {
    await router!.push('/holdings')
    await sleep(1200)
    expect(text()).toContain('已实现')
  })

  it('流水页渲染出筛选与流水列表', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    expect(text()).toContain('交易流水')
    expect(text()).toContain('全部')
    expect(text()).toContain('买入')
    expect(text()).toContain('卖出')
    expect(text()).not.toContain('做 T 汇总')
  })

  it('成本分析页渲染', async () => {
    await router!.push('/cost')
    await sleep(1200)
    expect(text()).toContain('成本构成')
  })

  it('设置页渲染', async () => {
    await router!.push('/settings')
    await sleep(1200)
    expect(text()).toContain('数据管理')
  })

  it('记一笔弹窗在卖出时展示 FIFO 赎回分段', async () => {
    await router!.push('/transactions')
    await sleep(1200)

    const btn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('记一笔'),
    )
    expect(btn).toBeTruthy()
    btn!.click()
    await sleep(600)
    expect(text()).toContain('本笔测算')

    // 切到卖出方向
    const sellBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('卖出 / 赎回'),
    )
    sellBtn!.click()
    await sleep(300)

    // 填份额与净值（按标签找输入框，不依赖顺序）
    setVal(field('卖出份额'), '1000')
    setVal(field('成交净值'), '0.6')
    await sleep(800)

    const body = text()
    expect(body).toContain('赎回分段（先进先出）')
    expect(body).toMatch(/批次（持有\s*\d+\s*天）/)
    closeModal()
  }, 20_000)

  it('卖出填份额与日期后自动补全净值与金额', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    openModal()
    await sleep(600)

    // 切到卖出方向
    const sellBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('卖出 / 赎回'),
    )
    sellBtn!.click()
    await sleep(300)

    // 2026-02-20 在演示流水的持有期内，净值 0.62
    setVal(field('日期'), '2026-02-20')
    setVal(field('卖出份额'), '1000')
    await sleep(1500)

    expect(field('成交净值').value).toBe('0.62')
    // 净金额 = 1000 × 0.62 = 620.00
    expect(field('净金额（不含费）').value).toBe('620')
    // FIFO 分段：2026-02-10 买入，持有 10 天 → 7-29 天档 0.75%
    expect(text()).toContain('赎回分段（先进先出）')
    expect(text()).toContain('0.75%')
    closeModal()
  }, 20_000)

  it('卖出当日净值未公布时提示存为待确认', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    openModal()
    await sleep(600)

    const sellBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('卖出 / 赎回'),
    )
    sellBtn!.click()
    await sleep(300)

    // 夹具净值只到 2026-02-20，2026-12-07 尚未公布
    setVal(field('日期'), '2026-12-07')
    setVal(field('卖出份额'), '1000')
    await sleep(1500)

    expect(text()).toContain('尚未公布')
    expect(text()).toContain('待确认')
    // 净值与金额留空，但份额是已知的
    expect(field('成交净值').value).toBe('')
    expect(field('卖出份额').value).toBe('1000')
    closeModal()
  }, 20_000)

  it('买入填金额与日期后自动补全净值与份额', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    openModal()
    await sleep(600)

    setVal(field('日期'), '2024-01-01')
    setVal(field('买入金额（含费）'), '10000')
    await sleep(1500)

    // 夹具里 2024-01-01 的净值是 0.5892，申购费率 0.12%
    expect(field('成交净值').value).toBe('0.5892')
    // 净金额 = 10000 / 1.0012 = 9988.01；份额 = 9988.01 / 0.5892 = 16951.82
    expect(field('份额').value).toBe('16951.82')
    expect(text()).toContain('9988.01')
    expect(text()).toContain('2024-01-01 净值 0.5892')
    closeModal()
  }, 20_000)

  it('当日净值未公布时提示存为待确认', async () => {
    await router!.push('/transactions')
    await sleep(1200)
    openModal()
    await sleep(600)

    // 夹具净值只到 2024-01-01，2026-12-07（周一）尚未覆盖
    setVal(field('日期'), '2026-12-07')
    setVal(field('买入金额（含费）'), '10000')
    await sleep(1500)

    expect(text()).toContain('尚未公布')
    expect(text()).toContain('待确认')
    // 净值与份额留空
    expect(field('成交净值').value).toBe('')
    expect(field('份额').value).toBe('')
    closeModal()
  }, 20_000)
})

afterAll(() => {
  app?.unmount()
})
