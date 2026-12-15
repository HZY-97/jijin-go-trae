import type {
  CostPoint,
  FeeProfile,
  Fund,
  Holding,
  LotView,
  PortfolioSummary,
  RedeemSlice,
  RedeemTier,
  Trade,
} from '../types'

export type { PortfolioSummary }

/* ============================================================
   日期工具
   ============================================================ */

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function formatDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s)
  d.setDate(d.getDate() + n)
  return formatDate(d)
}

export function daysBetween(from: string, to: string): number {
  const ms = parseDate(to).getTime() - parseDate(from).getTime()
  return Math.round(ms / 86400000)
}

/** 今天（可用参数覆盖，便于测试与演示） */
export function today(): string {
  return formatDate(new Date())
}

/* ============================================================
   费率计算
   ============================================================ */

/** 按持有天数匹配赎回费率档位 */
export function matchRedeemTier(tiers: RedeemTier[], days: number): RedeemTier | null {
  for (const t of tiers) {
    if (days >= t.minDays && (t.maxDays === null || days <= t.maxDays)) return t
  }
  return null
}

/** 找出下一个更有利的费率档位（天数为 0 的档位通常费率更低） */
export function nextTier(
  tiers: RedeemTier[],
  days: number,
): { tier: RedeemTier; inDays: number } | null {
  const candidates = tiers
    .filter((t) => t.minDays > days && t.rate < (matchRedeemTier(tiers, days)?.rate ?? Infinity))
    .sort((a, b) => a.minDays - b.minDays)
  if (!candidates.length) return null
  return { tier: candidates[0], inDays: candidates[0].minDays - days }
}

/** 买入费用 */
export function subscribeFee(amount: number, rate: number): number {
  return round2(amount * (rate / 100))
}

/** 卖出费用 */
export function redeemFee(amount: number, tier: RedeemTier | null): number {
  if (!tier) return 0
  return round2(amount * (tier.rate / 100))
}

/** 每日持有费（按份额 × 净值 × 年化费率 / 365） */
export function dailyHoldFee(
  marketValue: number,
  annualRate: number,
  days = 1,
): number {
  return round2((marketValue * (annualRate / 100)) / 365 * days)
}

/* ============================================================
   数值工具
   ============================================================ */

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000
}

/* ============================================================
   FIFO 批次模型

   做 T 遵循先进先出 —— 最早买入的份额优先被赎回。于是：
   - 一笔卖出可能横跨多个批次，每段按各自批次的持有天数匹配赎回费率档位；
   - 卖出扣减的成本是命中批次自己的成本，不是移动加权平均；
   - 最老批次被赎回完后，持仓的持有天数基准自动顺延到下一批次。
   ============================================================ */

const EPS = 1e-9

/** 批次存续段：某个时间区间内存活的份额数 */
interface LotSegment {
  shares: number
  from: string
  to: string | null
}

/** 持仓批次：一次买入形成的份额批次 */
export interface Lot {
  /** 来源交易 id */
  tradeId: string
  /** 买入日期 */
  date: string
  /** 原始买入份额 */
  originalShares: number
  /** 剩余份额 */
  shares: number
  /** 剩余购入成本（买入金额 + 买入费） */
  cost: number
  /** 剩余买入费 */
  fee: number
  /** 批次被清空的日期；null = 仍在持有 */
  closedAt: string | null
  /** 份额存活区间：各区间内存活的份额数 */
  segments: LotSegment[]
  /** 已卖出份额累计的「份额 × 天数」 */
  soldShareDays: number
}

/** 批次分段（带来源卖出 id） */
export interface LotSlice extends RedeemSlice {
  /** 命中的卖出交易 id */
  tradeId: string
}

/**
 * 按 FIFO 推导批次：买入成批，卖出从队首扣减。
 * 返回所有批次（含已清空的）与每笔卖出命中的批次段。
 */
export function deriveLots(trades: Trade[]): { lots: Lot[]; slices: LotSlice[] } {
  const sorted = [...trades].sort(
    (a, b) => parseDate(a.date).getTime() - parseDate(b.date).getTime(),
  )

  const lots: Lot[] = []
  const slices: LotSlice[] = []
  let head = 0

  for (const t of sorted) {
    // 待确认的流水不参与批次推导 —— 它的净值还没公布，
    // 金额与成本都算不准，混进 FIFO 会把批次成本和已实现盈亏带偏。
    if (t.pending) continue

    if (t.side === 'buy') {
      lots.push({
        tradeId: t.id,
        date: t.date,
        originalShares: t.shares,
        shares: t.shares,
        cost: t.amount + t.fee,
        fee: t.fee,
        closedAt: null,
        segments: [{ shares: t.shares, from: t.date, to: null }],
        soldShareDays: 0,
      })
      continue
    }

    let left = t.shares
    while (left > EPS && head < lots.length) {
      const lot = lots[head]
      if (lot.shares <= EPS) {
        lot.closedAt = lot.closedAt ?? t.date
        head++
        continue
      }

      const take = Math.min(left, lot.shares)
      const unitCost = lot.cost / lot.shares
      const unitFee = lot.fee / lot.shares
      const cost = unitCost * take

      lot.cost -= cost
      lot.fee -= unitFee * take
      lot.shares -= take
      left -= take

      // 存活区间：卖出前 alive 份存活至卖出日，之后剩 alive - take 份
      const alive = lot.segments[lot.segments.length - 1]
      alive.to = t.date
      lot.segments.push({ shares: alive.shares - take, from: t.date, to: null })

      // 同一批次内所有份额同日买入，被赎回的部分自买入日起算持有天数
      const days = Math.max(0, daysBetween(lot.date, t.date))
      lot.soldShareDays += take * days

      slices.push({
        tradeId: t.id,
        lotDate: lot.date,
        shares: take,
        days,
        rate: 0,
        amount: take * t.nav,
        fee: 0,
        cost,
      })

      if (lot.shares <= EPS) {
        lot.shares = 0
        lot.cost = 0
        lot.fee = 0
        lot.closedAt = t.date
        head++
      }
    }
  }

  return { lots, slices }
}

/** 批次累计的「份额 × 天数」（截至 asOf） */
function lotShareDays(lot: Lot, asOf: string): number {
  let total = 0
  for (const seg of lot.segments) {
    const end = seg.to ?? asOf
    const days = Math.max(0, daysBetween(seg.from, end))
    if (days > 0) total += seg.shares * days
  }
  return total
}

/** 某一天该批次仍持有的份额数（已赎回的部分不再计入） */
export function lotSharesAt(lot: Lot, day: string): number {
  for (const seg of lot.segments) {
    if (day < seg.from) continue
    if (seg.to === null || day <= seg.to) return seg.shares
  }
  return 0
}

/** 持有费：按「份额 × 天数 × 净值」计提 */
function holdFeeOf(shareDays: number, nav: number, annualRate: number): number {
  if (shareDays <= 0 || annualRate <= 0) return 0
  return (shareDays * nav * (annualRate / 100)) / 365
}

/**
 * 分段赎回费：卖出份额按 FIFO 拆到各批次，每段按自己批次的持有天数匹配赎回费率档位。
 *
 * 返回加权平均费率 —— 跨批次时单笔流水只能存一个费率，加权平均是券商口径的近似。
 */
export function redeemBreakdown(
  trades: Trade[],
  sellDate: string,
  shares: number,
  nav: number,
  tiers: RedeemTier[],
  options?: { excludeTradeId?: string },
): {
  slices: RedeemSlice[]
  totalFee: number
  weightedRate: number
  /** 卖出日当天可赎回的份额（不含本次卖出） */
  available: number
} {
  const usable = trades.filter(
    (t) => t.id !== options?.excludeTradeId && t.date <= sellDate,
  )
  const { lots } = deriveLots(usable)

  let available = 0
  for (const lot of lots) available += Math.max(0, lot.shares)

  const slices: RedeemSlice[] = []
  let left = shares
  let head = 0
  let totalAmount = 0
  let totalFee = 0

  while (left > EPS && head < lots.length) {
    const lot = lots[head]
    if (lot.shares <= EPS) {
      head++
      continue
    }
    const take = Math.min(left, lot.shares)
    const days = Math.max(0, daysBetween(lot.date, sellDate))
    const rate = matchRedeemTier(tiers, days)?.rate ?? 0
    const amount = take * nav
    const fee = round2((amount * rate) / 100)

    slices.push({ lotDate: lot.date, shares: take, days, rate, amount, fee, cost: 0 })
    totalAmount += amount
    totalFee += fee
    left -= take
    lot.shares -= take
    if (lot.shares <= EPS) head++
  }

  return {
    slices,
    totalFee: round2(totalFee),
    weightedRate: totalAmount > 0 ? round4((totalFee / totalAmount) * 100) : 0,
    available: round2(available),
  }
}
/* ============================================================
   持仓推导
   ============================================================ */

/**
 * 由交易流水 + 费率档案 + 最新净值推导持仓。
 *
 * 成本口径为纯 FIFO（批次成本扣减），不是移动加权平均：
 *   成本价 = (Σ 剩余批次 [购入成本 + 已计提持有费]) / 当前份额
 * 浮动盈亏 = 市值 − Σ 剩余批次成本
 * 已实现盈亏 = Σ 卖出 (净额 − 命中批次购入成本) − 已卖出份额的持有费
 */
export function deriveHolding(
  fund: Fund,
  fee: FeeProfile,
  trades: Trade[],
  nav: number,
  navDate: string,
  estimateNav: number | null,
  estimateChange: number | null,
  estimateTime: string | null,
  asOf: string = today(),
  dayChangePct: number | null = null,
): Holding {
  const mine = trades.filter((t) => t.fundCode === fund.code)
  const { lots, slices } = deriveLots(mine)

  let subscribeFeePaid = 0
  let redeemFeePaid = 0
  const sellTotals = new Map<string, { amount: number; net: number }>()
  for (const t of mine) {
    if (t.side === 'buy') {
      subscribeFeePaid += t.fee
    } else {
      redeemFeePaid += t.fee
      sellTotals.set(t.id, { amount: t.amount, net: t.amount - t.fee })
    }
  }

  let shares = 0
  let costAmount = 0 // 开放批次：购入成本 + 已计提持有费
  let rawCostAmount = 0 // 开放批次：购入成本（不含买入费）
  let holdFeeAccrued = 0 // 全部批次持有费合计
  let remainingHoldFee = 0 // 仍持有份额对应的持有费
  const lotViews: LotView[] = []

  for (const lot of lots) {
    const totalDays = lotShareDays(lot, asOf)
    holdFeeAccrued += holdFeeOf(totalDays, nav, fee.dailyHoldRate)
    if (lot.shares <= EPS) continue

    // 仍持有的份额只对未卖出的那部分计提
    const remainingDays = Math.max(0, totalDays - lot.soldShareDays)
    const remFee = holdFeeOf(remainingDays, nav, fee.dailyHoldRate)
    remainingHoldFee += remFee

    shares += lot.shares
    costAmount += lot.cost + remFee
    rawCostAmount += lot.cost - lot.fee

    const days = Math.max(0, daysBetween(lot.date, asOf))
    const next = nextTier(fee.redeemTiers, days)
    lotViews.push({
      tradeId: lot.tradeId,
      date: lot.date,
      originalShares: lot.originalShares,
      shares: round2(lot.shares),
      cost: round2(lot.cost + remFee),
      costPrice: lot.shares > 0 ? round4((lot.cost + remFee) / lot.shares) : 0,
      holdingDays: days,
      redeemRate: matchRedeemTier(fee.redeemTiers, days)?.rate ?? 0,
      nextRedeemTier: next?.tier ?? null,
      daysToNextTier: next?.inDays ?? null,
    })
  }

  // 已实现盈亏：卖出的净额减去命中的批次成本，再扣掉已卖出份额的持有费
  let realizedGross = 0
  for (const s of slices) {
    const totals = sellTotals.get(s.tradeId)
    if (!totals) continue
    const ratio = totals.amount > 0 ? s.amount / totals.amount : 0
    realizedGross += totals.net * ratio - s.cost
  }
  const realizedHoldFee = Math.max(0, holdFeeAccrued - remainingHoldFee)

  const marketValue = round2(shares * nav)
  const rawCostPrice = shares > 0 ? round4(rawCostAmount / shares) : 0
  const costPrice = shares > 0 ? round4(costAmount / shares) : 0

  const profit = round2(marketValue - costAmount)
  const profitRate = costAmount > 0 ? round2((profit / costAmount) * 100) : 0
  const realizedProfit = round2(realizedGross - realizedHoldFee)

  const hiddenCost = round2(subscribeFeePaid + redeemFeePaid + holdFeeAccrued)
  const totalIn = mine
    .filter((t) => t.side === 'buy')
    .reduce((s, t) => s + t.amount, 0)
  const hiddenCostRate = totalIn > 0 ? round2((hiddenCost / totalIn) * 100) : 0

  // 持有天数以最老「仍在持有」的批次为准 —— 最老批次赎回完后自动顺延
  const oldest = lots.find((l) => l.shares > EPS)
  const holdingDays = oldest ? Math.max(0, daysBetween(oldest.date, asOf)) : 0
  const next = nextTier(fee.redeemTiers, holdingDays)

  return {
    fund,
    fee,
    shares: round2(shares),
    costPrice,
    rawCostPrice,
    nav,
    navDate,
    estimateNav,
    estimateChange,
    estimateTime,
    marketValue,
    profit,
    profitRate,
    realizedProfit,
    lots: lotViews,
    subscribeFeePaid: round2(subscribeFeePaid),
    redeemFeePaid: round2(redeemFeePaid),
    holdFeeAccrued: round2(holdFeeAccrued),
    hiddenCost,
    hiddenCostRate,
    holdingDays,
    nextRedeemTier: next?.tier ?? null,
    daysToNextTier: next?.inDays ?? null,
    ...(dayChangePct !== null ? { dayChangePct } : {}),
  }
}

/* ============================================================
   成本变化曲线
   ============================================================ */

/**
 * 每次操作之后的持仓成本 —— 成本变化曲线的点序列。
 *
 * 不另起一套成本口径：把「截至这一笔的流水」交给 deriveHolding，
 * 净值与 asOf 都取这一笔的日期，得到的就是当时那一刻的持仓。
 *
 * 待确认的流水不参与（净值未公布，份额算不准）；
 * 清仓后成本价没有意义，返回 null，图上留空断线而不是画到 0。
 */
export function buildCostHistory(
  fund: Fund,
  fee: FeeProfile,
  trades: Trade[],
): CostPoint[] {
  // 稳定排序：同日多笔保持录入顺序，与 deriveLots 的 FIFO 顺序一致
  const sorted = trades
    .filter((t) => t.fundCode === fund.code && !t.pending)
    .sort((a, b) => parseDate(a.date).getTime() - parseDate(b.date).getTime())

  const points: CostPoint[] = []
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i]
    const h = deriveHolding(
      fund,
      fee,
      sorted.slice(0, i + 1),
      t.nav,
      t.date,
      null,
      null,
      null,
      t.date,
    )
    points.push({
      tradeId: t.id,
      date: t.date,
      side: t.side,
      nav: t.nav,
      shares: t.shares,
      sharesAfter: h.shares,
      costPrice: h.shares > 0 ? h.costPrice : null,
      rawCostPrice: h.shares > 0 ? h.rawCostPrice : null,
    })
  }
  return points
}

/* ============================================================
   组合汇总
   ============================================================ */

export function summarize(holdings: Holding[]): PortfolioSummary {
  const marketValue = holdings.reduce((s, h) => s + h.marketValue, 0)
  const costAmount = holdings.reduce((s, h) => s + h.marketValue - h.profit, 0)
  const profit = holdings.reduce((s, h) => s + h.profit, 0)
  const realizedProfit = holdings.reduce((s, h) => s + h.realizedProfit, 0)

  const subscribeFeePaid = holdings.reduce((s, h) => s + h.subscribeFeePaid, 0)
  const redeemFeePaid = holdings.reduce((s, h) => s + h.redeemFeePaid, 0)
  const holdFeeAccrued = holdings.reduce((s, h) => s + h.holdFeeAccrued, 0)
  const hiddenCost = subscribeFeePaid + redeemFeePaid + holdFeeAccrued

  const totalIn = holdings.reduce(
    (s, h) => s + h.marketValue - h.profit,
    0,
  )

  // 当日盈亏：优先用盘中估算涨跌幅，没有则用已公布净值的日涨跌幅
  let dayProfit = 0
  for (const h of holdings) {
    const change = h.estimateChange ?? h.dayChangePct ?? null
    if (change === null) continue
    dayProfit += (h.marketValue * change) / 100
  }

  return {
    marketValue: round2(marketValue),
    costAmount: round2(costAmount),
    profit: round2(profit),
    profitRate: costAmount > 0 ? round2((profit / costAmount) * 100) : 0,
    realizedProfit: round2(realizedProfit),
    totalProfit: round2(profit + realizedProfit),
    hiddenCost: round2(hiddenCost),
    subscribeFeePaid: round2(subscribeFeePaid),
    redeemFeePaid: round2(redeemFeePaid),
    holdFeeAccrued: round2(holdFeeAccrued),
    hiddenCostRate: totalIn > 0 ? round2((hiddenCost / totalIn) * 100) : 0,
    dayProfit: round2(dayProfit),
    dayProfitRate: marketValue > 0 ? round2((dayProfit / marketValue) * 100) : 0,
    // 只数真正有份额的持仓；刚添加、还没建仓的基金（份额为 0）不算一只持仓
    positionCount: holdings.filter((h) => h.shares > 0).length,
  }
}
