/**
 * 业务服务层：组合聚合 / 流水 / 基金与费率 / 设置 / 导入导出。
 *
 * 原本是 Python 后端的 HTTP 接口，现在全部在本地跑；函数名与签名沿用原 api.ts，页面层无需改动。
 * 唯一的计算真相源是 calc.ts，这里只负责取数、落盘、组装响应。
 */

import type {
  AppSettings,
  FeeProfile,
  Fund,
  FundRecord,
  HealthInfo,
  MarketSnapshot,
  NavPoint,
  PortfolioResponse,
  Trade,
} from '../types'
import * as calc from './calc'
import * as ledger from './ledger'
import { detectPlatform, getKv } from './platform'
import * as eastmoney from './datasources/eastmoney'
import * as sina from './datasources/sina'

export const APP_VERSION = '0.2.0'

/* ============================================================
   系统
   ============================================================ */

export async function getHealth(): Promise<HealthInfo> {
  const [funds, trades, storage] = await Promise.all([
    ledger.listFundRecords(),
    ledger.listTrades(),
    (await getKv()).describe(),
  ])
  return {
    status: 'ok',
    version: APP_VERSION,
    asOf: calc.today(),
    platform: detectPlatform(),
    storage,
    funds: funds.length,
    trades: trades.length,
  }
}

export async function exportData(): Promise<{
  version: number
  exportedAt: string
  funds: FundRecord[]
  trades: Trade[]
  settings: AppSettings
}> {
  const [funds, trades, settings] = await Promise.all([
    ledger.listFundRecords(),
    ledger.listTrades(),
    ledger.getSettings(),
  ])
  return { version: 1, exportedAt: ledger.nowIso(), funds, trades, settings }
}

export async function importData(payload: {
  funds: unknown[]
  trades: unknown[]
  settings?: Partial<AppSettings>
}): Promise<{ importedFunds: number; importedTrades: number }> {
  const funds = payload.funds ?? []
  const trades = payload.trades ?? []
  if (!funds.length && !trades.length) throw new Error('导入内容为空')

  const fundIdx = funds.findIndex((item) => !ledger.isFundRecord(item))
  if (fundIdx >= 0) throw new Error(`第 ${fundIdx + 1} 条基金记录格式不正确`)
  const tradeIdx = trades.findIndex((item) => !ledger.isTrade(item))
  if (tradeIdx >= 0) throw new Error(`第 ${tradeIdx + 1} 条流水格式不正确`)

  const validFunds = funds as FundRecord[]
  const validTrades = trades as Trade[]
  await ledger.mergeFunds(validFunds)
  await ledger.mergeTrades(validTrades)
  if (payload.settings) await ledger.putSettings(payload.settings)

  return { importedFunds: validFunds.length, importedTrades: validTrades.length }
}

export async function clearData(): Promise<{ cleared: boolean }> {
  await ledger.replaceFunds([])
  await ledger.replaceTrades([])
  return { cleared: true }
}

/* ============================================================
   组合聚合
   ============================================================ */

const COST_CURVE_DAYS = 90

/** 行情请求并发上限：几百只基金一次性扇出容易被上游限流，也把连接池占满 */
const MAX_CONCURRENT_QUOTES = 6

type Quotes = Map<string, eastmoney.BasicInfo>
type Histories = Map<string, NavPoint[]>

/** 限并发地跑一批任务，结果按下标保序（与 Promise.all 的返回顺序一致） */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++
      results[i] = await worker(items[i])
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * 组合刷新要的三类数据互不依赖：最新净值、历史净值、大盘指数。
 * 合成一批任务过同一个并发池 —— 阶段之间不再空等（原先三段串行），
 * 上游并发也不会因为并行而翻倍。
 */
async function fetchMarketData(
  codes: string[],
  force: boolean,
  pendingCodes: Set<string>,
): Promise<{
  quotes: Quotes
  histories: Histories
  errors: string[]
  market: sina.SnapshotResult
}> {
  const jobs: { kind: 'quote' | 'history' | 'index'; code: string }[] = [
    ...codes.map((code) => ({ kind: 'quote' as const, code })),
    ...codes.map((code) => ({ kind: 'history' as const, code })),
    { kind: 'index' as const, code: '' },
  ]

  const results = await mapPool(jobs, MAX_CONCURRENT_QUOTES, async (job) => {
    if (job.kind === 'quote') {
      const r = await eastmoney.fetchBasic(job.code, force)
      return { kind: 'quote' as const, code: job.code, data: r.data }
    }
    if (job.kind === 'history') {
      const r = await eastmoney.fetchNavHistory(job.code, force || pendingCodes.has(job.code))
      return { kind: 'history' as const, code: job.code, data: r.data, error: r.error }
    }
    return { kind: 'index' as const, market: await sina.fetchIndices(force) }
  })

  const quotes: Quotes = new Map()
  const histories: Histories = new Map()
  const errors: string[] = []
  let market: sina.SnapshotResult | null = null
  for (const r of results) {
    if (r.kind === 'quote') {
      if (r.data) quotes.set(r.code, r.data)
    } else if (r.kind === 'history') {
      if (r.data) histories.set(r.code, r.data)
      else if (r.error) errors.push(`${r.code} 历史净值获取失败：${r.error}`)
    } else {
      market = r.market
    }
  }
  return { quotes, histories, errors, market: market! }
}

/** 日期 → 日序号；与 calc.daysBetween 同口径（本地零点，跨夏令时取整） */
function dayNumber(date: string): number {
  return Math.round(calc.parseDate(date).getTime() / 86400000)
}

/**
 * 隐性成本按日累计曲线。
 * - 申购费 / 赎回费：按费用实际发生日累加
 * - 持有费：按批次存活区间计提（赎回掉的份额不再继续计提）
 *
 * 日期先换算成日序号、每天的净值先取成数组，每个批次段只遍历它存活的那几天 ——
 * 批次上万时不再「每天 × 每个批次」地反复解析日期字符串。
 */
export function buildCostCurve(
  records: FundRecord[],
  tradesByCode: Map<string, Trade[]>,
  quotes: Quotes,
  histories: Histories,
  asOf: string,
  days = COST_CURVE_DAYS,
): { date: string; value: number }[] {
  const start = calc.addDays(asOf, -days)
  const dayCount = days + 1

  const dates: string[] = []
  const dayNums: number[] = []
  for (let offset = 0; offset < dayCount; offset++) {
    const date = calc.addDays(start, offset)
    dates.push(date)
    dayNums.push(dayNumber(date))
  }
  const firstDay = dayNums[0]
  const lastDay = dayNums[dayCount - 1]

  const navByDate = new Map<string, Map<string, number>>()
  for (const [code, points] of histories) {
    navByDate.set(code, new Map(points.map((p) => [p.date, p.nav])))
  }

  // 申购费 / 赎回费：按发生日排序后走指针，每天只推进一次，不再每天扫全量流水
  const fees: { day: number; fee: number }[] = []
  for (const list of tradesByCode.values()) {
    for (const t of list) fees.push({ day: dayNumber(t.date), fee: t.fee })
  }
  fees.sort((a, b) => a.day - b.day)

  const totals = new Array<number>(dayCount).fill(0)
  let cursor = 0
  let running = 0
  for (let i = 0; i < dayCount; i++) {
    while (cursor < fees.length && fees[cursor].day <= dayNums[i]) running += fees[cursor++].fee
    totals[i] = running
  }

  for (const record of records) {
    const code = record.fund.code
    const rate = record.fee.dailyHoldRate
    if (!rate) continue

    const navs = navByDate.get(code)
    const fallback = quotes.get(code)?.nav
    const navByOffset = dates.map((d) => navs?.get(d) ?? fallback ?? null)

    const { lots } = calc.deriveLots(tradesByCode.get(code) ?? [])
    for (const lot of lots) {
      const lotDay = dayNumber(lot.date)
      for (let s = 0; s < lot.segments.length; s++) {
        const seg = lot.segments[s]
        // 段的边界日归前一段（lotSharesAt 取第一个命中的段）；买入当天不计提
        const from = Math.max(dayNumber(seg.from) + (s === 0 ? 0 : 1), lotDay + 1)
        const to = seg.to === null ? lastDay : dayNumber(seg.to)
        for (let day = Math.max(from, firstDay); day <= Math.min(to, lastDay); day++) {
          const nav = navByOffset[day - firstDay]
          if (nav == null) continue
          totals[day - firstDay] += calc.dailyHoldFee(seg.shares * nav, rate, day - lotDay)
        }
      }
    }
  }

  return dates.map((date, i) => ({ date, value: calc.round2(totals[i]) }))
}

/**
 * 成本曲线缓存。
 *
 * 曲线只依赖「账本内容 + 截止日 + 净值」，自动刷新（默认 30 秒）里这三样通常都没变，
 * 重算一遍却要按批次逐日累加。账本版本没动、净值也没动时直接复用上一轮结果。
 * 键里的账本版本必须在读账本之前取 —— 键比数据新就会把旧曲线当成新的发出去。
 */
let costCurveCache: { key: string; curve: { date: string; value: number }[] } | null = null

/** 净值指纹：最新净值与历史净值序列只要有一处变化，指纹就变 */
function navFingerprint(records: FundRecord[], quotes: Quotes, histories: Histories): string {
  const parts: string[] = []
  for (const record of records) {
    const code = record.fund.code
    const quote = quotes.get(code)
    const points = histories.get(code)
    const last = points?.length ? points[points.length - 1] : null
    parts.push(
      `${code}:${quote?.nav ?? ''}:${quote?.navDate ?? ''}` +
        `:${points?.length ?? 0}:${last?.date ?? ''}:${last?.nav ?? ''}`,
    )
  }
  return parts.join('|')
}

/**
 * 账本内容摘要：另一个标签页写进同一份存储时不会经过本进程的版本计数，
 * 只靠版本会把它当成「没变」，所以再叠一道内容摘要。
 * 只覆盖成本曲线真正用到的字段：基金代码与持有费率、流水的基金 / 日期 / 方向 / 份额 / 费用 / 待确认。
 */
function ledgerDigest(records: FundRecord[], tradesByCode: Map<string, Trade[]>): string {
  let hash = 0
  let count = 0
  const mix = (v: number) => {
    hash = (Math.imul(hash, 31) + v) | 0
  }
  const mixText = (s: string) => {
    for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i))
  }
  for (const record of records) {
    mixText(record.fund.code)
    mix(Math.round(record.fee.dailyHoldRate * 10000))
  }
  for (const [code, list] of tradesByCode) {
    mixText(code)
    for (const t of list) {
      count++
      mixText(t.date)
      mix(t.side === 'buy' ? 1 : 2)
      mix(t.pending ? 1 : 0)
      mix(Math.round(t.shares * 100))
      mix(Math.round(t.fee * 100))
    }
  }
  return `${records.length}:${count}:${hash}`
}

/** 带缓存的成本曲线；返回副本，调用方改动不会污染缓存 */
function cachedCostCurve(
  records: FundRecord[],
  tradesByCode: Map<string, Trade[]>,
  quotes: Quotes,
  histories: Histories,
  asOf: string,
  revision: number,
): { date: string; value: number }[] {
  const key =
    `${revision}|${asOf}|${ledgerDigest(records, tradesByCode)}` +
    `|${navFingerprint(records, quotes, histories)}`
  if (costCurveCache?.key !== key) {
    costCurveCache = {
      key,
      curve: buildCostCurve(records, tradesByCode, quotes, histories, asOf),
    }
  }
  return costCurveCache.curve.map((p) => ({ ...p }))
}

/** 一次拿全：持仓 / 流水 / 大盘 / 汇总 / 成本曲线 */
export async function getPortfolio(options?: { refresh?: boolean }): Promise<PortfolioResponse> {
  const force = options?.refresh ?? false
  const asOf = calc.today()
  const warnings: string[] = []
  let degraded = false

  // 先取版本再读账本：之后任何写操作（包括本轮结算待确认流水）都会让版本前进，
  // 下一轮自然不会命中这一轮的缓存。
  const revision = ledger.getRevision()
  const [records, trades] = await Promise.all([
    ledger.listFundRecords(),
    ledger.listTrades(),
  ])

  const codes = records.map((r) => r.fund.code)
  // 有待确认流水时必须绕开 6 小时净值缓存 —— 否则次日早上缓存没过期，
  // 净值已经公布也拿不到，待确认会一直不结算。
  const pendingCodes = new Set(trades.filter((t) => t.pending).map((t) => t.fundCode))

  const { quotes, histories, errors, market } = await fetchMarketData(codes, force, pendingCodes)
  for (const code of codes) {
    if (!quotes.has(code)) {
      degraded = true
      warnings.push(`${code} 最新净值获取失败，持仓按最后已知数据估算`)
    }
  }
  warnings.push(...errors)
  if (errors.length) degraded = true

  // 净值公布了就把待确认流水补全并落库，然后再推导持仓
  const settledResult = await resolvePendingTrades(trades, histories)
  const settled = settledResult.trades
  warnings.push(...settledResult.warnings)

  // 已添加但还没有任何流水的基金（待建仓）也要算进持仓 ——
  // 否则用户在持仓页添加基金后列表里看不到它，会以为没保存成功。
  // 有流水但份额归零的基金属于「已清仓」，仍然不进持仓；
  // 但只挂着待确认买入的基金份额也是 0，它不是清仓，必须留着。
  const tradedCodes = new Set(settled.map((t) => t.fundCode))
  const stillPending = new Set(settled.filter((t) => t.pending).map((t) => t.fundCode))

  // 按基金分组一次，推导持仓与成本曲线都复用它 —— 否则每只基金都要扫一遍全量流水
  const tradesByCode = new Map<string, Trade[]>()
  for (const t of settled) {
    const list = tradesByCode.get(t.fundCode)
    if (list) list.push(t)
    else tradesByCode.set(t.fundCode, [t])
  }

  const holdings = records.flatMap((record) => {
    const quote = quotes.get(record.fund.code)
    const holding = calc.deriveHolding(
      record.fund,
      record.fee,
      tradesByCode.get(record.fund.code) ?? [],
      quote?.nav ?? 0,
      quote?.navDate ?? '',
      null,
      null,
      null,
      asOf,
      quote?.changePct ?? null,
    )
    if (
      holding.shares > 0 ||
      !tradedCodes.has(record.fund.code) ||
      stillPending.has(record.fund.code)
    ) {
      return [holding]
    }
    return []
  })

  if (market.stale) warnings.push(`大盘指数使用缓存数据：${market.error}`)
  else if (market.error) {
    degraded = true
    warnings.push(`大盘指数获取失败：${market.error}`)
  }

  const source = degraded ? 'degraded' : market.stale ? 'stale' : 'live'

  return {
    asOf,
    holdings,
    trades: settled,
    market: market.data,
    summary: calc.summarize(holdings),
    costCurve: cachedCostCurve(records, tradesByCode, quotes, histories, asOf, revision),
    meta: {
      generatedAt: ledger.nowIso(),
      source,
      warnings,
      fundStatus: codes.map((code) => ({
        code,
        navDate: quotes.get(code)?.navDate ?? '',
        fetchedAt: ledger.nowIso(),
        stale: !quotes.has(code),
      })),
    },
  }
}

export async function getMarket(): Promise<MarketSnapshot> {
  return (await sina.fetchIndices()).data
}

/* ============================================================
   基金与费率
   ============================================================ */

export function listFunds(): Promise<FundRecord[]> {
  return ledger.listFundRecords()
}

export async function upsertFund(fund: Fund, fee: FeeProfile): Promise<FundRecord> {
  return ledger.upsertFundRecord({ fund, fee, feeSource: 'manual', updatedAt: '' })
}

export async function updateFee(code: string, fee: FeeProfile): Promise<FundRecord> {
  const record = await ledger.getFundRecord(code)
  if (!record) throw new Error(`未找到基金 ${code}`)
  return ledger.upsertFundRecord({ ...record, fee, feeSource: 'manual' })
}

export async function deleteFund(code: string): Promise<{ removed: boolean; removedTrades: number }> {
  const removed = await ledger.deleteFundRecord(code)
  if (!removed) throw new Error(`未找到基金 ${code}`)
  const removedTrades = await ledger.deleteTradesByFund(code)
  return { removed, removedTrades }
}

/** 从天天基金抓取费率档案（不入库，供表单预览） */
export async function getAutoFee(code: string): Promise<{
  code: string
  fee: FeeProfile
  source: string
  fund?: Fund
  quote?: eastmoney.BasicInfo
  stale?: boolean
  warning?: string
}> {
  const fee = await eastmoney.fetchFeeProfile(code)
  if (!fee.data) throw new Error(`费率抓取失败：${fee.error ?? '未知错误'}`)

  const result: Awaited<ReturnType<typeof getAutoFee>> = { code, fee: fee.data, source: 'eastmoney' }
  const basic = await eastmoney.fetchBasic(code)
  if (basic.data) {
    result.fund = {
      code,
      name: basic.data.name,
      category: basic.data.category,
      company: basic.data.company,
    }
    result.quote = basic.data
  }
  if (fee.stale) {
    result.stale = true
    result.warning = fee.error ?? undefined
  }
  return result
}

export async function getNavHistory(
  code: string,
  range: string,
): Promise<{ code: string; points: NavPoint[]; stale: boolean; warning: string | null }> {
  const { data, stale, error } = await eastmoney.fetchNavHistory(code)
  if (!data?.length) throw new Error(`历史净值获取失败：${error ?? '未知错误'}`)

  let points = data
  if (range !== 'all') {
    const days = Number(range)
    if (!Number.isFinite(days) || days < 1) throw new Error('range 必须是数字或 all')
    points = data.slice(-days)
  }
  return { code, points, stale, warning: stale ? error : null }
}

/* ============================================================
   按日期查净值
   ============================================================ */

/** 某一天净值的查询结果 */
export interface NavLookup {
  /** 查到的净值；待确认时为 null */
  nav: number | null
  /** 实际取值的日期（回退时早于请求日期）；待确认时为 null */
  navDate: string | null
  /** 请求日期本身是否有净值 */
  exact: boolean
  /** 该日净值尚未公布，应存为待确认 */
  pending: boolean
  /** 用的是缓存里的旧值 */
  stale: boolean
  /** 取数失败的原因 */
  error: string | null
}

function isWeekend(date: string): boolean {
  // parseDate 用的是本地时区的 Date，所以这里必须用 getDay() 而不是 getUTCDay()
  const day = calc.parseDate(date).getDay()
  return day === 0 || day === 6
}

/**
 * 在已排序的净值序列里定位某一天的净值。
 *
 * 光看日期分不清「周末」和「昨天的净值还没出」，所以按四条规则判定：
 *   1. 该日期有精确净值                          → 用它
 *   2. 没有，且是周六/周日                        → 必然非交易日，往前回退
 *   3. 没有，且序列里有比它更晚的日期              → 那段区间数据是齐的，缺的是节假日，往前回退
 *   4. 没有，且序列最新日期早于它                  → 数据还没覆盖到那天，待确认
 *
 * 规则 4 覆盖「当天买入、净值未出」；规则 3 覆盖「过去的节假日」；
 * 规则 2 兜住「今天是周六、序列最新只到周五」这种规则 3 会误判成待确认的情况。
 */
export function locateNav(points: NavPoint[], date: string): NavLookup {
  if (!points.length) {
    return { nav: null, navDate: null, exact: false, pending: true, stale: false, error: null }
  }

  const exact = points.find((p) => p.date === date)
  if (exact) {
    return { nav: exact.nav, navDate: date, exact: true, pending: false, stale: false, error: null }
  }

  const latest = points[points.length - 1].date
  // 序列还没覆盖到那天 —— 净值未公布
  if (latest < date && !isWeekend(date)) {
    return { nav: null, navDate: null, exact: false, pending: true, stale: false, error: null }
  }

  // 非交易日（周末，或序列里已有更晚日期说明缺的只是节假日）→ 往前找最近的一天
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].date < date) {
      return {
        nav: points[i].nav,
        navDate: points[i].date,
        exact: false,
        pending: false,
        stale: false,
        error: null,
      }
    }
  }

  // 请求日期早于序列里最早的一天，没有可回退的值
  return { nav: null, navDate: null, exact: false, pending: true, stale: false, error: null }
}

/**
 * 查某只基金某一天的净值。
 * 复用 nav:{code} 的 6 小时缓存；force=true 时绕开缓存（待确认流水结算时用）。
 */
export async function getNavForDate(
  code: string,
  date: string,
  force = false,
): Promise<NavLookup> {
  const { data, stale, error } = await eastmoney.fetchNavHistory(code, force)
  if (!data?.length) {
    return {
      nav: null,
      navDate: null,
      exact: false,
      pending: true,
      stale,
      error: error ?? '历史净值获取失败',
    }
  }
  return { ...locateNav(data, date), stale }
}

/**
 * 待确认流水结算：净值公布后补全缺失的字段并落库。
 *
 * 买入补 nav 与 shares（份额 = 净金额 ÷ 净值）；
 * 卖出补 nav 与金额（金额 = 份额 × 净值），赎回费按当时的批次重新精算。
 * 净值仍查不到（历史还没覆盖到那天）就原样留着，下次刷新再试。
 */
export async function resolvePendingTrades(
  trades: Trade[],
  histories: Histories,
): Promise<{ trades: Trade[]; warnings: string[] }> {
  const out: Trade[] = []
  const warnings: string[] = []

  for (const t of trades) {
    if (!t.pending) {
      out.push(t)
      continue
    }
    const points = histories.get(t.fundCode)
    if (!points) {
      out.push(t)
      continue
    }
    const hit = locateNav(points, t.date)
    if (hit.pending || hit.nav === null || hit.nav <= 0) {
      out.push(t)
      continue
    }

    let settled: Trade
    if (t.side === 'buy') {
      if (!(t.amount > 0)) {
        out.push(t)
        continue
      }
      settled = { ...t, nav: hit.nav, shares: calc.round2(t.amount / hit.nav) }
    } else {
      if (!(t.shares > 0)) {
        out.push(t)
        continue
      }
      const record = await ledger.getFundRecord(t.fundCode)
      let auto: { rate: number; fee: number }
      try {
        auto = await computeRedeemFee(
          { fundCode: t.fundCode, date: t.date, side: 'sell', shares: t.shares, nav: hit.nav },
          record?.fee ?? null,
          t.id,
        )
      } catch (err) {
        // 可赎回份额不足（期间批次变了）—— 先留着待确认，别写坏账
        warnings.push(
          `${t.fundCode} ${t.date} 的卖出待确认无法结算：${err instanceof Error ? err.message : '未知错误'}`,
        )
        out.push(t)
        continue
      }
      settled = {
        ...t,
        nav: hit.nav,
        amount: calc.round2(t.shares * hit.nav),
        feeRate: auto.rate,
        fee: auto.fee,
      }
    }
    delete settled.pending
    await ledger.upsertTrade(settled)
    out.push(settled)
  }

  return { trades: out, warnings }
}

/* ============================================================
   交易流水
   ============================================================ */

export interface TradePayload {
  fundCode: string
  date: string
  side: 'buy' | 'sell'
  shares: number
  nav: number
  amount?: number
  feeRate?: number
  fee?: number
  note?: string
  /** 该日净值未公布，先存为待确认，净值公布后自动补全 */
  pending?: boolean
}

export async function listTrades(fundCode?: string): Promise<{ trades: Trade[] }> {
  const trades = fundCode
    ? await ledger.listTradesByFund(fundCode)
    : await ledger.listTrades()
  trades.sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)))
  return { trades }
}

function newTradeId(): string {
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`
  return 't' + uuid.replace(/-/g, '').slice(0, 12)
}

/**
 * 赎回费率按 FIFO 分段精算：卖出份额先赎回最早买入的批次，
 * 每段按自己批次的持有天数匹配赎回费率档位，跨批次时取加权平均。
 */
async function computeRedeemFee(
  payload: TradePayload,
  feeProfile: FeeProfile | null,
  tradeId: string,
): Promise<{ rate: number; fee: number }> {
  const tiers = feeProfile?.redeemTiers ?? []
  const existing = (await ledger.listTradesByFund(payload.fundCode)).filter(
    (t) => t.id !== tradeId,
  )
  const breakdown = calc.redeemBreakdown(
    existing,
    payload.date,
    payload.shares,
    payload.nav,
    tiers,
    { excludeTradeId: tradeId },
  )

  if (breakdown.available + 1e-9 < payload.shares) {
    throw new Error(
      `可赎回份额不足：${payload.date} 最多可赎回 ${Math.floor(breakdown.available)} 份，` +
        `本次卖出 ${payload.shares} 份`,
    )
  }

  return { rate: breakdown.weightedRate, fee: breakdown.totalFee }
}

async function buildTrade(payload: TradePayload, tradeId: string): Promise<Trade> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) throw new Error('日期格式应为 YYYY-MM-DD')

  // 待确认：该日净值未公布。买入差的是份额，卖出差的是金额与费用。
  if (payload.pending) {
    if (payload.side === 'buy') {
      if (!((payload.amount ?? 0) > 0)) throw new Error('待确认的买入必须记录净金额')
    } else {
      if (!(payload.shares > 0)) throw new Error('待确认的卖出必须记录份额')
    }
  } else {
    if (!(payload.shares > 0)) throw new Error('份额必须大于 0')
    if (!(payload.nav >= 0)) throw new Error('净值不能为负')
  }

  const record = await ledger.getFundRecord(payload.fundCode)
  const amount = calc.round2(payload.amount ?? payload.shares * payload.nav)

  let feeRate: number
  let fee: number
  if (payload.side === 'buy') {
    feeRate = payload.feeRate ?? record?.fee.subscribeRate ?? 0
    fee = calc.round2(payload.fee ?? amount * (feeRate / 100))
  } else if (payload.pending) {
    // 赎回费率与净值无关（费率 = Σ分段费用 / Σ分段金额，净值约掉了），
    // 所以用名义净值 1 就能算准费率；金额与费用等净值公布后结算时补全。
    const auto = await computeRedeemFee({ ...payload, nav: 1 }, record?.fee ?? null, tradeId)
    feeRate = payload.feeRate ?? auto.rate
    fee = 0
  } else {
    const auto = await computeRedeemFee(payload, record?.fee ?? null, tradeId)
    feeRate = payload.feeRate ?? auto.rate
    fee = calc.round2(payload.fee ?? auto.fee)
  }

  const trade: Trade = {
    id: tradeId,
    fundCode: payload.fundCode,
    date: payload.date,
    side: payload.side,
    // 卖出的份额是用户填的，始终已知；买入的份额要等净值才知道
    shares: payload.pending && payload.side === 'buy' ? 0 : payload.shares,
    nav: payload.pending ? 0 : payload.nav,
    amount,
    feeRate,
    fee,
  }
  if (payload.note) trade.note = payload.note
  if (payload.pending) trade.pending = true
  return trade
}

export async function createTrade(payload: TradePayload): Promise<{ trade: Trade }> {
  return { trade: await ledger.upsertTrade(await buildTrade(payload, newTradeId())) }
}

export async function updateTrade(id: string, payload: TradePayload): Promise<{ trade: Trade }> {
  const existing = await ledger.getTrade(id)
  if (!existing) throw new Error(`未找到流水 ${id}`)
  const next = await buildTrade(payload, id)
  // 编辑可能把这笔流水挪到另一只基金 —— 旧分片里的那份要删掉
  if (existing.fundCode !== next.fundCode) await ledger.deleteTrade(id, existing.fundCode)
  return { trade: await ledger.upsertTrade(next) }
}

export async function deleteTrade(
  id: string,
  fundCode?: string,
): Promise<{ deleted: boolean; id: string }> {
  if (!(await ledger.deleteTrade(id, fundCode))) throw new Error(`未找到流水 ${id}`)
  return { deleted: true, id }
}

/* ============================================================
   设置
   ============================================================ */

export function getSettings(): Promise<AppSettings> {
  return ledger.getSettings()
}

export function putSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return ledger.putSettings(patch)
}
