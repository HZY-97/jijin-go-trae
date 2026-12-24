import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 天天基金解析器。
 *
 * 解析器本质上是对第三方页面结构的强耦合 —— 所以这里用**真实页面的结构**做夹具，
 * 上游改版时这些测试会先红，而不是等到线上才发现费率悄悄解析成 0。
 */

const { store, getBytes } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  getBytes: vi.fn(),
}))

vi.mock('../ledger', () => ({
  readJson: async (key: string, fallback: unknown) => {
    const raw = store.get(key)
    if (raw == null) return fallback
    try {
      return JSON.parse(raw)
    } catch {
      return fallback
    }
  },
  writeJson: async (key: string, value: unknown) => {
    store.set(key, JSON.stringify(value))
  },
}))

vi.mock('../platform', () => ({
  detectPlatform: () => 'node',
  getHttp: async () => ({ getBytes }),
}))

import * as em from '../datasources/eastmoney'

const enc = (s: string) => new TextEncoder().encode(s)

/* ============================================================
   夹具：按真实页面结构裁剪的费率页
   ============================================================ */

const FEE_PAGE = `<html><body>
<div class="boxitem w790">
  <h4 class="t"><label class="left">申购起点</label></h4>
  <table class="w770 comm jjfl"><tbody>
    <tr><td class="th w110">申购起点</td><td class="w135">10.00元</td>
        <td class="th w110">定投起点</td><td class="w135">10.00元</td></tr>
  </tbody></table>
  <table class="w770 comm jjfl"><tbody>
    <tr><td class="th w110">管理费率</td><td class="w135">1.00%（每年）</td>
        <td class="th w110">托管费率</td><td class="w135">0.20%（每年）</td>
        <td class="th w110">销售服务费率</td><td class="w135">0.00%（每年）</td></tr>
  </tbody></table>
</div>
<div class="boxitem w790">
  <h4 class="t"><label class="left">申购费率</label><label class="right"></label></h4>
  <div class="space0"></div>
  <table class="w650 comm jjfl">
    <thead><tr><th class="first je">适用金额</th><th class="last fl">原费率 | 天天基金优惠费率</th></tr></thead>
    <tbody>
      <tr><td class="">小于50万元</td><td><strike class='gray'>1.00%</strike>&nbsp;&nbsp;|&nbsp;&nbsp;0.10%</td></tr>
      <tr><td class="">50万元(含)－100万元</td><td><strike class='gray'>0.60%</strike>&nbsp;&nbsp;|&nbsp;&nbsp;0.10%</td></tr>
    </tbody>
  </table>
</div>
<div class="boxitem w790">
  <h4 class="t"><label class="left">赎回费率<a name="shfl"></a></label><label class="right"></label></h4>
  <div class="space0"></div>
  <table class="w650 comm jjfl">
    <thead><tr><th class="first je">适用期限</th><th class="last fl">赎回费率</th></tr></thead>
    <tbody>
      <tr><td>小于7天</td><td>1.50%</td></tr>
      <tr><td>大于等于7天，小于365天</td><td>0.50%</td></tr>
      <tr><td>大于等于365天，小于730天</td><td>0.25%</td></tr>
      <tr><td>大于等于730天</td><td>0.00%</td></tr>
    </tbody>
  </table>
</div>
</body></html>`

const BASIC_PAYLOAD = {
  Datas: {
    FCODE: '161725',
    SHORTNAME: '招商中证白酒指数(LOF)A',
    FTYPE: '指数型-股票',
    JJGS: '招商基金',
    DWJZ: '0.5892',
    FSRQ: '2026-12-03',
    LJJZ: '2.1234',
    RZDF: '1.23',
    RATE: '0.12%',
    SOURCERATE: '1.00%',
    MINSG: '10',
    SGZT: '开放申购',
    SHZT: '开放赎回',
    RISKLEVEL: '4',
  },
}

const EXPENSE_PAYLOAD = {
  Datas: { MGREXP: '1.00%', TRUSTEXP: '0.20%', SALESEXP: '0.00%' },
}

/** pingzhongdata 的净值序列（x 是北京时间零点对应的 epoch） */
const PINGZHONG_JS = `var fS_name = "招商中证白酒指数(LOF)A";
var Data_netWorthTrend = [{"x":1704067200000,"y":1.0,"equityReturn":"0.50"},{"x":1704153600000,"y":1.1,"equityReturn":"1.20"}];
var Data_ACWorthTrend = [[1704067200000,2.0],[1704153600000,2.1]];`

const LSJZ_PAYLOAD = {
  Data: {
    LSJZList: [
      { FSRQ: '2026-12-02', DWJZ: '0.5800', LJJZ: '2.1100', JZZZL: '0.50' },
      { FSRQ: '2026-12-03', DWJZ: '0.5892', LJJZ: '2.1234', JZZZL: '1.23' },
    ],
  },
}

/** 按 URL 分发响应 */
function route(over: { pingzhong?: () => Uint8Array; lsjz?: () => Uint8Array } = {}) {
  getBytes.mockImplementation(async (url: string) => {
    if (url.includes('FundMNBasicInformation')) return enc(JSON.stringify(BASIC_PAYLOAD))
    if (url.includes('FundMNDetailInformation')) return enc(JSON.stringify(EXPENSE_PAYLOAD))
    if (url.includes('pingzhongdata')) {
      if (over.pingzhong) return over.pingzhong()
      return enc(PINGZHONG_JS)
    }
    if (url.includes('lsjz')) {
      if (over.lsjz) return over.lsjz()
      return enc(JSON.stringify(LSJZ_PAYLOAD))
    }
    if (url.includes('jjfl_')) return enc(FEE_PAGE)
    throw new Error(`未预期的请求 ${url}`)
  })
}

beforeEach(() => {
  store.clear()
  getBytes.mockReset()
  route()
})

/* ============================================================
   parsePct
   ============================================================ */

describe('parsePct', () => {
  it('解析百分数', () => {
    expect(em.parsePct('1.00%')).toBe(1)
    expect(em.parsePct('0.15%')).toBe(0.15)
    expect(em.parsePct('1%')).toBe(1)
    expect(em.parsePct(' 2.5 %')).toBe(2.5)
  })

  it('全角括号不影响取值', () => {
    expect(em.parsePct('0.15%（原费率0.15%）')).toBe(0.15)
    expect(em.parsePct('1.00%（每年）')).toBe(1)
  })

  it('取第一个匹配（费率列表里原费率在前）', () => {
    expect(em.parsePct('1.00% | 0.10%')).toBe(1)
  })

  it('无百分号一律为 0', () => {
    expect(em.parsePct('---')).toBe(0)
    expect(em.parsePct('每笔300元')).toBe(0)
    expect(em.parsePct('')).toBe(0)
    expect(em.parsePct(null)).toBe(0)
    expect(em.parsePct(undefined)).toBe(0)
  })
})

/* ============================================================
   parseHoldingSpan
   ============================================================ */

describe('parseHoldingSpan', () => {
  it('解析各种期限文本', () => {
    expect(em.parseHoldingSpan('小于7天')).toEqual([0, 6])
    expect(em.parseHoldingSpan('小于等于6天')).toEqual([0, 6])
    expect(em.parseHoldingSpan('大于等于7天，小于365天')).toEqual([7, 364])
    expect(em.parseHoldingSpan('大于等于730天')).toEqual([730, null])
    expect(em.parseHoldingSpan('大于等于7天，小于2年')).toEqual([7, 729])
    expect(em.parseHoldingSpan('大于7天')).toEqual([8, null])
    expect(em.parseHoldingSpan('大于等于30天，小于等于90天')).toEqual([30, 90])
  })

  it('月按 30 天、年按 365 天折算', () => {
    expect(em.parseHoldingSpan('大于等于1年')).toEqual([365, null])
    expect(em.parseHoldingSpan('大于等于2月')).toEqual([60, null])
  })

  it('没有期限语义时返回 null', () => {
    expect(em.parseHoldingSpan('每笔300元')).toBeNull()
    expect(em.parseHoldingSpan('')).toBeNull()
  })

  it('忽略空格和全角逗号', () => {
    expect(em.parseHoldingSpan('大于等于 7 天，小于 365 天')).toEqual([7, 364])
    expect(em.parseHoldingSpan('大于等于7 天， 小于365 天')).toEqual([7, 364])
  })
})

/* ============================================================
   parseBasic
   ============================================================ */

describe('parseBasic', () => {
  it('解析基本信息', () => {
    const info = em.parseBasic('161725', BASIC_PAYLOAD)
    expect(info.name).toBe('招商中证白酒指数(LOF)A')
    expect(info.company).toBe('招商基金')
    expect(info.nav).toBe(0.5892)
    expect(info.navDate).toBe('2026-12-03')
    expect(info.accNav).toBe(2.1234)
    expect(info.changePct).toBe(1.23)
    expect(info.subscribeRate).toBe(0.12)
    expect(info.sourceRate).toBe(1)
    expect(info.minSubscribe).toBe(10)
  })

  it('分类取 FTYPE 的前缀', () => {
    expect(em.parseBasic('161725', BASIC_PAYLOAD).category).toBe('指数型')
  })

  it('未知分类原样返回', () => {
    const payload = { Datas: { ...BASIC_PAYLOAD.Datas, FTYPE: '商品型' } }
    expect(em.parseBasic('x', payload).category).toBe('商品型')
  })

  it('Datas 为空时抛错', () => {
    expect(() => em.parseBasic('161725', { Datas: {} })).toThrow()
    expect(() => em.parseBasic('161725', {})).toThrow()
  })

  it('缺字段时降级为默认值', () => {
    const info = em.parseBasic('x', { Datas: { SHORTNAME: '只有名字' } })
    expect(info.name).toBe('只有名字')
    expect(info.nav).toBe(0)
    expect(info.changePct).toBe(0)
    expect(info.subscribeRate).toBe(0)
  })
})

/* ============================================================
   parseFeePage —— 按真实页面结构解析
   ============================================================ */

describe('parseFeePage', () => {
  it('解析赎回费阶梯', () => {
    const page = em.parseFeePage(FEE_PAGE)
    expect(page.redeemTiers).toEqual([
      { minDays: 0, maxDays: 6, rate: 1.5 },
      { minDays: 7, maxDays: 364, rate: 0.5 },
      { minDays: 365, maxDays: 729, rate: 0.25 },
      { minDays: 730, maxDays: null, rate: 0 },
    ])
  })

  it('申购费率取优惠费率（单元格是「原费率 | 折后费率」）', () => {
    expect(em.parseFeePage(FEE_PAGE).subscribeRate).toBe(0.1)
  })

  it('解析申购起点', () => {
    expect(em.parseFeePage(FEE_PAGE).minSubscribe).toBe(10)
  })

  it('每日持有成本 = 管理费 + 托管费 + 销售服务费', () => {
    expect(em.parseFeePage(FEE_PAGE).dailyHoldRate).toBeCloseTo(1.2, 4)
  })

  it('页面结构不认识时返回空值而不是崩', () => {
    const page = em.parseFeePage('<html><body><p>页面改版了</p></body></html>')
    expect(page.redeemTiers).toEqual([])
    expect(page.subscribeRate).toBeNull()
    expect(page.minSubscribe).toBeNull()
    expect(page.dailyHoldRate).toBeNull()
  })

  it('三项运作费用都缺失时 dailyHoldRate 为 null', () => {
    const html = '<html><body><h4>赎回费率</h4><table><tr><td>小于7天</td><td>1.5%</td></tr></table></body></html>'
    expect(em.parseFeePage(html).dailyHoldRate).toBeNull()
  })
})

/* ============================================================
   fetchBasic / fetchNavHistory / fetchFeeProfile
   ============================================================ */

describe('fetchBasic', () => {
  it('抓取并解析基本信息', async () => {
    const r = await em.fetchBasic('161725')
    expect(r.stale).toBe(false)
    expect(r.data?.name).toContain('白酒')
  })

  it('第二次命中缓存不再发请求', async () => {
    await em.fetchBasic('161725')
    const before = getBytes.mock.calls.length
    await em.fetchBasic('161725')
    expect(getBytes.mock.calls.length).toBe(before)
  })

  it('force=true 时强制刷新', async () => {
    await em.fetchBasic('161725')
    const before = getBytes.mock.calls.length
    await em.fetchBasic('161725', true)
    expect(getBytes.mock.calls.length).toBeGreaterThan(before)
  })
})

describe('fetchNavHistory', () => {
  it('解析 pingzhongdata 的净值序列', async () => {
    const r = await em.fetchNavHistory('161725')
    expect(r.data).toHaveLength(2)
    expect(r.data?.[0]).toEqual({ date: '2024-01-01', nav: 1, accNav: 2, changePct: 0.5 })
    expect(r.data?.[1]).toEqual({ date: '2024-01-02', nav: 1.1, accNav: 2.1, changePct: 1.2 })
  })

  it('按日期升序', async () => {
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('pingzhongdata')) {
        return enc(
          'var Data_netWorthTrend = [{"x":1704153600000,"y":1.1},{"x":1704067200000,"y":1.0}];',
        )
      }
      throw new Error('不该走到这里')
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2024-01-01', '2024-01-02'])
  })

  it('JS 变量值里的方括号不会提前截断', async () => {
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('pingzhongdata')) {
        return enc('var Data_netWorthTrend = [{"x":1704067200000,"y":1.0,"note":"a]b"}];')
      }
      throw new Error('不该走到这里')
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data).toHaveLength(1)
    expect(r.data?.[0].nav).toBe(1)
  })

  it('pingzhongdata 失败时降级到 lsjz 分页接口', async () => {
    route({
      pingzhong: () => {
        throw new Error('pingzhongdata 挂了')
      },
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2026-12-02', '2026-12-03'])
    expect(r.data?.[1].accNav).toBe(2.1234)
  })

  it('两条路都拿不到时抛错', async () => {
    route({
      pingzhong: () => {
        throw new Error('挂了')
      },
      lsjz: () => {
        throw new Error('也挂了')
      },
    })
    // 数据源层的契约：永不抛错，失败时 data 为 null、错误进 error
    const r = await em.fetchNavHistory('161725')
    expect(r.data).toBeNull()
    expect(r.error).toBeTruthy()
  })

  it('JS 变量不是数组时降级到 lsjz（而不是抛类型错误）', async () => {
    route({
      pingzhong: () => enc('var Data_netWorthTrend = 123;'),
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2026-12-02', '2026-12-03'])
  })

  it('JS 变量是对象时同样降级', async () => {
    route({
      pingzhong: () => enc('var Data_netWorthTrend = {"a":1};'),
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2026-12-02', '2026-12-03'])
  })

  it('JS 变量未闭合时降级而不是崩', async () => {
    route({
      pingzhong: () => enc('var Data_netWorthTrend = [{"x":1704067200000,"y":1.0'),
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2026-12-02', '2026-12-03'])
  })

  it('JS 里没有净值变量时降级', async () => {
    route({
      pingzhong: () => enc('var fS_name = "只有名字";'),
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data?.map((p) => p.date)).toEqual(['2026-12-02', '2026-12-03'])
  })

  it('lsjz 里缺 FSRQ 的记录被跳过', async () => {
    route({
      pingzhong: () => {
        throw new Error('挂了')
      },
      lsjz: () =>
        enc(
          JSON.stringify({
            Data: { LSJZList: [{ DWJZ: '1.0' }, { FSRQ: '2026-12-03', DWJZ: '0.5892' }] },
          }),
        ),
    })
    const r = await em.fetchNavHistory('161725')
    expect(r.data).toHaveLength(1)
  })
})

describe('fetchFeeProfile', () => {
  it('组装完整费率档案', async () => {
    const r = await em.fetchFeeProfile('161725')
    expect(r.stale).toBe(false)
    expect(r.data?.subscribeRate).toBe(0.1)
    expect(r.data?.dailyHoldRate).toBeCloseTo(1.2, 4)
    expect(r.data?.minSubscribe).toBe(10)
    expect(r.data?.redeemTiers).toHaveLength(4)
  })

  it('费率页没有运作费用时回退到接口返回的合计', async () => {
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('jjfl_')) {
        return enc(
          '<html><body><h4><label>赎回费率</label></h4><table><tbody>' +
            '<tr><td>小于7天</td><td>1.50%</td></tr></tbody></table></body></html>',
        )
      }
      if (url.includes('FundMNBasicInformation')) return enc(JSON.stringify(BASIC_PAYLOAD))
      if (url.includes('FundMNDetailInformation')) return enc(JSON.stringify(EXPENSE_PAYLOAD))
      throw new Error(`未预期的请求 ${url}`)
    })
    const r = await em.fetchFeeProfile('161725')
    expect(r.data?.dailyHoldRate).toBeCloseTo(1.2, 4) // 1.00 + 0.20 + 0.00
  })

  it('页面解析不到档位时抛错', async () => {
    getBytes.mockImplementation(async (url: string) => {
      if (url.includes('jjfl_')) return enc('<html><body>改版了</body></html>')
      if (url.includes('FundMNBasicInformation')) return enc(JSON.stringify(BASIC_PAYLOAD))
      if (url.includes('FundMNDetailInformation')) return enc(JSON.stringify(EXPENSE_PAYLOAD))
      throw new Error(`未预期的请求 ${url}`)
    })
    const r = await em.fetchFeeProfile('161725')
    expect(r.data).toBeNull()
    expect(r.error).toContain('未解析到赎回费阶梯')
  })
})

describe('TTL 常量', () => {
  it('分层合理（单位毫秒）', () => {
    expect(em.TTL_QUOTE).toBe(10 * 60 * 1000)
    expect(em.TTL_NAV_HISTORY).toBe(6 * 3600 * 1000)
    expect(em.TTL_FEE).toBe(7 * 24 * 3600 * 1000)
  })
})
