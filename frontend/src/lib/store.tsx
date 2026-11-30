import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { seedIfEmpty, refreshFeesFromSource } from '../data/seed'
import { summarize } from './calc'
import * as services from './services'
import type {
  ApiMeta,
  AppSettings,
  FundRecord,
  Holding,
  MarketSnapshot,
  PortfolioSummary,
  TPair,
  Trade,
} from '../types'

export type StoreStatus = 'loading' | 'ready' | 'error'

interface StoreData {
  holdings: Holding[]
  trades: Trade[]
  pairs: TPair[]
  market: MarketSnapshot
  summary: PortfolioSummary
  costCurve: { date: string; value: number }[]
  funds: FundRecord[]
}

interface StoreValue extends StoreData {
  status: StoreStatus
  meta: ApiMeta | null
  error: string | null
  settings: AppSettings
  /** 重新拉取行情并重算 */
  refresh: (options?: { force?: boolean }) => Promise<void>
  /** 保存设置并立即生效 */
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>
}

const StoreContext = createContext<StoreValue | null>(null)

const DEFAULT_SETTINGS: AppSettings = {
  pairMaxGapDays: 10,
  autoRefresh: true,
  refreshSeconds: 30,
  remindTier: true,
  remindPendingT: true,
}

const EMPTY_DATA: StoreData = {
  holdings: [],
  trades: [],
  pairs: [],
  market: { indices: [], updatedAt: '' },
  summary: summarize([]),
  costCurve: [],
  funds: [],
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<StoreData>(EMPTY_DATA)
  const [status, setStatus] = useState<StoreStatus>('loading')
  const [meta, setMeta] = useState<ApiMeta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)

  const inflight = useRef(false)
  const firstLoad = useRef(true)

  const load = useCallback(
    async (force = false) => {
      if (inflight.current) return
      inflight.current = true
      // 后台刷新时保持 ready，避免页面每次拉行情都闪一次加载态
      if (firstLoad.current) setStatus('loading')
      try {
        await seedIfEmpty()
        const s = await services.getSettings()
        const [portfolio, funds] = await Promise.all([
          services.getPortfolio({ refresh: force }),
          services.listFunds(),
        ])
        setData({
          holdings: portfolio.holdings,
          trades: portfolio.trades,
          pairs: portfolio.pairs,
          market: portfolio.market,
          summary: portfolio.summary,
          costCurve: portfolio.costCurve,
          funds,
        })
        setMeta(portfolio.meta)
        setSettings(s)
        setError(null)
        setStatus('ready')
      } catch (err) {
        setError(err instanceof Error ? err.message : '本地数据加载失败')
        setStatus('error')
      } finally {
        inflight.current = false
        firstLoad.current = false
      }
    },
    [],
  )

  // 首次加载后，后台把种子费率换成天天基金的真实费率
  useEffect(() => {
    void (async () => {
      try {
        await seedIfEmpty()
        const changed = await refreshFeesFromSource()
        if (changed) await load()
      } catch {
        /* 费率刷新失败保留种子值，不影响使用 */
      }
    })()
  }, [load])

  useEffect(() => {
    void load()
  }, [load])

  // 自动刷新
  useEffect(() => {
    if (!settings.autoRefresh || status !== 'ready') return
    const timer = setInterval(() => void load(), settings.refreshSeconds * 1000)
    return () => clearInterval(timer)
  }, [settings.autoRefresh, settings.refreshSeconds, status, load])

  const refresh = useCallback(
    async (options?: { force?: boolean }) => {
      await load(options?.force ?? false)
    },
    [load],
  )

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next = { ...settings, ...patch }
      setSettings(next)
      try {
        setSettings(await services.putSettings(patch))
      } catch (err) {
        setError(err instanceof Error ? err.message : '设置保存失败')
      }
      await load()
    },
    [settings, load],
  )

  const value = useMemo<StoreValue>(
    () => ({
      ...data,
      status,
      meta,
      error,
      settings,
      refresh,
      saveSettings,
    }),
    [data, status, meta, error, settings, refresh, saveSettings],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used inside StoreProvider')
  return ctx
}

/** 单只基金详情数据 */
export function useFundDetail(code: string) {
  const { holdings, trades, pairs } = useStore()
  const holding = holdings.find((h) => h.fund.code === code) ?? null
  const fundTrades = trades.filter((t) => t.fundCode === code)
  const fundPairs = pairs.filter((p) => p.fundCode === code)
  return { holding, fundTrades, fundPairs }
}
