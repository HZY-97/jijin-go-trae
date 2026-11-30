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
  for (const record of validFunds) await ledger.upsertFundRecord(record)
  for (const trade of validTrades) await ledger.upsertTrade(trade)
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

type Quotes = Map<string, eastmoney.BasicInfo>
type Histories = Map<string, NavPoint[]>

async function fetchQuotes(codes: string[], force: boolean): Promise<Quotes> {
  const quotes: Quotes = new Map()
  const results = await Promise.all(codes.map((c) => eastmoney.fetchBasic(c, force)))
  results.forEach((r, i) => {
    if (r.data) quotes.set(codes[i], r.data)
  })
  return quotes
}

async function fetchNavHistories(codes: string[], force: boolean): Promise<{ histories: Histories; errors: string[] }> {
  const histories: Histories = new Map()
  const errors: string[] = []
  const results = await Promise.all(codes.map((c) => eastmoney.fetchNavHistory(c, force)))
  results.forEach((r, i) => {
    if (r.data) histories.set(codes[i], r.data)
    else if (r.error) errors.push(`${codes[i]} 历史净值获取失败：${r.error}`)
  })
  return { histories, errors }
}

/**
 * 隐性成本按日累计曲线。
 * - 申购费 / 赎回费：按费用实际发生日累加
 * - 持有费：按买入腿逐日计提，金额用当日净值估算
 */
export function buildCostCurve(
  records: FundRecord[],
  trades: Trade[],
  quotes: Quotes,
  histories: Histories,
  asOf: string,
  days = COST_CURVE_DAYS,
): { date: string; value: number }[] {
  const start = calc.addDays(asOf, -days)

  const navByDate = new Map<string, Map<string, number>>()
  for (const [code, points] of histories) {
    navByDate.set(code, new Map(points.map((p) => [p.date, p.nav])))
  }

  const buysByCode = new Map<string, Trade[]>()
  for (const trade of trades) {
    if (trade.side !== 'buy') continue
    const list = buysByCode.get(trade.fundCode) ?? []
    list.push(trade)
    buysByCode.set(trade.fundCode, list)
  }
  const feeByCode = new Map(records.map((r) => [r.fund.code, r.fee]))

  const curve: { date: string; value: number }[] = []
  for (let offset = 0; offset <= days; offset++) {
    const day = calc.addDays(start, offset)
    let total = 0

    for (const trade of trades) {
      if (trade.date <= day) total += trade.fee
    }

    for (const [code, legs] of buysByCode) {
      const rate = feeByCode.get(code)?.dailyHoldRate ?? 0
      if (!rate) continue
      const nav = navByDate.get(code)?.get(day) ?? quotes.get(code)?.nav
      if (nav == null) continue
      for (const leg of legs) {
        if (leg.date > day) continue
        const held = calc.daysBetween(leg.date, day)
        if (held <= 0) continue
        total += calc.dailyHoldFee(leg.shares * nav, rate, held)
      }
    }

    curve.push({ date: day, value: calc.round2(total) })
  }
  return curve
}

/** 一次拿全：持仓 / 流水 / 做T配对 / 大盘 / 汇总 / 成本曲线 */
export async function getPortfolio(options?: { refresh?: boolean }): Promise<PortfolioResponse> {
  const force = options?.refresh ?? false
  const asOf = calc.today()
  const warnings: string[] = []
  let degraded = false

  const [records, trades, settings] = await Promise.all([
    ledger.listFundRecords(),
    ledger.listTrades(),
    ledger.getSettings(),
  ])

  const codes = records.map((r) => r.fund.code)
  const quotes = await fetchQuotes(codes, force)
  for (const code of codes) {
    if (!quotes.has(code)) {
      degraded = true
      warnings.push(`${code} 最新净值获取失败，持仓按最后已知数据估算`)
    }
  }

  const { pairs } = calc.pairTrades(trades, { maxGapDays: settings.pairMaxGapDays })

  const holdings = records.flatMap((record) => {
    const quote = quotes.get(record.fund.code)
    const holding = calc.deriveHolding(
      record.fund,
      record.fee,
      trades,
      quote?.nav ?? 0,
      quote?.navDate ?? '',
      null,
      null,
      null,
      pairs,
      asOf,
      quote?.changePct ?? null,
    )
    return holding.shares > 0 ? [holding] : []
  })

  const market = await sina.fetchIndices(force)
  if (market.stale) warnings.push(`大盘指数使用缓存数据：${market.error}`)
  else if (market.error) {
    degraded = true
    warnings.push(`大盘指数获取失败：${market.error}`)
  }

  const { histories, errors } = await fetchNavHistories(codes, force)
  warnings.push(...errors)
  if (errors.length) degraded = true

  const source = degraded ? 'degraded' : market.stale ? 'stale' : 'live'

  return {
    asOf,
    holdings,
    trades,
    pairs,
    market: market.data,
    summary: calc.summarize(holdings),
    costCurve: buildCostCurve(records, trades, quotes, histories, asOf),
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
  const trades = (await ledger.listTrades()).filter((t) => t.fundCode === code)
  for (const trade of trades) await ledger.deleteTrade(trade.id)
  return { removed, removedTrades: trades.length }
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
}

export async function listTrades(fundCode?: string): Promise<{ trades: Trade[] }> {
  let trades = await ledger.listTrades()
  if (fundCode) trades = trades.filter((t) => t.fundCode === fundCode)
  trades.sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)))
  return { trades }
}

function firstBuyDate(trades: Trade[], fundCode: string): string | null {
  const dates = trades.filter((t) => t.fundCode === fundCode && t.side === 'buy').map((t) => t.date)
  return dates.length ? dates.reduce((min, d) => (d < min ? d : min)) : null
}

async function autoFeeRate(payload: TradePayload, feeProfile: FeeProfile | null): Promise<number> {
  if (!feeProfile) return 0
  if (payload.side === 'buy') return feeProfile.subscribeRate
  const firstBuy = firstBuyDate(await ledger.listTrades(), payload.fundCode) ?? payload.date
  const tier = calc.matchRedeemTier(feeProfile.redeemTiers, Math.max(0, calc.daysBetween(firstBuy, payload.date)))
  return tier?.rate ?? 0
}

async function buildTrade(payload: TradePayload, tradeId: string): Promise<Trade> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) throw new Error('日期格式应为 YYYY-MM-DD')
  if (!(payload.shares > 0)) throw new Error('份额必须大于 0')
  if (!(payload.nav >= 0)) throw new Error('净值不能为负')

  const record = await ledger.getFundRecord(payload.fundCode)
  const amount = calc.round2(payload.amount ?? payload.shares * payload.nav)
  const feeRate = payload.feeRate ?? (await autoFeeRate(payload, record?.fee ?? null))
  const fee = calc.round2(payload.fee ?? amount * (feeRate / 100))

  const trade: Trade = {
    id: tradeId,
    fundCode: payload.fundCode,
    date: payload.date,
    side: payload.side,
    shares: payload.shares,
    nav: payload.nav,
    amount,
    feeRate,
    fee,
  }
  if (payload.note) trade.note = payload.note
  return trade
}

function newTradeId(): string {
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`
  return 't' + uuid.replace(/-/g, '').slice(0, 12)
}

export async function createTrade(payload: TradePayload): Promise<{ trade: Trade }> {
  return { trade: await ledger.upsertTrade(await buildTrade(payload, newTradeId())) }
}

export async function updateTrade(id: string, payload: TradePayload): Promise<{ trade: Trade }> {
  if (!(await ledger.getTrade(id))) throw new Error(`未找到流水 ${id}`)
  return { trade: await ledger.upsertTrade(await buildTrade(payload, id)) }
}

export async function deleteTrade(id: string): Promise<{ deleted: boolean; id: string }> {
  if (!(await ledger.deleteTrade(id))) throw new Error(`未找到流水 ${id}`)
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
