import { computed, reactive, type Ref } from 'vue'
import * as services from './services'
import * as calc from './calc'
import type {
  ApiMeta,
  AppSettings,
  FundRecord,
  Holding,
  MarketSnapshot,
  PortfolioSummary,
  Trade,
} from '../types'

export type StoreStatus = 'loading' | 'ready' | 'error'

const DEFAULT_SETTINGS: AppSettings = {
  autoRefresh: true,
  refreshSeconds: 30,
  remindTier: true,
}

let inflight: Promise<void> | null = null
let firstLoad = true

async function load(force = false): Promise<void> {
  // 有请求在途时不能静默丢弃 —— 等它结束再跑一次。
  // 否则「清空数据」「删除流水」这类操作会刷新不到，界面留着旧数字。
  if (inflight) {
    await inflight
    return load(force)
  }

  const run = (async () => {
    // 后台刷新时保持 ready，避免页面每次拉行情都闪一次加载态
    if (firstLoad) state.status = 'loading'
    try {
      const s = await services.getSettings()
      const [portfolio, funds] = await Promise.all([
        services.getPortfolio({ refresh: force }),
        services.listFunds(),
      ])
      state.holdings = portfolio.holdings
      state.trades = portfolio.trades
      state.market = portfolio.market
      state.summary = portfolio.summary
      state.costCurve = portfolio.costCurve
      state.funds = funds
      state.meta = portfolio.meta
      state.settings = s
      state.error = null
      state.status = 'ready'
    } catch (err) {
      state.error = err instanceof Error ? err.message : '本地数据加载失败'
      state.status = 'error'
    } finally {
      firstLoad = false
      inflight = null
    }
  })()

  inflight = run
  return run
}

/**
 * 全局状态（模块级单例）。
 *
 * ⚠️ 用的时候不要解构：`const { holdings } = useStore()` 会丢掉响应性
 * （reactive 的属性读取走代理，但解构出来的是当时的普通值）。
 * 正确写法是 `const store = useStore()`，然后 `store.holdings`。
 */
const state = reactive({
  holdings: [] as Holding[],
  trades: [] as Trade[],
  market: { indices: [], updatedAt: '' } as MarketSnapshot,
  summary: calc.summarize([]) as PortfolioSummary,
  costCurve: [] as { date: string; value: number }[],
  funds: [] as FundRecord[],

  status: 'loading' as StoreStatus,
  meta: null as ApiMeta | null,
  error: null as string | null,
  settings: { ...DEFAULT_SETTINGS } as AppSettings,

  /** 重新拉取行情并重算 */
  async refresh(options?: { force?: boolean }) {
    await load(options?.force ?? false)
  },

  /** 保存设置并立即生效 */
  async saveSettings(patch: Partial<AppSettings>) {
    const next = { ...state.settings, ...patch }
    state.settings = next
    try {
      state.settings = await services.putSettings(patch)
    } catch (err) {
      state.error = err instanceof Error ? err.message : '设置保存失败'
    }
    await load()
  },
})

/**
 * 单只基金详情数据。
 * code 可以传字符串，也可以传 ref —— 路由参数变化时要跟着变，
 * 否则组件复用时数据会停在旧基金上。
 */
export function useFundDetail(code: string | Ref<string>) {
  const c = computed(() => (typeof code === 'string' ? code : code.value))
  return {
    holding: computed(() => state.holdings.find((h) => h.fund.code === c.value) ?? null),
    fundTrades: computed(() => state.trades.filter((t) => t.fundCode === c.value)),
  }
}

export function useStore() {
  return state
}
