import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 服务层：账本 CRUD + 组合聚合 + 导入导出。
 *
 * 网络层在 platform 处被替换成固定响应，所以这些用例跑的是
 * 「服务层 → 数据源 → 缓存 → 存储」的真实链路，只是不碰外网。
 */

const { store, getBytes } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  getBytes: vi.fn(),
}))

vi.mock('../platform', () => ({
  detectPlatform: () => 'node',
  getKv: async () => ({
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => {
      store.set(key, value)
    },
    describe: async () => '测试内存',
  }),
  getHttp: async () => ({ getBytes }),
}))

import * as api from '../services'
import * as ledger from '../ledger'
import * as calc from '../calc'
import type { FundRecord, NavPoint, Trade } from '../../types'

const enc = (s: string) => new TextEncoder().encode(s)

const BASIC = {
  Datas: {
    FCODE: '161725',
    SHORTNAME: '招商中证白酒指数(LOF)A',
    FTYPE: '指数型',
    JJGS: '招商基金',
    DWJZ: '0.5892',
    FSRQ: '2026-12-03',
    LJJZ: '2.1234',
    RZDF: '1.23',
    RATE: '0.12%',
    MINSG: '10',
  },
}

const BASIC2 = {
  Datas: {
    FCODE: '110022',
    SHORTNAME: '易方达消费行业股票',
    FTYPE: '股票型',
    JJGS: '易方达基金',
    DWJZ: '2.98',
    FSRQ: '2026-12-03',
    LJJZ: '5.1',
    RZDF: '-0.5',
    RATE: '0.15%',
    MINSG: '10',
  },
}

const EXPENSE = { Datas: { MGREXP: '1.00%', TRUSTEXP: '0.20%', SALESEXP: '0.00%' } }

const FEE_PAGE = `<html><body>
<table><tbody><tr><td class="th">申购起点</td><td>10.00元</td></tr></tbody></table>
<table><tbody><tr><td class="th">管理费率</td><td>1.00%（每年）</td>
<td class="th">托管费率</td><td>0.20%（每年）</td>
<td class="th">销售服务费率</td><td>0.00%（每年）</td></tr></tbody></table>
<h4><label>申购费率</label></h4>
<table><thead><tr><th>适用金额</th><th>费率</th></tr></thead><tbody>
<tr><td>小于50万元</td><td><strike>1.00%</strike>&nbsp;|&nbsp;0.10%</td></tr></tbody></table>
<h4><label>赎回费率</label></h4>
<table><thead><tr><th>适用期限</th><th>赎回费率</th></tr></thead><tbody>
<tr><td>小于7天</td><td>1.50%</td></tr>
<tr><td>大于等于7天，小于365天</td><td>0.50%</td></tr>
<tr><td>大于等于365天</td><td>0.00%</td></tr></tbody></table>
</body></html>`

const PINGZHONG = `var Data_netWorthTrend = [{"x":1704067200000,"y":0.5892,"equityReturn":"1.23"}];
var Data_ACWorthTrend = [[1704067200000,2.1234]];`

const GBK_HS300 = new Uint8Array([187, 166, 201, 238, 51, 48, 48])

function sinaLine(code: string, nameBytes: Uint8Array, prev: number, price: number) {
  const fillers = Array(26).fill('0.00').join(',')
  const head = enc(`var hq_str_${code}="`)
  const tail = enc(`,100.00,${prev.toFixed(2)},${price.toFixed(2)},${fillers},2026-12-03,15:00:00";`)
  const out = new Uint8Array(head.length + nameBytes.length + tail.length)
  out.set(head, 0)
  out.set(nameBytes, head.length)
  out.set(tail, head.length + nameBytes.length)
  return out
}

function route() {
  getBytes.mockImplementation(async (url: string) => {
    if (url.includes('FundMNBasicInformation')) {
      return enc(JSON.stringify(url.includes('FCODE=110022') ? BASIC2 : BASIC))
    }
    if (url.includes('FundMNDetailInformation')) return enc(JSON.stringify(EXPENSE))
    if (url.includes('pingzhongdata')) return enc(PINGZHONG)
    if (url.includes('jjfl_')) return enc(FEE_PAGE)
    if (url.includes('hq.sinajs.cn')) {
      const line = sinaLine('sh000300', GBK_HS300, 3880, 3920)
      const nl = enc('\n')
      const out = new Uint8Array(line.length + nl.length)
      out.set(line, 0)
      out.set(nl, line.length)
      return out
    }
    throw new Error(`未预期的请求 ${url}`)
  })
}

/** 建一只基金 */
async function seedFund(code = '161725') {
  await ledger.upsertFundRecord({
    fund: {
      code,
      name: code === '161725' ? '招商中证白酒指数(LOF)A' : '易方达消费行业股票',
      category: '指数型',
      company: '招商基金',
    },
    fee: {
      subscribeRate: 0.12,
      dailyHoldRate: 1.2,
      redeemTiers: [
        { minDays: 0, maxDays: 6, rate: 1.5 },
        { minDays: 7, maxDays: 364, rate: 0.5 },
        { minDays: 365, maxDays: null, rate: 0 },
      ],
      minSubscribe: 10,
    },
    feeSource: 'seed',
    updatedAt: '',
  })
}

beforeEach(async () => {
  store.clear()
  getBytes.mockReset()
  route()
  await seedFund()
})

/* ============================================================
   系统
   ============================================================ */

describe('getHealth', () => {
  it('返回账本概况', async () => {
    const h = await api.getHealth()
    expect(h.status).toBe('ok')
    expect(h.platform).toBe('node')
    expect(h.funds).toBe(1)
    expect(h.trades).toBe(0)
    expect(h.version).toBe(api.APP_VERSION)
    expect(h.storage).toBeTruthy()
  })
})

/* ============================================================
   流水 CRUD
   ============================================================ */

describe('createTrade', () => {
  it('买入自动补全金额与申购费', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 1000,
      nav: 0.6,
    })
    expect(trade.amount).toBe(600)
    expect(trade.feeRate).toBe(0.12)
    expect(trade.fee).toBe(0.72)
    expect(trade.id).toMatch(/^t/)
  })

  it('手工给的费率与费用优先', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 1000,
      nav: 0.6,
      feeRate: 0.1,
      fee: 1,
    })
    expect(trade.feeRate).toBe(0.1)
    expect(trade.fee).toBe(1)
  })

  it('卖出按 FIFO 批次匹配赎回费档位', async () => {
    await api.createTrade({ fundCode: '161725', date: '2024-01-01', side: 'buy', shares: 10000, nav: 1.0 })
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-01',
      side: 'sell',
      shares: 1000,
      nav: 0.6,
    })
    // 持有 2024-01-01 起的 1000+ 天 → 0% 档
    expect(trade.feeRate).toBe(0)
    expect(trade.fee).toBe(0)
  })

  it('卖出份额超过持仓时抛错', async () => {
    await api.createTrade({ fundCode: '161725', date: '2024-01-01', side: 'buy', shares: 100, nav: 1.0 })
    await expect(
      api.createTrade({ fundCode: '161725', date: '2026-12-01', side: 'sell', shares: 999, nav: 0.6 }),
    ).rejects.toThrow(/可赎回份额不足/)
  })

  it('日期格式错误抛错', async () => {
    await expect(
      api.createTrade({ fundCode: '161725', date: '2026/01/01', side: 'buy', shares: 1, nav: 1 }),
    ).rejects.toThrow(/日期格式/)
  })

  it('份额必须大于 0', async () => {
    await expect(
      api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 0, nav: 1 }),
    ).rejects.toThrow(/份额/)
  })

  it('净值不能为负', async () => {
    await expect(
      api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 1, nav: -1 }),
    ).rejects.toThrow(/净值/)
  })

  it('没有 crypto.randomUUID 时用时间戳兜底生成 id', async () => {
    vi.stubGlobal('crypto', undefined)
    try {
      const { trade } = await api.createTrade({
        fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 10, nav: 1,
      })
      expect(trade.id).toMatch(/^t/)
      expect(trade.id.length).toBeGreaterThan(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('备注会被写入', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 100,
      nav: 1,
      note: '建仓',
    })
    expect(trade.note).toBe('建仓')
  })
})

describe('updateTrade', () => {
  it('编辑保留 id 且不新增条目', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 1000, nav: 0.6,
    })
    const before = (await ledger.listTrades()).length
    const { trade: updated } = await api.updateTrade(trade.id, {
      fundCode: '161725', date: '2026-01-02', side: 'buy', shares: 1200, nav: 0.6,
    })
    expect(updated.id).toBe(trade.id)
    expect(updated.shares).toBe(1200)
    expect((await ledger.listTrades()).length).toBe(before)
  })

  it('编辑不存在的流水抛错', async () => {
    await expect(
      api.updateTrade('nope', { fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 1, nav: 1 }),
    ).rejects.toThrow(/未找到流水/)
  })
})

describe('deleteTrade', () => {
  it('删除后条目消失', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 1,
    })
    const before = (await ledger.listTrades()).length
    const r = await api.deleteTrade(trade.id)
    expect(r.deleted).toBe(true)
    expect((await ledger.listTrades()).length).toBe(before - 1)
  })

  it('删除不存在的流水抛错', async () => {
    await expect(api.deleteTrade('nope')).rejects.toThrow(/未找到流水/)
  })
})

describe('listTrades', () => {
  it('按基金过滤并按日期倒序', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 1 })
    await api.createTrade({ fundCode: '161725', date: '2026-03-01', side: 'buy', shares: 100, nav: 1 })
    await api.createTrade({ fundCode: '110022', date: '2026-02-01', side: 'buy', shares: 100, nav: 1 })

    const all = await api.listTrades()
    expect(all.trades).toHaveLength(3)
    expect(all.trades[0].date).toBe('2026-03-01')

    const one = await api.listTrades('110022')
    expect(one.trades).toHaveLength(1)
    expect(one.trades[0].fundCode).toBe('110022')
  })
})

/* ============================================================
   组合聚合
   ============================================================ */

describe('getPortfolio', () => {
  it('返回持仓 / 汇总 / 成本曲线 / 元信息', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 10000, nav: 0.5 })
    const p = await api.getPortfolio()
    expect(p.holdings).toHaveLength(1)
    expect(p.holdings[0].shares).toBe(10000)
    expect(p.summary.marketValue).toBeCloseTo(10000 * 0.5892, 2)
    expect(p.costCurve.length).toBe(91)
    expect(p.meta.source).toBe('live')
    expect(p.meta.fundStatus[0].code).toBe('161725')
    expect(p.market.indices.length).toBeGreaterThan(0)
  })

  it('净值拿不到时降级并给出警告', async () => {
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('FundMNBasicInformation')) throw new Error('挂了')
      throw new Error('挂了')
    })
    const p = await api.getPortfolio()
    expect(p.meta.source).toBe('degraded')
    expect(p.meta.warnings.length).toBeGreaterThan(0)
  }, 30_000)

  it('份额清零的基金不进持仓', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 0.5 })
    await api.createTrade({ fundCode: '161725', date: '2026-11-01', side: 'sell', shares: 100, nav: 0.6 })
    const p = await api.getPortfolio()
    expect(p.holdings).toHaveLength(0)
  })

  it('刚添加、还没有任何流水的基金也进持仓（待建仓）', async () => {
    // beforeEach 已经种了一只没有流水的 161725
    const p = await api.getPortfolio()
    expect(p.holdings).toHaveLength(1)
    expect(p.holdings[0].fund.code).toBe('161725')
    expect(p.holdings[0].shares).toBe(0)
    // 但它不计入「持仓数」—— 没有份额就不算一只持仓
    expect(p.summary.positionCount).toBe(0)
  })
})

/* ============================================================
   基金与费率
   ============================================================ */

describe('基金与费率', () => {
  it('listFunds 返回档案', async () => {
    expect(await api.listFunds()).toHaveLength(1)
  })

  it('upsertFund 新增并标记为手工', async () => {
    const r = await api.upsertFund(
      { code: '110022', name: '易方达消费行业股票', category: '股票型', company: '易方达基金' },
      {
        subscribeRate: 0.15, dailyHoldRate: 1.2,
        redeemTiers: [{ minDays: 0, maxDays: null, rate: 0.5 }],
        minSubscribe: 10,
      },
    )
    expect(r.feeSource).toBe('manual')
    expect((await api.listFunds()).length).toBe(2)
  })

  it('updateFee 更新费率', async () => {
    const r = await api.updateFee('161725', {
      subscribeRate: 0.05, dailyHoldRate: 1.2,
      redeemTiers: [{ minDays: 0, maxDays: null, rate: 0 }],
      minSubscribe: 10,
    })
    expect(r.fee.subscribeRate).toBe(0.05)
    expect(r.feeSource).toBe('manual')
  })

  it('updateFee 找不到基金时抛错', async () => {
    await expect(api.updateFee('nope', {
      subscribeRate: 0.05, dailyHoldRate: 1.2,
      redeemTiers: [], minSubscribe: 10,
    })).rejects.toThrow(/未找到基金/)
  })

  it('deleteFund 连同流水一起删', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 1 })
    const r = await api.deleteFund('161725')
    expect(r.removed).toBe(true)
    expect(r.removedTrades).toBe(1)
    expect(await api.listFunds()).toHaveLength(0)
    expect(await ledger.listTrades()).toHaveLength(0)
  })

  it('getMarket 返回大盘快照', async () => {
    const m = await api.getMarket()
    expect(m.indices.length).toBeGreaterThan(0)
    expect(m.indices[0].code).toBe('sh000300')
  })

  it('getAutoFee 费率缓存过期时先给旧值，后台重抓失败后下一次才标记 stale', async () => {
    // 预置一条已过期的费率缓存（费率 TTL 是 7 天，所以要老化 8 天）
    store.set(
      'cache:fee:161725',
      JSON.stringify({
        fetchedAt: Date.now() - 8 * 24 * 3600 * 1000,
        data: {
          subscribeRate: 0.1,
          dailyHoldRate: 1.2,
          redeemTiers: [{ minDays: 0, maxDays: null, rate: 0.5 }],
          minSubscribe: 10,
        },
      }),
    )
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('jjfl_')) throw new Error('挂了')
      if (url.includes('FundMNBasicInformation')) return enc(JSON.stringify(BASIC))
      throw new Error('挂了')
    })

    // 旧值立刻可用，不等网络，也不算降级
    const first = await api.getAutoFee('161725')
    expect(first.fee.subscribeRate).toBe(0.1)
    expect(first.stale).toBeUndefined()

    // 后台重抓失败后，下一次读取才报降级（旧值照旧可用）
    await vi.waitFor(
      async () => {
        const again = await api.getAutoFee('161725')
        expect(again.stale).toBe(true)
        expect(again.warning).toBeTruthy()
        expect(again.fee.subscribeRate).toBe(0.1)
      },
      { timeout: 20_000, interval: 300 },
    )
  }, 30_000)

  it('getAutoFee 抓取费率档案供表单预览', async () => {
    const r = await api.getAutoFee('161725')
    expect(r.source).toBe('eastmoney')
    expect(r.fee.redeemTiers.length).toBeGreaterThan(0)
    expect(r.fund?.name).toContain('白酒')
  })
})

describe('getNavHistory', () => {
  it('返回净值序列', async () => {
    const r = await api.getNavHistory('161725', '180')
    expect(r.points.length).toBeGreaterThan(0)
    expect(r.stale).toBe(false)
  })

  it('非法 range 抛错', async () => {
    await expect(api.getNavHistory('161725', 'abc')).rejects.toThrow(/range/)
  })
})

/* ============================================================
   按日期查净值
   ============================================================ */

/** 构造一段净值序列：dates 升序，净值依次递增 */
function series(dates: string[]): { date: string; nav: number; accNav: number; changePct: number }[] {
  return dates.map((date, i) => ({ date, nav: 1 + i * 0.01, accNav: 2 + i * 0.01, changePct: 0 }))
}

describe('locateNav', () => {
  // 2026-12-04 周五 / 12-05 周六 / 12-06 周日 / 12-07 周一
  const pts = series(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])

  it('规则 1：当日有净值 → 精确命中', () => {
    const r = api.locateNav(pts, '2026-12-03')
    expect(r).toMatchObject({ nav: 1.02, navDate: '2026-12-03', exact: true, pending: false })
  })

  it('规则 2：周六 → 回退到周五', () => {
    const r = api.locateNav(pts, '2026-12-05')
    expect(r).toMatchObject({ nav: 1.03, navDate: '2026-12-04', exact: false, pending: false })
  })

  it('规则 2：周日 → 回退到周五', () => {
    const r = api.locateNav(pts, '2026-12-06')
    expect(r).toMatchObject({ nav: 1.03, navDate: '2026-12-04', exact: false, pending: false })
  })

  it('规则 3：工作日但序列里已有更晚日期 → 节假日，回退', () => {
    // 12-02 是周三，序列里有 12-03 / 12-04 比它晚，说明这段区间数据是齐的
    const r = api.locateNav(series(['2026-12-01', '2026-12-03', '2026-12-04']), '2026-12-02')
    expect(r).toMatchObject({ nav: 1, navDate: '2026-12-01', exact: false, pending: false })
  })

  it('规则 4：工作日且序列还没覆盖到那天 → 待确认', () => {
    const r = api.locateNav(pts, '2026-12-07')
    expect(r).toMatchObject({ nav: null, navDate: null, exact: false, pending: true })
  })

  it('规则 4：净值尚未公布的工作日 → 待确认（当天买入的典型情况）', () => {
    // 序列最新只到 12-04，请求 12-07（周一）→ 未公布
    const r = api.locateNav(pts, '2026-12-07')
    expect(r.pending).toBe(true)
    expect(r.nav).toBeNull()
  })

  it('请求日期早于序列最早的一天 → 无可回退，判为待确认', () => {
    const r = api.locateNav(pts, '2026-11-30')
    expect(r).toMatchObject({ nav: null, pending: true })
  })

  it('空序列 → 待确认', () => {
    expect(api.locateNav([], '2026-12-03')).toMatchObject({ nav: null, pending: true })
  })
})

describe('getNavForDate', () => {
  it('精确命中夹具里的净值', async () => {
    const r = await api.getNavForDate('161725', '2024-01-01')
    expect(r).toMatchObject({ nav: 0.5892, navDate: '2024-01-01', exact: true, pending: false })
  })

  it('夹具之后的日期判为待确认', async () => {
    const r = await api.getNavForDate('161725', '2026-12-07')
    expect(r.pending).toBe(true)
    expect(r.nav).toBeNull()
  })
})

/* ============================================================
   待确认流水
   ============================================================ */

describe('待确认买入', () => {
  it('可以存为待确认，份额与净值留空', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-07',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 9988.02,
      pending: true,
    })
    expect(trade.pending).toBe(true)
    expect(trade.shares).toBe(0)
    expect(trade.nav).toBe(0)
    expect(trade.amount).toBe(9988.02)
    expect(trade.feeRate).toBe(0.12)
  })

  it('待确认必须记净金额', async () => {
    await expect(
      api.createTrade({
        fundCode: '161725',
        date: '2026-12-07',
        side: 'buy',
        shares: 0,
        nav: 0,
        pending: true,
      }),
    ).rejects.toThrow(/净金额/)
  })

  it('非待确认仍然要求份额大于 0', async () => {
    await expect(
      api.createTrade({ fundCode: '161725', date: '2026-12-07', side: 'buy', shares: 0, nav: 1 }),
    ).rejects.toThrow(/份额必须大于 0/)
  })
})

describe('待确认卖出', () => {
  /** 先有一笔买入，才卖得出去 */
  async function seedBuy() {
    await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 10000,
      nav: 0.6,
    })
  }

  it('可以存为待确认：份额与费率已知，金额与费用留空', async () => {
    await seedBuy()
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-07',
      side: 'sell',
      shares: 1000,
      nav: 0,
      amount: 0,
      pending: true,
    })
    expect(trade.pending).toBe(true)
    expect(trade.shares).toBe(1000) // 份额是用户填的，已知
    expect(trade.nav).toBe(0)
    expect(trade.amount).toBe(0)
    expect(trade.fee).toBe(0)
    // 赎回费率与净值无关，用名义净值算出来的也是准的
    expect(trade.feeRate).toBeGreaterThan(0)
  })

  it('待确认必须记份额', async () => {
    await seedBuy()
    await expect(
      api.createTrade({
        fundCode: '161725',
        date: '2026-12-07',
        side: 'sell',
        shares: 0,
        nav: 0,
        amount: 0,
        pending: true,
      }),
    ).rejects.toThrow(/份额/)
  })

  it('可赎回份额不足仍然拦得住', async () => {
    await seedBuy()
    await expect(
      api.createTrade({
        fundCode: '161725',
        date: '2026-12-07',
        side: 'sell',
        shares: 99999,
        nav: 0,
        amount: 0,
        pending: true,
      }),
    ).rejects.toThrow(/可赎回份额不足/)
  })
})

describe('resolvePendingTrades', () => {
  const histories = new Map([
    ['161725', series(['2026-12-03', '2026-12-04'])],
  ])

  it('净值公布后补全净值与份额并落库', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-04',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 1000,
      pending: true,
    })

    const r = await api.resolvePendingTrades([trade], histories)
    expect(r.trades[0].pending).toBeUndefined()
    expect(r.trades[0].nav).toBe(1.01)
    expect(r.trades[0].shares).toBe(990.1) // 1000 / 1.01

    // 落库了
    const stored = (await ledger.listTrades()).find((t) => t.id === trade.id)
    expect(stored?.pending).toBeUndefined()
    expect(stored?.shares).toBe(990.1)
  })

  it('净值仍未公布时原样留着', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-07',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 1000,
      pending: true,
    })

    const r = await api.resolvePendingTrades([trade], histories)
    expect(r.trades[0].pending).toBe(true)
    expect(r.trades[0].shares).toBe(0)
  })

  it('非待确认流水原样透传', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-04',
      side: 'buy',
      shares: 500,
      nav: 1.5,
    })
    const r = await api.resolvePendingTrades([trade], histories)
    expect(r.trades[0]).toEqual(trade)
  })

  it('查不到历史净值时不结算', async () => {
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-04',
      side: 'buy',
      shares: 0,
      nav: 0,
      amount: 1000,
      pending: true,
    })
    const r = await api.resolvePendingTrades([trade], new Map())
    expect(r.trades[0].pending).toBe(true)
  })

  it('待确认卖出：结算时补全净值、金额与赎回费', async () => {
    await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 10000,
      nav: 0.6,
    })
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-04',
      side: 'sell',
      shares: 1000,
      nav: 0,
      amount: 0,
      pending: true,
    })

    const r = await api.resolvePendingTrades([trade], histories)
    expect(r.trades[0].pending).toBeUndefined()
    expect(r.trades[0].nav).toBe(1.01)
    expect(r.trades[0].amount).toBe(1010) // 1000 × 1.01
    expect(r.trades[0].fee).toBeGreaterThan(0)
    expect(r.trades[0].feeRate).toBeGreaterThan(0)

    const stored = (await ledger.listTrades()).find((t) => t.id === trade.id)
    expect(stored?.pending).toBeUndefined()
    expect(stored?.amount).toBe(1010)
  })

  it('待确认卖出结算时可赎回份额不足 → 留着待确认并给出警告', async () => {
    await api.createTrade({
      fundCode: '161725',
      date: '2026-01-01',
      side: 'buy',
      shares: 1000,
      nav: 0.6,
    })
    const { trade } = await api.createTrade({
      fundCode: '161725',
      date: '2026-12-04',
      side: 'sell',
      shares: 900,
      nav: 0,
      amount: 0,
      pending: true,
    })

    // 期间又卖掉了大部分份额，待确认那笔就赎不出来了
    await api.createTrade({
      fundCode: '161725',
      date: '2026-02-01',
      side: 'sell',
      shares: 900,
      nav: 0.7,
    })

    const r = await api.resolvePendingTrades([trade], histories)
    expect(r.trades[0].pending).toBe(true)
    expect(r.trades[0].amount).toBe(0)
    expect(r.warnings.length).toBeGreaterThan(0)
    expect(r.warnings[0]).toMatch(/无法结算/)
  })
})

/* ============================================================
   导入导出
   ============================================================ */

describe('导入导出', () => {
  it('往返一致', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 1 })
    const exported = await api.exportData()
    expect(exported.version).toBe(1)
    expect(exported.funds).toHaveLength(1)
    expect(exported.trades).toHaveLength(1)

    await api.clearData()
    expect(await api.listFunds()).toHaveLength(0)

    const imported = await api.importData(exported)
    expect(imported).toEqual({ importedFunds: 1, importedTrades: 1 })
  })

  it('空内容抛错', async () => {
    await expect(api.importData({ funds: [], trades: [] })).rejects.toThrow(/为空/)
  })

  it('坏记录指出位置', async () => {
    await expect(api.importData({ funds: [{ foo: 1 }], trades: [] })).rejects.toThrow(/第 1 条基金/)
    await expect(api.importData({ funds: [], trades: [{ id: 'x' }] })).rejects.toThrow(/第 1 条流水/)
    // 缺 amount 的流水也要挡下来（否则整本账会变 NaN）
    await expect(
      api.importData({
        funds: [],
        trades: [{ id: 'x', fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 1, nav: 1 }],
      }),
    ).rejects.toThrow(/第 1 条流水/)
  })

  it('导入的设置会被写入', async () => {
    await api.importData({
      funds: (await api.exportData()).funds,
      trades: [],
      settings: { refreshSeconds: 60 },
    })
    expect((await api.getSettings()).refreshSeconds).toBe(60)
  })
})

describe('clearData', () => {
  it('清空基金与流水', async () => {
    await api.createTrade({ fundCode: '161725', date: '2026-01-01', side: 'buy', shares: 100, nav: 1 })
    const r = await api.clearData()
    expect(r.cleared).toBe(true)
    expect(await api.listFunds()).toHaveLength(0)
    expect(await ledger.listTrades()).toHaveLength(0)
  })
})

describe('设置', () => {
  it('读写设置', async () => {
    const s = await api.putSettings({ refreshSeconds: 60 })
    expect(s.refreshSeconds).toBe(60)
    expect((await api.getSettings()).refreshSeconds).toBe(60)
  })
})

/* ============================================================
   隐性成本曲线
   ============================================================ */

describe('buildCostCurve', () => {
  const AS_OF = '2026-12-24'

  const record = (code: string, dailyHoldRate = 1.7): FundRecord => ({
    fund: { code, name: code, category: '混合型', company: '测试' },
    fee: {
      subscribeRate: 0,
      dailyHoldRate,
      redeemTiers: [{ minDays: 0, maxDays: null, rate: 0 }],
      minSubscribe: 10,
    },
    feeSource: 'manual',
    updatedAt: '',
  })

  const tr = (
    id: string,
    fundCode: string,
    date: string,
    side: 'buy' | 'sell',
    shares: number,
    nav: number,
    fee = 0,
  ): Trade => ({
    id,
    fundCode,
    date,
    side,
    shares,
    nav,
    amount: shares * nav,
    feeRate: 0,
    fee,
  })

  const point = (date: string, nav: number): NavPoint => ({
    date,
    nav,
    accNav: nav,
    changePct: 0,
  })

  /** 逐日 × 逐批次的朴素实现，作为优化版本的对照 */
  function naive(
    records: FundRecord[],
    trades: Trade[],
    quotes: Map<string, { nav: number }>,
    histories: Map<string, NavPoint[]>,
    asOf: string,
    days = 90,
  ) {
    const start = calc.addDays(asOf, -days)
    const curve: { date: string; value: number }[] = []
    for (let offset = 0; offset <= days; offset++) {
      const day = calc.addDays(start, offset)
      let total = 0
      for (const t of trades) if (t.date <= day) total += t.fee
      for (const r of records) {
        const rate = r.fee.dailyHoldRate
        if (!rate) continue
        const nav =
          histories.get(r.fund.code)?.find((p) => p.date === day)?.nav ??
          quotes.get(r.fund.code)?.nav
        if (nav == null) continue
        const { lots } = calc.deriveLots(trades.filter((t) => t.fundCode === r.fund.code))
        for (const lot of lots) {
          if (lot.date > day) continue
          const held = calc.daysBetween(lot.date, day)
          if (held <= 0) continue
          const alive = calc.lotSharesAt(lot, day)
          if (alive <= 0) continue
          total += calc.dailyHoldFee(alive * nav, rate, held)
        }
      }
      curve.push({ date: day, value: calc.round2(total) })
    }
    return curve
  }

  it('与逐日逐批次的朴素实现一致', () => {
    const trades = [
      tr('a1', '161725', '2026-09-01', 'buy', 10000, 1.0, 12),
      tr('a2', '161725', '2026-10-01', 'buy', 5000, 1.2),
      tr('a3', '161725', '2026-11-15', 'sell', 6000, 1.5, 9),
      tr('a4', '161725', '2026-12-10', 'sell', 2000, 1.4, 3),
      tr('b1', '110022', '2026-10-20', 'buy', 3000, 2.0, 4.5),
      tr('b2', '110022', '2026-12-01', 'sell', 1000, 2.2, 2),
    ]
    const records = [record('161725'), record('110022')]
    const quotes = new Map([
      ['161725', { nav: 1.45 }],
      ['110022', { nav: 2.25 }],
    ])
    const histories = new Map([
      ['161725', [point('2026-11-01', 1.3), point('2026-12-01', 1.4)]],
      ['110022', []],
    ])
    const byCode = new Map<string, Trade[]>()
    for (const t of trades) {
      const list = byCode.get(t.fundCode) ?? []
      list.push(t)
      byCode.set(t.fundCode, list)
    }

    const fast = api.buildCostCurve(records, byCode, quotes as never, histories, AS_OF)
    const slow = naive(records, trades, quotes, histories, AS_OF)

    expect(fast).toHaveLength(slow.length)
    fast.forEach((p, i) => {
      expect(p.date).toBe(slow[i].date)
      expect(p.value).toBeCloseTo(slow[i].value, 2)
    })
  })

  it('持有费率为 0 的基金只贡献申购 / 赎回费', () => {
    const trades = [tr('a1', '161725', '2026-12-01', 'buy', 10000, 1.0, 12)]
    const byCode = new Map([['161725', trades]])
    const curve = api.buildCostCurve(
      [record('161725', 0)],
      byCode,
      new Map([['161725', { nav: 1.0 }]]) as never,
      new Map(),
      AS_OF,
    )
    expect(curve).toHaveLength(91)
    expect(curve[curve.length - 1].value).toBe(12)
  })
})
