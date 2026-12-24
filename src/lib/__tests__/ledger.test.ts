import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 用内存 Map 顶替平台适配层，账本测试不碰真实存储 */
const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }))

vi.mock('../platform', () => ({
  detectPlatform: () => 'node',
  getKv: async () => ({
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => {
      store.set(key, value)
    },
    describe: async () => '测试内存',
  }),
}))

import * as ledger from '../ledger'
import type { FundRecord, Trade } from '../../types'

const record = (code = '161725'): FundRecord => ({
  fund: { code, name: '招商中证白酒指数(LOF)A', category: '指数型', company: '招商基金' },
  fee: {
    subscribeRate: 0.12,
    dailyHoldRate: 1.2,
    redeemTiers: [{ minDays: 0, maxDays: 6, rate: 1.5 }],
    minSubscribe: 10,
  },
  feeSource: 'seed',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const trade = (id = 't1'): Trade => ({
  id,
  fundCode: '161725',
  date: '2026-01-01',
  side: 'buy',
  shares: 1000,
  nav: 1.0,
  amount: 1000,
  feeRate: 0.12,
  fee: 1.2,
})

beforeEach(() => {
  store.clear()
})

/* ============================================================
   类型守卫
   ============================================================ */

describe('isFundRecord', () => {
  it('接受完整记录', () => {
    expect(ledger.isFundRecord(record())).toBe(true)
  })

  it('拒绝非对象', () => {
    expect(ledger.isFundRecord(null)).toBe(false)
    expect(ledger.isFundRecord('x')).toBe(false)
    expect(ledger.isFundRecord([])).toBe(false)
  })

  it('拒绝缺 fund / fee 的记录', () => {
    expect(ledger.isFundRecord({ fund: {}, fee: {} })).toBe(false)
    expect(ledger.isFundRecord({ fund: { code: 'x' } })).toBe(false)
  })

  it('拒绝空 code', () => {
    const r = record()
    r.fund.code = ''
    expect(ledger.isFundRecord(r)).toBe(false)
  })

  it('拒绝缺 name', () => {
    const r = record() as unknown as { fund: { name?: string } }
    delete r.fund.name
    expect(ledger.isFundRecord(r)).toBe(false)
  })

  it('拒绝费率字段缺失或非数字', () => {
    const r = record() as unknown as { fee: Record<string, unknown> }
    delete r.fee.subscribeRate
    expect(ledger.isFundRecord(r)).toBe(false)
    r.fee.subscribeRate = '0.12'
    expect(ledger.isFundRecord(r)).toBe(false)
  })

  it('拒绝档位结构不合法', () => {
    const r = record()
    r.fee.redeemTiers = [{ minDays: 0, maxDays: 6 }] as never
    expect(ledger.isFundRecord(r)).toBe(false)
    r.fee.redeemTiers = [{ minDays: 0, maxDays: null, rate: 'x' }] as never
    expect(ledger.isFundRecord(r)).toBe(false)
  })

  it('接受 maxDays 为 null 的档位', () => {
    const r = record()
    r.fee.redeemTiers = [{ minDays: 0, maxDays: null, rate: 0 }]
    expect(ledger.isFundRecord(r)).toBe(true)
  })
})

describe('isTrade', () => {
  it('接受完整流水', () => {
    expect(ledger.isTrade(trade())).toBe(true)
  })

  it('拒绝非对象', () => {
    expect(ledger.isTrade(null)).toBe(false)
    expect(ledger.isTrade(undefined)).toBe(false)
    expect(ledger.isTrade('x')).toBe(false)
    expect(ledger.isTrade([])).toBe(false)
  })

  it('拒绝缺 amount / fee / feeRate 的流水（否则整本账会变 NaN）', () => {
    for (const key of ['amount', 'fee', 'feeRate'] as const) {
      const t = trade() as unknown as Record<string, unknown>
      delete t[key]
      expect(ledger.isTrade(t)).toBe(false)
    }
  })

  it('拒绝非法日期格式', () => {
    expect(ledger.isTrade({ ...trade(), date: '2026/01/01' })).toBe(false)
    expect(ledger.isTrade({ ...trade(), date: '' })).toBe(false)
    expect(ledger.isTrade({ ...trade(), date: '2026-1-1' })).toBe(false)
  })

  it('拒绝非法方向', () => {
    expect(ledger.isTrade({ ...trade(), side: 'transfer' })).toBe(false)
  })

  it('拒绝非正份额', () => {
    expect(ledger.isTrade({ ...trade(), shares: 0 })).toBe(false)
    expect(ledger.isTrade({ ...trade(), shares: -1 })).toBe(false)
  })

  it('拒绝 NaN / Infinity 数值', () => {
    expect(ledger.isTrade({ ...trade(), nav: Number.NaN })).toBe(false)
    expect(ledger.isTrade({ ...trade(), amount: Number.POSITIVE_INFINITY })).toBe(false)
  })

  it('拒绝空 id / fundCode', () => {
    expect(ledger.isTrade({ ...trade(), id: '' })).toBe(false)
    expect(ledger.isTrade({ ...trade(), fundCode: '' })).toBe(false)
  })

  it('拒绝负净值', () => {
    expect(ledger.isTrade({ ...trade(), nav: -1 })).toBe(false)
  })
})

/* ============================================================
   JSON 读写
   ============================================================ */

describe('readJson / writeJson', () => {
  it('往返读写', async () => {
    await ledger.writeJson('k', { a: 1 })
    expect(await ledger.readJson('k', null)).toEqual({ a: 1 })
  })

  it('key 不存在时返回兜底值', async () => {
    expect(await ledger.readJson('missing', 'fallback')).toBe('fallback')
  })

  it('内容损坏时返回兜底值而不是抛错', async () => {
    store.set('k', '{不是合法 JSON')
    expect(await ledger.readJson('k', [])).toEqual([])
  })
})

/* ============================================================
   设置
   ============================================================ */

describe('设置', () => {
  it('没有存档时返回默认值', async () => {
    expect(await ledger.getSettings()).toEqual(ledger.DEFAULT_SETTINGS)
  })

  it('存档里的部分字段覆盖默认值', async () => {
    store.set('ledger:settings', JSON.stringify({ refreshSeconds: 60 }))
    const s = await ledger.getSettings()
    expect(s.refreshSeconds).toBe(60)
    expect(s.autoRefresh).toBe(ledger.DEFAULT_SETTINGS.autoRefresh)
  })

  it('存档里的废弃字段被丢弃', async () => {
    store.set('ledger:settings', JSON.stringify({ pairMaxGapDays: 30, remindPendingT: true }))
    const s = await ledger.getSettings()
    expect(s).toEqual(ledger.DEFAULT_SETTINGS)
    expect(s).not.toHaveProperty('pairMaxGapDays')
    expect(s).not.toHaveProperty('remindPendingT')
  })

  it('数值夹到合法区间', async () => {
    const s = await ledger.putSettings({ refreshSeconds: 9999 })
    expect(s.refreshSeconds).toBe(3600)
  })

  it('负数也会被夹到下限', async () => {
    const s = await ledger.putSettings({ refreshSeconds: -5 })
    expect(s.refreshSeconds).toBe(5)
  })

  it('忽略未知字段', async () => {
    const s = await ledger.putSettings({ bogus: 1 } as never)
    expect(s).not.toHaveProperty('bogus')
    expect((s as unknown as Record<string, unknown>).bogus).toBeUndefined()
  })

  it('忽略 null / undefined 值', async () => {
    const before = await ledger.getSettings()
    const s = await ledger.putSettings({ refreshSeconds: undefined })
    expect(s.refreshSeconds).toBe(before.refreshSeconds)
  })

  it('保留布尔开关', async () => {
    const s = await ledger.putSettings({ autoRefresh: false, remindTier: false })
    expect(s.autoRefresh).toBe(false)
    expect(s.remindTier).toBe(false)
  })

  it('写入后能读回', async () => {
    await ledger.putSettings({ refreshSeconds: 20 })
    expect((await ledger.getSettings()).refreshSeconds).toBe(20)
  })
})

/* ============================================================
   基金档案
   ============================================================ */

describe('基金档案', () => {
  it('初始为空', async () => {
    expect(await ledger.listFundRecords()).toEqual([])
    expect(await ledger.getFundRecord('161725')).toBeNull()
  })

  it('新增后可读回', async () => {
    await ledger.upsertFundRecord(record())
    expect((await ledger.listFundRecords())).toHaveLength(1)
    expect((await ledger.getFundRecord('161725'))?.fund.name).toContain('白酒')
  })

  it('同 code 再次写入是更新而不是新增', async () => {
    await ledger.upsertFundRecord(record())
    const r = record()
    r.fee.subscribeRate = 0.5
    await ledger.upsertFundRecord(r)
    const all = await ledger.listFundRecords()
    expect(all).toHaveLength(1)
    expect(all[0].fee.subscribeRate).toBe(0.5)
  })

  it('写入会刷新 updatedAt', async () => {
    await ledger.upsertFundRecord(record())
    const saved = (await ledger.getFundRecord('161725'))!
    expect(new Date(saved.updatedAt).getTime()).toBeGreaterThan(
      new Date('2026-01-01T00:00:00.000Z').getTime(),
    )
  })

  it('删除返回是否真的删掉了', async () => {
    await ledger.upsertFundRecord(record())
    expect(await ledger.deleteFundRecord('161725')).toBe(true)
    expect(await ledger.deleteFundRecord('161725')).toBe(false)
    expect(await ledger.listFundRecords()).toEqual([])
  })

  it('replaceFunds 整体覆盖', async () => {
    await ledger.upsertFundRecord(record())
    await ledger.replaceFunds([record('110022')])
    const all = await ledger.listFundRecords()
    expect(all).toHaveLength(1)
    expect(all[0].fund.code).toBe('110022')
  })
})

/* ============================================================
   交易流水
   ============================================================ */

describe('交易流水', () => {
  it('初始为空', async () => {
    expect(await ledger.listTrades()).toEqual([])
    expect(await ledger.getTrade('t1')).toBeNull()
  })

  it('新增后可读回', async () => {
    await ledger.upsertTrade(trade())
    expect(await ledger.listTrades()).toHaveLength(1)
    expect((await ledger.getTrade('t1'))?.shares).toBe(1000)
  })

  it('同 id 再次写入是更新', async () => {
    await ledger.upsertTrade(trade())
    await ledger.upsertTrade({ ...trade(), shares: 2000 })
    expect(await ledger.listTrades()).toHaveLength(1)
    expect((await ledger.getTrade('t1'))?.shares).toBe(2000)
  })

  it('删除返回是否真的删掉了', async () => {
    await ledger.upsertTrade(trade())
    expect(await ledger.deleteTrade('t1')).toBe(true)
    expect(await ledger.deleteTrade('t1')).toBe(false)
  })

  it('replaceTrades 整体覆盖', async () => {
    await ledger.upsertTrade(trade())
    await ledger.replaceTrades([trade('t2')])
    expect((await ledger.listTrades()).map((t) => t.id)).toEqual(['t2'])
  })
})

describe('交易流水分片', () => {
  const tradeOf = (id: string, code: string, over: Partial<Trade> = {}): Trade => ({
    ...trade(id),
    fundCode: code,
    ...over,
  })

  it('按基金分片存储，索引记录有哪些分片', async () => {
    await ledger.upsertTrade(tradeOf('a', '161725'))
    await ledger.upsertTrade(tradeOf('b', '110022'))
    expect(JSON.parse(store.get('ledger:trades:161725')!)).toHaveLength(1)
    expect(JSON.parse(store.get('ledger:trades:110022')!)).toHaveLength(1)
    expect(JSON.parse(store.get('ledger:trades:index')!)).toEqual({
      version: 2,
      codes: ['161725', '110022'],
    })
    // 不再写整块
    expect(store.get('ledger:trades')).toBeUndefined()
  })

  it('listTradesByFund 只读那一片', async () => {
    await ledger.upsertTrade(tradeOf('a', '161725'))
    await ledger.upsertTrade(tradeOf('b', '110022'))
    expect((await ledger.listTradesByFund('161725')).map((t) => t.id)).toEqual(['a'])
    expect(await ledger.listTradesByFund('999999')).toEqual([])
    expect((await ledger.listTrades()).map((t) => t.id).sort()).toEqual(['a', 'b'])
  })

  it('旧整块流水自动拆成分片并清空旧 key', async () => {
    store.set(
      'ledger:trades',
      JSON.stringify([tradeOf('a', '161725'), tradeOf('b', '110022'), tradeOf('c', '161725')]),
    )
    expect((await ledger.listTrades()).map((t) => t.id).sort()).toEqual(['a', 'b', 'c'])
    // 片内保持录入顺序 —— 同日多笔的先后关系不能乱
    expect((await ledger.listTradesByFund('161725')).map((t) => t.id)).toEqual(['a', 'c'])
    expect(JSON.parse(store.get('ledger:trades')!)).toEqual([])
    expect(JSON.parse(store.get('ledger:trades:index')!).codes).toEqual(['161725', '110022'])
  })

  it('mergeTrades 同 id 覆盖、新 id 追加', async () => {
    await ledger.upsertTrade(tradeOf('a', '161725'))
    await ledger.mergeTrades([
      tradeOf('a', '161725', { shares: 2000 }),
      tradeOf('b', '161725'),
      tradeOf('c', '110022'),
    ])
    const mine = await ledger.listTradesByFund('161725')
    expect(mine.map((t) => t.id)).toEqual(['a', 'b'])
    expect(mine[0].shares).toBe(2000)
    expect((await ledger.listTradesByFund('110022')).map((t) => t.id)).toEqual(['c'])
  })

  it('deleteTradesByFund 删整片并从索引里摘掉', async () => {
    await ledger.upsertTrade(tradeOf('a', '161725'))
    await ledger.upsertTrade(tradeOf('b', '110022'))
    expect(await ledger.deleteTradesByFund('161725')).toBe(1)
    expect(await ledger.listTradesByFund('161725')).toEqual([])
    expect(JSON.parse(store.get('ledger:trades:index')!).codes).toEqual(['110022'])
    expect((await ledger.listTrades()).map((t) => t.id)).toEqual(['b'])
  })

  it('deleteTrade 给了 fundCode 就只扫那一片', async () => {
    await ledger.upsertTrade(tradeOf('a', '161725'))
    await ledger.upsertTrade(tradeOf('b', '110022'))
    expect(await ledger.deleteTrade('a', '161725')).toBe(true)
    expect(await ledger.deleteTrade('a', '161725')).toBe(false)
    expect((await ledger.listTrades()).map((t) => t.id)).toEqual(['b'])
  })
})

describe('账本版本', () => {
  it('写基金档案与流水都会让版本前进', async () => {
    const before = ledger.getRevision()
    await ledger.upsertFundRecord(record())
    await ledger.upsertTrade(trade())
    await ledger.deleteTrade('t1')
    await ledger.deleteFundRecord('161725')
    expect(ledger.getRevision()).toBeGreaterThan(before)
  })

  it('读操作与行情缓存写入不改动版本', async () => {
    await ledger.upsertFundRecord(record())
    await ledger.upsertTrade(trade())
    const before = ledger.getRevision()
    await ledger.listFundRecords()
    await ledger.listTrades()
    await ledger.listTradesByFund('161725')
    // 行情缓存层也走 writeJson，不能算作账本改动
    await ledger.writeJson('cache:quote:161725', { fetchedAt: 1, data: {} })
    expect(ledger.getRevision()).toBe(before)
  })

  it('整本替换与合并也会让版本前进', async () => {
    const before = ledger.getRevision()
    await ledger.replaceFunds([record()])
    await ledger.mergeFunds([record('110022')])
    await ledger.replaceTrades([trade()])
    await ledger.mergeTrades([trade('t2')])
    await ledger.deleteTradesByFund('161725')
    expect(ledger.getRevision()).toBeGreaterThan(before)
  })
})

describe('nowIso', () => {
  it('返回 ISO 串', () => {
    expect(ledger.nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/)
  })
})
