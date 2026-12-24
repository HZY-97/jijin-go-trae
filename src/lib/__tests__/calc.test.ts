import { describe, expect, it } from 'vitest'
import * as calc from '../calc'
import type { FeeProfile, Fund, RedeemTier, Trade } from '../../types'

/* ============================================================
   测试夹具
   ============================================================ */

const fund: Fund = { code: 'X', name: '测试基金', category: '混合型', company: '测试' }

const tiers: RedeemTier[] = [
  { minDays: 0, maxDays: 6, rate: 1.5 },
  { minDays: 7, maxDays: 364, rate: 0.5 },
  { minDays: 365, maxDays: null, rate: 0 },
]

const feeProfile = (over: Partial<FeeProfile> = {}): FeeProfile => ({
  subscribeRate: 1.5,
  dailyHoldRate: 1.2,
  redeemTiers: tiers,
  minSubscribe: 10,
  ...over,
})

const tr = (
  id: string,
  date: string,
  side: 'buy' | 'sell',
  shares: number,
  nav: number,
  over: Partial<Trade> = {},
): Trade => ({
  id,
  fundCode: 'X',
  date,
  side,
  shares,
  nav,
  amount: shares * nav,
  feeRate: 0,
  fee: 0,
  ...over,
})

/* ============================================================
   日期工具
   ============================================================ */

describe('日期工具', () => {
  it('parseDate 解析 YYYY-MM-DD 为本地时间', () => {
    const d = calc.parseDate('2026-12-03')
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(3)
  })

  it('formatDate 补零', () => {
    expect(calc.formatDate(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(calc.formatDate(new Date(2026, 11, 25))).toBe('2026-12-25')
  })

  it('addDays 跨月跨年', () => {
    expect(calc.addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(calc.addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(calc.addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(calc.addDays('2028-03-01', -1)).toBe('2028-02-29') // 闰年
  })

  it('addDays 加 0 不变', () => {
    expect(calc.addDays('2026-06-15', 0)).toBe('2026-06-15')
  })

  it('daysBetween 双向计算', () => {
    expect(calc.daysBetween('2026-01-01', '2026-01-11')).toBe(10)
    expect(calc.daysBetween('2026-01-11', '2026-01-01')).toBe(-10)
    expect(calc.daysBetween('2026-01-01', '2026-01-01')).toBe(0)
  })

  it('daysBetween 跨夏令时不被取整误差影响', () => {
    // 欧洲夏令时切换日附近
    expect(calc.daysBetween('2026-03-25', '2026-04-01')).toBe(7)
  })

  it('today 返回 YYYY-MM-DD', () => {
    expect(calc.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

/* ============================================================
   费率
   ============================================================ */

describe('matchRedeemTier', () => {
  it('命中各档位（含边界）', () => {
    expect(calc.matchRedeemTier(tiers, 0)?.rate).toBe(1.5)
    expect(calc.matchRedeemTier(tiers, 6)?.rate).toBe(1.5)
    expect(calc.matchRedeemTier(tiers, 7)?.rate).toBe(0.5)
    expect(calc.matchRedeemTier(tiers, 364)?.rate).toBe(0.5)
    expect(calc.matchRedeemTier(tiers, 365)?.rate).toBe(0)
    expect(calc.matchRedeemTier(tiers, 5000)?.rate).toBe(0)
  })

  it('档位有空隙时返回 null', () => {
    const gapped: RedeemTier[] = [
      { minDays: 0, maxDays: 6, rate: 1.5 },
      { minDays: 30, maxDays: null, rate: 0 },
    ]
    expect(calc.matchRedeemTier(gapped, 10)).toBeNull()
    expect(calc.matchRedeemTier(gapped, 29)).toBeNull()
  })

  it('空档位返回 null', () => {
    expect(calc.matchRedeemTier([], 10)).toBeNull()
  })
})

describe('nextTier', () => {
  it('找到下一个更便宜的档位并给出天数', () => {
    expect(calc.nextTier(tiers, 0)).toEqual({ tier: tiers[1], inDays: 7 })
    expect(calc.nextTier(tiers, 10)).toEqual({ tier: tiers[2], inDays: 355 })
  })

  it('已在最低档时返回 null', () => {
    expect(calc.nextTier(tiers, 400)).toBeNull()
    expect(calc.nextTier(tiers, 10000)).toBeNull()
  })

  it('下一档不比当前便宜时不算', () => {
    const rising: RedeemTier[] = [
      { minDays: 0, maxDays: null, rate: 0 },
      { minDays: 30, maxDays: null, rate: 0.5 },
    ]
    expect(calc.nextTier(rising, 0)).toBeNull()
  })
})

describe('费用计算', () => {
  it('subscribeFee 按百分比', () => {
    expect(calc.subscribeFee(1000, 1.5)).toBe(15)
    expect(calc.subscribeFee(0, 1.5)).toBe(0)
  })

  it('redeemFee 无档位时为 0', () => {
    expect(calc.redeemFee(1000, tiers[0])).toBe(15)
    expect(calc.redeemFee(1000, null)).toBe(0)
  })

  it('dailyHoldFee 按日计提', () => {
    // 1000 元，年化 3.65% → 每天 0.1 元
    expect(calc.dailyHoldFee(1000, 3.65, 1)).toBe(0.1)
    expect(calc.dailyHoldFee(1000, 3.65, 30)).toBe(3)
    expect(calc.dailyHoldFee(1000, 0, 30)).toBe(0)
  })
})

describe('round2 / round4', () => {
  it('四舍五入到分', () => {
    expect(calc.round2(1.005)).toBe(1.01)
    expect(calc.round2(1.004)).toBe(1)
    expect(calc.round2(0)).toBe(0)
  })

  it('四舍五入到万分之一', () => {
    expect(calc.round4(1.00005)).toBe(1.0001)
    expect(calc.round4(2.00004)).toBe(2)
  })

  it('保留负号', () => {
    expect(calc.round2(-1.005)).toBe(-1)
    expect(calc.round4(-2.00005)).toBe(-2)
  })
})

/* ============================================================
   FIFO 批次推导
   ============================================================ */

describe('deriveLots', () => {
  it('买入成批，按买入日期排队', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('b', '2026-03-01', 'buy', 500, 2.0),
    ])
    expect(lots).toHaveLength(2)
    expect(lots[0].date).toBe('2026-01-01')
    expect(lots[0].shares).toBe(1000)
    expect(lots[0].cost).toBe(1000)
    expect(lots[1].shares).toBe(500)
  })

  it('买入费计入批次成本', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0, { fee: 15 }),
    ])
    expect(lots[0].cost).toBe(1015)
    expect(lots[0].fee).toBe(15)
  })

  it('卖出从队首扣减', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('b', '2026-03-01', 'buy', 500, 2.0),
      tr('s', '2026-04-01', 'sell', 600, 2.5),
    ])
    expect(lots[0].shares).toBe(400)
    expect(lots[1].shares).toBe(500)
    expect(lots[0].closedAt).toBeNull()
  })

  it('批次被清空后记录 closedAt 并清零成本', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('s', '2026-04-01', 'sell', 1000, 2.5),
    ])
    expect(lots[0].shares).toBe(0)
    expect(lots[0].cost).toBe(0)
    expect(lots[0].closedAt).toBe('2026-04-01')
  })

  it('存活区间按份额数切分', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('s', '2026-04-01', 'sell', 400, 2.5),
    ])
    expect(lots[0].segments).toEqual([
      { shares: 1000, from: '2026-01-01', to: '2026-04-01' },
      { shares: 600, from: '2026-04-01', to: null },
    ])
  })

  it('已卖出份额累计「份额 × 天数」', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('s', '2026-01-11', 'sell', 400, 2.5),
    ])
    // 400 份 × 10 天
    expect(lots[0].soldShareDays).toBe(4000)
  })

  it('卖出命中的批次段记录来源交易与持有天数', () => {
    const { slices } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('b', '2026-03-01', 'buy', 500, 2.0),
      tr('s', '2026-04-01', 'sell', 1200, 2.5),
    ])
    expect(slices).toHaveLength(2)
    expect(slices[0]).toMatchObject({ tradeId: 's', lotDate: '2026-01-01', shares: 1000, days: 90 })
    expect(slices[1]).toMatchObject({ tradeId: 's', lotDate: '2026-03-01', shares: 200, days: 31 })
  })

  it('同日多笔按输入顺序处理（先买后卖才可配）', () => {
    const { lots } = calc.deriveLots([
      tr('s', '2026-01-01', 'sell', 100, 1.0),
      tr('b', '2026-01-01', 'buy', 100, 1.0),
    ])
    expect(lots).toHaveLength(1)
    expect(lots[0].shares).toBe(100) // 卖出先发生，没有可赎回的份额
  })
})

describe('lotSharesAt', () => {
  it('返回当天仍持有的份额', () => {
    const { lots } = calc.deriveLots([
      tr('a', '2026-01-01', 'buy', 1000, 1.0),
      tr('s', '2026-04-01', 'sell', 400, 2.5),
    ])
    expect(calc.lotSharesAt(lots[0], '2026-03-31')).toBe(1000)
    expect(calc.lotSharesAt(lots[0], '2026-04-01')).toBe(1000) // 当天赎回仍算存活
    expect(calc.lotSharesAt(lots[0], '2026-04-02')).toBe(600)
    expect(calc.lotSharesAt(lots[0], '2025-12-31')).toBe(0) // 买入之前
  })
})

/* ============================================================
   分段赎回费
   ============================================================ */

describe('redeemBreakdown', () => {
  it('单批次赎回', () => {
    const trades = [tr('a', '2024-01-01', 'buy', 10000, 1.0)]
    const r = calc.redeemBreakdown(trades, '2025-03-05', 5000, 1.5, tiers)
    expect(r.slices).toHaveLength(1)
    expect(r.slices[0]).toMatchObject({ shares: 5000, days: 429, rate: 0 })
    expect(r.totalFee).toBe(0)
    expect(r.weightedRate).toBe(0)
    expect(r.available).toBe(10000)
  })

  it('跨批次按各自持有天数分段', () => {
    const trades = [
      tr('a', '2024-01-01', 'buy', 10000, 1.0),
      tr('b', '2025-02-01', 'buy', 10000, 2.0),
    ]
    const r = calc.redeemBreakdown(trades, '2025-03-05', 15000, 1.5, tiers)
    expect(r.slices).toHaveLength(2)
    expect(r.slices[0]).toMatchObject({ lotDate: '2024-01-01', shares: 10000, days: 429, rate: 0 })
    expect(r.slices[1]).toMatchObject({ lotDate: '2025-02-01', shares: 5000, days: 32, rate: 0.5 })
    // 5000 × 1.5 × 0.5% = 37.5
    expect(r.totalFee).toBe(37.5)
    expect(r.weightedRate).toBeCloseTo(0.1667, 4)
  })

  it('卖出日之后买入的批次不参与', () => {
    const trades = [
      tr('a', '2024-01-01', 'buy', 10000, 1.0),
      tr('b', '2025-03-10', 'buy', 10000, 2.0),
    ]
    const r = calc.redeemBreakdown(trades, '2025-03-05', 5000, 1.5, tiers)
    expect(r.slices).toHaveLength(1)
    expect(r.slices[0].lotDate).toBe('2024-01-01')
    expect(r.available).toBe(10000)
  })

  it('可赎回份额不足时只拆到有货的批次', () => {
    const trades = [tr('a', '2024-01-01', 'buy', 1000, 1.0)]
    const r = calc.redeemBreakdown(trades, '2025-03-05', 5000, 1.5, tiers)
    expect(r.slices).toHaveLength(1)
    expect(r.slices[0].shares).toBe(1000)
    expect(r.available).toBe(1000)
  })

  it('excludeTradeId 排除待编辑的那笔（编辑场景）', () => {
    const trades = [
      tr('a', '2024-01-01', 'buy', 10000, 1.0),
      tr('s', '2025-01-01', 'sell', 1000, 1.2),
    ]
    const withTrade = calc.redeemBreakdown(trades, '2025-02-01', 500, 1.2, tiers)
    const without = calc.redeemBreakdown(trades, '2025-02-01', 500, 1.2, tiers, {
      excludeTradeId: 's',
    })
    // 排除后最早批次仍是 2024-01-01，但可赎回份额变多
    expect(without.available).toBe(10000)
    expect(withTrade.available).toBe(9000)
  })

  it('已清空的批次被跳过，继续用后面的批次', () => {
    const trades = [
      tr('a', '2024-01-01', 'buy', 1000, 1.0),
      tr('s', '2024-06-01', 'sell', 1000, 1.2), // 把第一批清空
      tr('b', '2025-02-01', 'buy', 5000, 1.5),
    ]
    const r = calc.redeemBreakdown(trades, '2025-03-05', 1000, 1.5, tiers)
    expect(r.slices).toHaveLength(1)
    expect(r.slices[0].lotDate).toBe('2025-02-01')
    expect(r.slices[0].days).toBe(32)
    expect(r.available).toBe(5000)
  })

  it('没有持仓时 available 为 0', () => {
    const r = calc.redeemBreakdown([], '2025-03-05', 100, 1.5, tiers)
    expect(r.available).toBe(0)
    expect(r.slices).toHaveLength(0)
    expect(r.totalFee).toBe(0)
  })
})

/* ============================================================
   持仓推导
   ============================================================ */

describe('deriveHolding', () => {
  const derive = (
    trades: Trade[],
    over: Partial<Parameters<typeof calc.deriveHolding>[1]> = {},
    asOf = '2026-01-01',
    nav = 1.0,
  ) =>
    calc.deriveHolding(
      fund,
      feeProfile(over),
      trades,
      nav,
      asOf,
      null,
      null,
      null,
      asOf,
      null,
    )

  it('无流水时持仓为空', () => {
    const h = derive([])
    expect(h.shares).toBe(0)
    expect(h.marketValue).toBe(0)
    expect(h.costPrice).toBe(0)
    expect(h.holdingDays).toBe(0)
    expect(h.lots).toHaveLength(0)
    // 零份额的持仓在 services.getPortfolio 里会被过滤掉，不会进 UI
    expect(h.holdingDays).toBe(0)
  })

  it('成本价按移动加权平均（买入累加份额与成本）', () => {
    const h = derive(
      [
        tr('a', '2025-01-01', 'buy', 10000, 1.0),
        tr('b', '2025-06-01', 'buy', 10000, 2.0),
      ],
      { dailyHoldRate: 0 },
      '2025-07-01',
      2.0,
    )
    expect(h.shares).toBe(20000)
    expect(h.costPrice).toBe(1.5)
    expect(h.rawCostPrice).toBe(1.5)
  })

  it('卖出按当时的整体均价扣成本，成本价不变', () => {
    const h = derive(
      [
        tr('a', '2026-01-01', 'buy', 10000, 3.0),
        tr('b', '2026-02-01', 'buy', 10000, 1.0),
        tr('s', '2026-03-01', 'sell', 10000, 2.0),
      ],
      { dailyHoldRate: 0 },
      '2026-03-01',
      2.0,
    )
    // 均价 (30000 + 10000) / 20000 = 2.0；卖出 10000 份按 2.0 扣成本
    expect(h.shares).toBe(10000)
    expect(h.costPrice).toBe(2)
    expect(h.realizedProfit).toBe(0)
    expect(h.profit).toBe(0)
  })

  it('原始成本价不含买入费', () => {
    const h = derive(
      [tr('a', '2025-01-01', 'buy', 10000, 1.0, { feeRate: 1.5, fee: 150 })],
      { dailyHoldRate: 0 },
      '2025-07-01',
      1.0,
    )
    expect(h.costPrice).toBe(1.015) // 含费
    expect(h.rawCostPrice).toBe(1) // 不含费
  })

  it('最老批次赎回完后持有天数顺延到下一批次', () => {
    const h = derive(
      [
        tr('a', '2024-01-01', 'buy', 10000, 1.0),
        tr('s', '2025-01-10', 'sell', 10000, 1.2),
        tr('b', '2025-02-01', 'buy', 10000, 1.1),
      ],
      { dailyHoldRate: 0 },
      '2025-03-01',
      1.15,
    )
    expect(h.holdingDays).toBe(28)
    expect(h.nextRedeemTier?.rate).toBe(0)
    expect(h.daysToNextTier).toBe(337)
  })

  it('最老批次未清空时以它为准', () => {
    const h = derive(
      [
        tr('a', '2024-01-01', 'buy', 10000, 1.0),
        tr('b', '2025-02-01', 'buy', 10000, 1.1),
      ],
      { dailyHoldRate: 0 },
      '2025-03-01',
      1.15,
    )
    expect(h.holdingDays).toBe(425)
  })

  it('持有费在份额赎回后停止计提', () => {
    const h = derive(
      [
        tr('a', '2026-01-01', 'buy', 10000, 1.0),
        tr('s', '2026-03-01', 'sell', 10000, 1.0),
      ],
      { dailyHoldRate: 1.2 },
      '2026-06-01',
      1.0,
    )
    // 份额只存活 59 天：10000 × 1.0 × 1.2% / 365 × 59 = 19.40
    expect(h.holdFeeAccrued).toBeCloseTo(19.4, 2)
    expect(h.shares).toBe(0)
  })

  it('持有费只算仍持有的那部分份额', () => {
    const h = derive(
      [
        tr('a', '2026-01-01', 'buy', 10000, 1.0),
        tr('s', '2026-03-01', 'sell', 5000, 1.0),
      ],
      { dailyHoldRate: 1.2 },
      '2026-06-01',
      1.0,
    )
    // 赎回的 5000 份存活 59 天，留下的 5000 份存活 151 天
    const sold = 5000 * 1.0 * 0.012 / 365 * 59
    const kept = 5000 * 1.0 * 0.012 / 365 * 151
    expect(h.holdFeeAccrued).toBeCloseTo(sold + kept, 2)
  })

  it('已实现盈亏 = 卖出净额 − 卖出时均价 × 份额 − 已卖出份额的持有费', () => {
    const h = derive(
      [
        tr('a', '2025-01-01', 'buy', 10000, 1.0),
        tr('b', '2025-06-01', 'buy', 10000, 2.0),
        tr('s', '2025-07-01', 'sell', 10000, 2.5),
        tr('c', '2025-07-05', 'buy', 10000, 2.0),
      ],
      { dailyHoldRate: 0 },
      '2025-07-05',
      2.0,
    )
    // 卖出时均价 1.5：25000 − 15000 = 10000 落袋
    expect(h.realizedProfit).toBe(10000)
    // 剩下 20000 份成本 35000，市值 40000
    expect(h.costPrice).toBe(1.75)
    expect(h.profit).toBe(5000)
    expect(h.profit + h.realizedProfit).toBe(15000)
  })

  it('恒等式：持仓盈亏 + 已实现 = 市值 + 净现金流 − 持有费', () => {
    const trades = [
      tr('a', '2025-01-01', 'buy', 10000, 1.0),
      tr('b', '2025-03-01', 'sell', 3000, 1.2),
      tr('c', '2025-06-01', 'buy', 5000, 1.5),
      tr('d', '2025-07-01', 'sell', 4000, 1.8),
    ]
    const h = derive(trades, { dailyHoldRate: 1.2 }, '2025-08-01', 1.7)
    const cashFlow = -10000 + 3000 * 1.2 - 5000 * 1.5 + 4000 * 1.8
    expect(h.profit + h.realizedProfit).toBeCloseTo(h.marketValue + cashFlow - h.holdFeeAccrued, 2)
  })

  it('批次明细只列仍持有的批次，并按买入日期排序', () => {
    const h = derive(
      [
        tr('a', '2025-01-01', 'buy', 10000, 1.0),
        tr('b', '2025-06-01', 'buy', 10000, 2.0),
        tr('s', '2025-07-01', 'sell', 10000, 2.5),
      ],
      { dailyHoldRate: 0 },
      '2025-07-05',
      2.0,
    )
    expect(h.lots).toHaveLength(1)
    expect(h.lots[0].date).toBe('2025-06-01')
    expect(h.lots[0].shares).toBe(10000)
    expect(h.lots[0].originalShares).toBe(10000)
  })

  it('批次明细给出各自的赎回费率', () => {
    const h = derive(
      [
        tr('a', '2025-01-01', 'buy', 10000, 1.0),
        tr('b', '2025-12-25', 'buy', 10000, 2.0),
      ],
      { dailyHoldRate: 0 },
      '2026-01-01',
      2.0,
    )
    expect(h.lots[0].redeemRate).toBe(0) // 365 天 → 0% 档
    expect(h.lots[1].redeemRate).toBe(0.5) // 7 天 → 0.5% 档
  })

  it('总盈亏 = 持仓盈亏 + 已实现盈亏，已含持有期间计提的持有费', () => {
    const trades = [
      tr('a', '2025-01-01', 'buy', 10000, 1.0, { feeRate: 1.5, fee: 150 }),
      tr('b', '2025-06-01', 'buy', 10000, 2.0),
      tr('s', '2025-07-01', 'sell', 10000, 2.5, { feeRate: 0.5, fee: 125 }),
    ]
    const h = derive(trades, { dailyHoldRate: 1.2 }, '2025-07-05', 2.0)
    expect(h.totalProfit).toBeCloseTo(h.profit + h.realizedProfit, 2)
    // 券商口径（市值 20000 + 卖出净额 24875 − 买入成本 30150 = 14725）不含持有费，
    // 总盈亏比它少一个累计持有费
    expect(14725 - h.totalProfit).toBeCloseTo(h.holdFeeAccrued, 2)
  })

  it('隐性成本 = 申购费 + 赎回费 + 持有费', () => {
    const h = derive(
      [
        tr('a', '2026-01-01', 'buy', 10000, 1.0, { feeRate: 1.5, fee: 150 }),
        tr('s', '2026-02-01', 'sell', 5000, 1.0, { feeRate: 1.5, fee: 75 }),
      ],
      { dailyHoldRate: 1.2 },
      '2026-03-01',
      1.0,
    )
    expect(h.subscribeFeePaid).toBe(150)
    expect(h.redeemFeePaid).toBe(75)
    expect(h.hiddenCost).toBeCloseTo(150 + 75 + h.holdFeeAccrued, 2)
    expect(h.hiddenCostRate).toBeCloseTo((h.hiddenCost / 10000) * 100, 2)
  })

  it('透传当日涨跌幅', () => {
    const h = calc.deriveHolding(
      fund, feeProfile(), [], 1.0, '2026-01-01',
      null, null, null, '2026-01-01', 1.23,
    )
    expect(h.dayChangePct).toBe(1.23)
  })

  /* ---------- 待确认买入（净值未公布，份额为 0） ---------- */

  it('待确认买入不产生批次，也不计入持仓', () => {
    const pending: Trade = {
      id: 'p',
      fundCode: 'X',
      date: '2026-01-01',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 9988.02,
      feeRate: 0.12,
      fee: 11.98,
      pending: true,
    }
    const h = derive([pending], {}, '2026-02-01', 1.0)
    expect(h.shares).toBe(0)
    expect(h.marketValue).toBe(0)
    expect(h.costPrice).toBe(0)
    expect(h.lots).toHaveLength(0)
    // 费用已经发生，仍要记进隐性成本
    expect(h.subscribeFeePaid).toBeCloseTo(11.98, 2)
    expect(h.holdFeeAccrued).toBe(0)
  })

  it('待确认买入不影响已结算批次的成本与盈亏', () => {
    const settled = tr('a', '2026-01-01', 'buy', 1000, 1.0)
    const pending: Trade = {
      id: 'p',
      fundCode: 'X',
      date: '2026-01-15',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 500,
      feeRate: 0.12,
      fee: 0.6,
      pending: true,
    }
    const withPending = derive([settled, pending], {}, '2026-02-01', 1.2)
    const without = derive([settled], {}, '2026-02-01', 1.2)
    expect(withPending.shares).toBe(without.shares)
    expect(withPending.costPrice).toBe(without.costPrice)
    expect(withPending.profit).toBeCloseTo(without.profit, 6)
    expect(withPending.marketValue).toBe(without.marketValue)
  })

  it('待确认买入不提供可赎回份额', () => {
    const pending: Trade = {
      id: 'p',
      fundCode: 'X',
      date: '2026-01-01',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 1000,
      feeRate: 0.12,
      fee: 1.2,
      pending: true,
    }
    const r = calc.redeemBreakdown([pending], '2026-02-01', 100, 1.0, [
      { minDays: 0, maxDays: null, rate: 0.5 },
    ])
    expect(r.available).toBe(0)
  })

  /* ---------- 待确认卖出（净值未公布，金额未知） ---------- */

  const pendingSell: Trade = {
    id: 'ps',
    fundCode: 'X',
    date: '2026-02-01',
    side: 'sell',
    shares: 400,
    nav: 0,
    amount: 0,
    feeRate: 0.5,
    fee: 0,
    pending: true,
  }

  it('待确认卖出不消耗批次，持仓份额不变', () => {
    const buy = tr('a', '2026-01-01', 'buy', 1000, 1.0)
    const withPending = derive([buy, pendingSell], {}, '2026-02-10', 1.1)
    const without = derive([buy], {}, '2026-02-10', 1.1)
    expect(withPending.shares).toBe(without.shares)
    expect(withPending.costPrice).toBe(without.costPrice)
    expect(withPending.profit).toBeCloseTo(without.profit, 6)
    expect(withPending.realizedProfit).toBe(without.realizedProfit)
  })

  it('待确认卖出不产生已实现盈亏', () => {
    const buy = tr('a', '2026-01-01', 'buy', 1000, 1.0)
    const h = derive([buy, pendingSell], {}, '2026-02-10', 1.1)
    // 只有已结算的卖出才算已实现盈亏，待确认的那笔还没定价
    expect(h.realizedProfit).toBe(0)
    expect(h.redeemFeePaid).toBe(0)
  })

  it('待确认卖出不占用可赎回份额', () => {
    const buy = tr('a', '2026-01-01', 'buy', 1000, 1.0)
    const tiers = [{ minDays: 0, maxDays: null, rate: 0.5 }]
    const r = calc.redeemBreakdown([buy, pendingSell], '2026-02-10', 100, 1.1, tiers)
    expect(r.available).toBe(1000)
  })
})

/* ============================================================
   成本变化曲线
   ============================================================ */

describe('buildCostHistory', () => {
  const history = (trades: Trade[]) => calc.buildCostHistory(fund, trades)

  it('无流水时没有点', () => {
    expect(history([])).toEqual([])
  })

  it('单笔买入给出含费与不含费成本价', () => {
    const [p] = history([tr('a', '2026-01-01', 'buy', 10000, 1.0, { feeRate: 1.5, fee: 150 })])
    expect(p).toMatchObject({
      tradeId: 'a',
      date: '2026-01-01',
      side: 'buy',
      nav: 1,
      shares: 10000,
      sharesAfter: 10000,
    })
    expect(p.costPrice).toBe(1.015)
    expect(p.rawCostPrice).toBe(1)
  })

  it('加仓拉低成本价', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('b', '2026-03-01', 'buy', 10000, 0.5),
    ])
    expect(pts.map((p) => p.costPrice)).toEqual([1, 0.75])
    expect(pts[1].sharesAfter).toBe(20000)
  })

  it('加仓抬高成本价', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('b', '2026-03-01', 'buy', 10000, 2.0),
    ])
    expect(pts.map((p) => p.costPrice)).toEqual([1, 1.5])
  })

  it('卖出按当时均价扣成本，剩余成本价不变', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('b', '2026-03-01', 'buy', 10000, 2.0),
      tr('s', '2026-04-01', 'sell', 10000, 2.5),
    ])
    // 均价 1.5，卖出 10000 份按 1.5 扣成本，剩下的仍是 1.5
    expect(pts.map((p) => p.costPrice)).toEqual([1, 1.5, 1.5])
    expect(pts[2].sharesAfter).toBe(10000)
  })

  it('清仓后成本价为 null', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('s', '2026-04-01', 'sell', 10000, 2.5),
    ])
    expect(pts[1].sharesAfter).toBe(0)
    expect(pts[1].costPrice).toBeNull()
    expect(pts[1].rawCostPrice).toBeNull()
  })

  it('清仓后再买入重新有成本价', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('s', '2026-04-01', 'sell', 10000, 2.5),
      tr('b', '2026-05-01', 'buy', 10000, 0.8),
    ])
    expect(pts.map((p) => p.costPrice)).toEqual([1, null, 0.8])
  })

  it('持有费不计入成本价', () => {
    const pts = history([
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
      tr('b', '2026-01-11', 'buy', 10000, 1.0),
    ])
    // 两笔都按 1.0 成交，持有费只在隐性成本里，不抬高成本价
    expect(pts.map((p) => p.costPrice)).toEqual([1, 1])
  })

  it('待确认的流水不进曲线', () => {
    const pending: Trade = {
      id: 'p',
      fundCode: 'X',
      date: '2026-01-15',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 500,
      feeRate: 0.12,
      fee: 0.6,
      pending: true,
    }
    const pts = history([tr('a', '2026-01-01', 'buy', 1000, 1.0), pending])
    expect(pts).toHaveLength(1)
    expect(pts[0].tradeId).toBe('a')
  })

  it('别的基金的流水不进曲线', () => {
    const other = { ...tr('o', '2026-01-01', 'buy', 1000, 1.0), fundCode: 'Y' }
    expect(history([other])).toEqual([])
  })

  it('乱序输入按日期排序', () => {
    const pts = history([
      tr('b', '2026-03-01', 'buy', 10000, 0.5),
      tr('a', '2026-01-01', 'buy', 10000, 1.0),
    ])
    expect(pts.map((p) => p.tradeId)).toEqual(['a', 'b'])
    expect(pts.map((p) => p.costPrice)).toEqual([1, 0.75])
  })

  it('同日多笔按录入顺序', () => {
    const pts = history([
      tr('b', '2026-01-01', 'buy', 10000, 1.0),
      tr('s', '2026-01-01', 'sell', 5000, 1.2),
    ])
    expect(pts.map((p) => p.tradeId)).toEqual(['b', 's'])
    expect(pts.map((p) => p.sharesAfter)).toEqual([10000, 5000])
    expect(pts[1].costPrice).toBe(1)
  })

  it('口径与 deriveHolding 一致', () => {
    const trades = [
      tr('a', '2026-01-01', 'buy', 10000, 1.0, { feeRate: 1.5, fee: 150 }),
      tr('b', '2026-03-01', 'buy', 10000, 2.0, { feeRate: 1.5, fee: 300 }),
      tr('s', '2026-04-01', 'sell', 6000, 2.5, { feeRate: 0.5, fee: 75 }),
    ]
    const fee = feeProfile({ dailyHoldRate: 0 })
    const pts = calc.buildCostHistory(fund, trades)
    const last = pts[pts.length - 1]
    const h = calc.deriveHolding(
      fund, fee, trades, 2.5, '2026-04-01', null, null, null, '2026-04-01',
    )
    expect(last.costPrice).toBe(h.costPrice)
    expect(last.rawCostPrice).toBe(h.rawCostPrice)
    expect(last.sharesAfter).toBe(h.shares)
  })

  it('今天与最后一笔操作的成本价一致（持有费不进成本价）', () => {
    const trades = [tr('a', '2026-01-01', 'buy', 10000, 1.0)]
    const fee = feeProfile({ dailyHoldRate: 1.2 })
    const [p] = calc.buildCostHistory(fund, trades)
    const now = calc.deriveHolding(
      fund, fee, trades, 1.0, '2026-07-01', null, null, null, '2026-07-01',
    )
    expect(p.costPrice).toBe(1)
    expect(now.costPrice).toBe(1)
    // 持有费照常计提，只是不进成本价
    expect(now.holdFeeAccrued).toBeGreaterThan(0)
  })
})

/* ============================================================
   组合汇总
   ============================================================ */

describe('summarize', () => {
  const mk = (over: Partial<import('../../types').Holding>) =>
    ({
      fund,
      fee: feeProfile(),
      shares: 10000,
      costPrice: 1,
      rawCostPrice: 1,
      nav: 1,
      navDate: '2026-01-01',
      estimateNav: null,
      estimateChange: null,
      estimateTime: null,
      marketValue: 10000,
      profit: 1000,
      profitRate: 10,
      realizedProfit: 500,
      lots: [],
      subscribeFeePaid: 10,
      redeemFeePaid: 20,
      holdFeeAccrued: 30,
      hiddenCost: 60,
      hiddenCostRate: 0.6,
      holdingDays: 100,
      nextRedeemTier: null,
      daysToNextTier: null,
      ...over,
    }) as import('../../types').Holding

  it('空组合汇总为零', () => {
    const s = calc.summarize([])
    expect(s.marketValue).toBe(0)
    expect(s.profit).toBe(0)
    expect(s.profitRate).toBe(0)
    expect(s.realizedProfit).toBe(0)
    expect(s.totalProfit).toBe(0)
    expect(s.positionCount).toBe(0)
  })

  it('汇总市值 / 成本 / 盈亏', () => {
    const s = calc.summarize([mk({}), mk({ marketValue: 5000, profit: -500, realizedProfit: 0 })])
    expect(s.marketValue).toBe(15000)
    expect(s.costAmount).toBe(14500) // (10000-1000) + (5000+500)
    expect(s.profit).toBe(500)
    expect(s.realizedProfit).toBe(500)
    expect(s.totalProfit).toBe(1000)
    expect(s.positionCount).toBe(2)
  })

  it('待建仓的基金（份额 0）不计入持仓数', () => {
    const s = calc.summarize([mk({}), mk({ shares: 0, marketValue: 0, profit: 0 })])
    expect(s.positionCount).toBe(1)
  })

  it('隐性成本分项汇总', () => {
    const s = calc.summarize([mk({}), mk({})])
    expect(s.subscribeFeePaid).toBe(20)
    expect(s.redeemFeePaid).toBe(40)
    expect(s.holdFeeAccrued).toBe(60)
    expect(s.hiddenCost).toBe(120)
  })

  it('当日盈亏优先用盘中估算，其次用已公布日涨跌幅', () => {
    const withEstimate = calc.summarize([
      mk({ estimateChange: 2, dayChangePct: 1 }),
    ])
    expect(withEstimate.dayProfit).toBe(200)
    expect(withEstimate.dayProfitRate).toBe(2)

    const withDayPct = calc.summarize([mk({ estimateChange: null, dayChangePct: 1 })])
    expect(withDayPct.dayProfit).toBe(100)

    const without = calc.summarize([mk({ estimateChange: null })])
    expect(without.dayProfit).toBe(0)
  })
})
