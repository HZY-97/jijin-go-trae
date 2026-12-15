/**
 * 冒烟测试：内存 KV + 真实网络，把 组合计算 → 流水 CRUD → 费率抓取 → 导入导出 跑一遍。
 *
 *   npm run smoke
 *
 * 这一层验证的是「真的连得上天天基金 / 新浪」；纯逻辑分支由单元测试覆盖：
 *   npm test          （vitest，src/lib/__tests__/）
 *   npm run test:coverage
 */
import { DOMParser } from 'linkedom'
import { listFundRecords, listTrades } from '../src/lib/ledger'
import { detectPlatform } from '../src/lib/platform'
import * as api from '../src/lib/services'
import * as calc from '../src/lib/calc'
import { seedDemoData } from '../src/test/demoData'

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

  console.log('\n[演示数据]')
  await seedDemoData()
  eq('6 只基金', (await listFundRecords()).length, 6)
  eq('20 笔流水', (await listTrades()).length, 20)
  await seedDemoData()
  eq('重复写入不翻倍', (await listFundRecords()).length, 6)

  console.log('\n[组合计算（真实行情）]')
  const portfolio = await api.getPortfolio()
  console.log(
    `    source=${portfolio.meta.source} holdings=${portfolio.holdings.length} ` +
      `warnings=${portfolio.meta.warnings.length}`,
  )
  check('6 只持仓', portfolio.holdings.length === 6)
  check('成本曲线 91 个点', portfolio.costCurve.length === 91)
  // 天天基金偶尔限流，拿不到净值时会进降级模式 —— 这时下面的数值断言不适用
  const live = portfolio.meta.source === 'live'
  if (live) {
    check('每只持仓有净值日期', portfolio.holdings.every((h) => h.navDate !== ''))
  } else {
    console.log(`    (降级模式 source=${portfolio.meta.source}，跳过数值断言)`)
  }
  check('汇总市值 = 各持仓市值之和', Math.abs(portfolio.summary.marketValue - portfolio.holdings.reduce((s, h) => s + h.marketValue, 0)) < 0.01)
  check('当天涨跌幅已透传', portfolio.holdings.some((h) => h.dayChangePct !== undefined))
  if (portfolio.meta.warnings.length) console.log('    warnings:', portfolio.meta.warnings)

  console.log('\n[FIFO 批次（先进先出赎回）]')
  {
    // 纯计算逻辑由单元测试覆盖（src/lib/__tests__/calc.test.ts），
    // 这里只验证「服务层 → 账本 → 组合聚合」整条链路的结果自洽。
    const hs = portfolio.holdings.find((h) => h.fund.code === '161725')
    check('161725 有批次明细', (hs?.lots.length ?? 0) > 0, hs?.lots.length)
    check(
      '持有天数以最老剩余批次为准',
      hs !== undefined &&
        hs.lots.length > 0 &&
        hs.holdingDays === calc.daysBetween(hs.lots[0].date, portfolio.asOf),
      `${hs?.holdingDays} vs ${hs?.lots[0]?.date}`,
    )
    check(
      '批次按买入日期升序',
      (hs?.lots ?? []).every((l, i, a) => i === 0 || l.date >= a[i - 1].date),
    )
    check(
      '总盈亏 = 浮动盈亏 + 已实现盈亏',
      Math.abs(
        portfolio.summary.totalProfit -
          (portfolio.summary.profit + portfolio.summary.realizedProfit),
      ) < 0.01,
    )

    // 卖出份额超过持仓 → 报错
    await expectThrows('卖出份额超过持仓 → 报错', () =>
      api.createTrade({
        fundCode: '161725',
        date: '2026-12-01',
        side: 'sell',
        shares: 999999,
        nav: 0.6,
      }),
    )
  }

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
  eq('卖出按 FIFO 最老批次匹配档位（≥30 天 → 0%）', sold.feeRate, 0)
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

  check('费率档案已抓到', (await listFundRecords()).every((r) => r.fee.redeemTiers.length > 0))

  console.log('\n[历史净值]')
  const nav = await api.getNavHistory('161725', '180')
  check('180 日区间 180 个点', nav.points.length === 180, nav.points.length)
  check('按日期升序', nav.points.every((p, i, a) => i === 0 || p.date > a[i - 1].date))
  // 对齐到同一只基金再比，别假设 holdings[0] 一定是它
  const target = portfolio.holdings.find((h) => h.fund.code === '161725')
  check(
    '最新点接近当前净值',
    !live || !target || Math.abs(nav.points[nav.points.length - 1].nav - target.nav) < 0.05,
    `${nav.points[nav.points.length - 1].nav} vs ${target?.nav}`,
  )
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
  const s = await api.putSettings({ refreshSeconds: 9999 })
  eq('refreshSeconds 夹到 3600', s.refreshSeconds, 3600)
  const s2 = await api.putSettings({ refreshSeconds: 1 })
  eq('refreshSeconds 夹到 5', s2.refreshSeconds, 5)

  console.log(`\n${failed === 0 ? 'SMOKE_OK' : `SMOKE_FAIL: ${failed} 项失败`}\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\nSMOKE_CRASH:', err)
  process.exit(1)
})
