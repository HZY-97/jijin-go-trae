/**
 * 冒烟测试：内存 KV + 真实网络，把 播种 → 组合计算 → 流水 CRUD → 费率抓取 → 导入导出 跑一遍。
 *
 *   npm run smoke
 */
import { DOMParser } from 'linkedom'
import { parseHoldingSpan, parsePct } from '../src/lib/datasources/eastmoney'
import { fetchIndices } from '../src/lib/datasources/sina'
import { listFundRecords, listTrades } from '../src/lib/ledger'
import { detectPlatform } from '../src/lib/platform'
import * as api from '../src/lib/services'
import { refreshFeesFromSource, seedIfEmpty } from '../src/data/seed'

;(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser

let failed = 0

function check(name: string, cond: boolean, detail: unknown = ''): void {
  if (cond) {
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}`, detail)
  }
}

function eq(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  check(name, ok, ok ? '' : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`)
}

async function expectThrows(name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
    check(name, false, '没有抛错')
  } catch (err) {
    check(name, err instanceof Error, err)
  }
}

async function main(): Promise<void> {
  console.log('\n[平台]')
  eq('运行在 node（内存 KV + fetch）', detectPlatform(), 'node')

  console.log('\n[解析工具]')
  eq('小于7天', parseHoldingSpan('小于7天'), [0, 6])
  eq('小于等于6天', parseHoldingSpan('小于等于6天'), [0, 6])
  eq('大于等于7天，小于365天', parseHoldingSpan('大于等于7天，小于365天'), [7, 364])
  eq('大于等于730天', parseHoldingSpan('大于等于730天'), [730, null])
  eq('大于等于7天，小于2年', parseHoldingSpan('大于等于7天，小于2年'), [7, 729])
  eq('大于7天（不含）', parseHoldingSpan('大于7天'), [8, null])
  eq('无期限文本 → null', parseHoldingSpan('每笔300元'), null)
  eq('1.00% → 1', parsePct('1.00%'), 1)
  eq('--- → 0', parsePct('---'), 0)
  eq('每笔300元 → 0', parsePct('每笔300元'), 0)
  eq('全角括号里的 0.15%', parsePct('0.15%（原费率0.15%）'), 0.15)

  console.log('\n[播种]')
  await seedIfEmpty()
  eq('6 只基金', (await listFundRecords()).length, 6)
  eq('20 笔流水', (await listTrades()).length, 20)
  await seedIfEmpty()
  eq('重复播种不翻倍', (await listFundRecords()).length, 6)

  console.log('\n[组合计算（真实行情）]')
  const portfolio = await api.getPortfolio()
  console.log(
    `    source=${portfolio.meta.source} holdings=${portfolio.holdings.length} ` +
      `pairs=${portfolio.pairs.length} warnings=${portfolio.meta.warnings.length}`,
  )
  check('6 只持仓', portfolio.holdings.length === 6)
  check('识别出 4 次做 T', portfolio.pairs.length === 4, portfolio.pairs.length)
  check('成本曲线 91 个点', portfolio.costCurve.length === 91)
  check('每只持仓有净值日期', portfolio.holdings.every((h) => h.navDate !== ''))
  check('汇总市值 = 各持仓市值之和', Math.abs(portfolio.summary.marketValue - portfolio.holdings.reduce((s, h) => s + h.marketValue, 0)) < 0.01)
  check('当天涨跌幅已透传', portfolio.holdings.some((h) => h.dayChangePct !== undefined))
  if (portfolio.meta.warnings.length) console.log('    warnings:', portfolio.meta.warnings)

  console.log('\n[大盘指数]')
  const market = await api.getMarket()
  check('5 个指数', market.indices.length === 5, market.indices.length)
  check('指数有真实点位', market.indices.every((i) => i.price > 0), market.indices)

  console.log('\n[流水 CRUD]')
  const before = (await listTrades()).length
  const { trade } = await api.createTrade({ fundCode: '161725', date: '2026-11-20', side: 'buy', shares: 1000, nav: 0.6 })
  eq('自动补全金额', trade.amount, 600)
  eq('自动按申购费率计费', trade.fee, 0.72)
  eq('账本 +1', (await listTrades()).length, before + 1)

  const { trade: sold } = await api.createTrade({ fundCode: '161725', date: '2026-11-25', side: 'sell', shares: 500, nav: 0.62 })
  eq('卖出按最早买入日匹配档位（≥30 天 → 0%）', sold.feeRate, 0)
  eq('卖出费用为 0', sold.fee, 0)

  const { trade: updated } = await api.updateTrade(trade.id, { fundCode: '161725', date: '2026-11-21', side: 'buy', shares: 1200, nav: 0.6, note: '改过了' })
  eq('编辑保留 id', updated.id, trade.id)
  eq('编辑生效', updated.shares, 1200)
  eq('备注写入', updated.note, '改过了')
  check('编辑不新增条目', (await listTrades()).length === before + 2)

  await api.deleteTrade(trade.id)
  await api.deleteTrade(sold.id)
  check('删除后条目恢复', (await listTrades()).length === before)

  await expectThrows('编辑不存在的流水 → 报错', () => api.updateTrade('nope', { fundCode: '161725', date: '2026-11-21', side: 'buy', shares: 1, nav: 1 }))
  await expectThrows('删除不存在的流水 → 报错', () => api.deleteTrade('nope'))
  await expectThrows('份额为 0 → 报错', () => api.createTrade({ fundCode: '161725', date: '2026-11-21', side: 'buy', shares: 0, nav: 1 }))
  await expectThrows('日期格式错 → 报错', () => api.createTrade({ fundCode: '161725', date: '2026/11/21', side: 'buy', shares: 1, nav: 1 }))

  console.log('\n[费率抓取（天天基金）]')
  const auto = await api.getAutoFee('161725')
  console.log(`    ${auto.fund?.name} 申购 ${auto.fee.subscribeRate}% 持有 ${auto.fee.dailyHoldRate}% 档位 ${JSON.stringify(auto.fee.redeemTiers)}`)
  check('拿到基金名', auto.fund?.name.includes('白酒') ?? false, auto.fund)
  check('赎回档位非空且递增', auto.fee.redeemTiers.length >= 2 && auto.fee.redeemTiers.every((t, i, a) => i === 0 || t.minDays > a[i - 1].minDays))
  check('申购费率 > 0', auto.fee.subscribeRate > 0)
  check('持有费率 > 0', auto.fee.dailyHoldRate > 0)

  const changed = await refreshFeesFromSource()
  console.log(`    种子费率已替换 ${changed} 条`)
  check('种子费率全部替换', changed === 6, changed)
  check('替换后 feeSource = eastmoney', (await listFundRecords()).every((r) => r.feeSource === 'eastmoney'))

  console.log('\n[历史净值]')
  const nav = await api.getNavHistory('161725', '180')
  check('180 日区间 180 个点', nav.points.length === 180, nav.points.length)
  check('按日期升序', nav.points.every((p, i, a) => i === 0 || p.date > a[i - 1].date))
  check('最新点接近当前净值', Math.abs(nav.points[nav.points.length - 1].nav - portfolio.holdings[0].nav) < 0.05, `${nav.points[nav.points.length - 1].nav} vs ${portfolio.holdings[0].nav}`)
  const all = await api.getNavHistory('161725', 'all')
  check('all 区间不少于 180 个点', all.points.length >= 180)
  await expectThrows('range 非法 → 报错', () => api.getNavHistory('161725', 'abc'))

  console.log('\n[导入导出]')
  const exported = await api.exportData()
  eq('导出含 6 只基金', exported.funds.length, 6)
  eq('导出含 20 笔流水', exported.trades.length, 20)
  await api.clearData()
  eq('清空后 0 只基金', (await listFundRecords()).length, 0)
  eq('清空后 0 笔流水', (await listTrades()).length, 0)
  const imported = await api.importData(exported)
  eq('导入回 6 / 20', imported, { importedFunds: 6, importedTrades: 20 })
  await expectThrows('导入空内容 → 报错', () => api.importData({ funds: [], trades: [] }))
  await expectThrows('导入坏记录 → 报错并指出位置', () => api.importData({ funds: [{ foo: 1 }], trades: [] }))

  console.log('\n[设置]')
  const s = await api.putSettings({ pairMaxGapDays: 9999, refreshSeconds: 1 })
  eq('pairMaxGapDays 夹到 180', s.pairMaxGapDays, 180)
  eq('refreshSeconds 夹到 5', s.refreshSeconds, 5)

  console.log(`\n${failed === 0 ? 'SMOKE_OK' : `SMOKE_FAIL: ${failed} 项失败`}\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\nSMOKE_CRASH:', err)
  process.exit(1)
})
