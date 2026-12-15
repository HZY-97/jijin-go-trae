/**
 * 测试夹具：天天基金 / 新浪财经的固定响应。
 *
 * 单元测试和渲染测试共用同一套数据 —— 这样测试不碰外网，
 * 上游改版时也不会让本地测试随机变红。
 */

export const enc = (s: string) => new TextEncoder().encode(s)

/* ============================================================
   天天基金
   ============================================================ */

export const BASIC_161725 = {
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
    SOURCERATE: '1.00%',
    MINSG: '10',
  },
}

export const BASIC_110022 = {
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

export const EXPENSE = {
  Datas: { MGREXP: '1.00%', TRUSTEXP: '0.20%', SALESEXP: '0.00%' },
}

/** 费率页（按真实页面结构裁剪） */
export const FEE_PAGE = `<html><body>
<table><tbody><tr><td class="th">申购起点</td><td>10.00元</td></tr></tbody></table>
<table><tbody><tr><td class="th">管理费率</td><td>1.00%（每年）</td>
<td class="th">托管费率</td><td>0.20%（每年）</td>
<td class="th">销售服务费率</td><td>0.00%（每年）</td></tr></tbody></table>
<h4><label>申购费率</label></h4>
<table><thead><tr><th>适用金额</th><th>费率</th></tr></thead><tbody>
<tr><td>小于50万元</td><td><strike>1.00%</strike>&nbsp;|&nbsp;0.10%</td></tr></tbody></table>
<h4><label>赎回费率</label></h4>
<table><tbody>
<tr><td>小于7天</td><td>1.50%</td></tr>
<tr><td>大于等于7天，小于365天</td><td>0.50%</td></tr>
<tr><td>大于等于365天</td><td>0.00%</td></tr></tbody></table>
</body></html>`

/**
 * pingzhongdata 的净值序列（x 是北京时间零点对应的 epoch）
 *
 * 两个点：2024-01-01 与 2026-02-20。后者落在演示流水的持有期内，
 * 用来验证卖出时自动查净值 + FIFO 赎回费分段。
 */
export const PINGZHONG = `var Data_netWorthTrend = [{"x":1704067200000,"y":0.5892,"equityReturn":"1.23"},{"x":1771516800000,"y":0.62,"equityReturn":"0.51"}];
var Data_ACWorthTrend = [[1704067200000,2.1234],[1771516800000,2.1871]];`

/* ============================================================
   新浪财经（GBK）
   ============================================================ */

/** 「沪深300」的 GBK 字节 */
export const GBK_HS300 = new Uint8Array([187, 166, 201, 238, 51, 48, 48])

/** 按新浪字段顺序拼一行：名称,今开,昨收,现价,...,日期,时间 */
export function sinaLine(
  code: string,
  nameBytes: Uint8Array,
  opts: { open?: number; prev?: number; price?: number } = {},
): Uint8Array {
  const open = opts.open ?? 100
  const prev = opts.prev ?? 100
  const price = opts.price ?? 100
  const fillers = Array(26).fill('0.00').join(',')
  const head = enc(`var hq_str_${code}="`)
  const tail = enc(
    `,${open.toFixed(2)},${prev.toFixed(2)},${price.toFixed(2)},${fillers},2026-12-03,15:00:00";`,
  )
  const out = new Uint8Array(head.length + nameBytes.length + tail.length)
  out.set(head, 0)
  out.set(nameBytes, head.length)
  out.set(tail, head.length + nameBytes.length)
  return out
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/* ============================================================
   按 URL 分发
   ============================================================ */

/**
 * 造一个按 URL 返回固定响应的 fetch。
 * @param over 每个数据源可以单独覆盖（返回函数即抛错，模拟抓取失败）
 */
export function routeFetch(
  over: {
    basic?: (code: string) => Uint8Array
    pingzhong?: () => Uint8Array
    lsjz?: () => Uint8Array
    fee?: () => Uint8Array
    index?: () => Uint8Array
  } = {},
): (url: string) => Promise<Uint8Array> {
  return async (url: string) => {
    if (url.includes('FundMNBasicInformation')) {
      if (over.basic) return over.basic(url)
      const code = /FCODE=(\d+)/.exec(url)?.[1] ?? '161725'
      return enc(
        JSON.stringify(code === '110022' ? BASIC_110022 : BASIC_161725),
      )
    }
    if (url.includes('FundMNDetailInformation')) return enc(JSON.stringify(EXPENSE))
    if (url.includes('pingzhongdata')) {
      if (over.pingzhong) return over.pingzhong()
      return enc(PINGZHONG)
    }
    if (url.includes('lsjz')) {
      if (over.lsjz) return over.lsjz()
      return enc(JSON.stringify({ Data: { LSJZList: [] } }))
    }
    if (url.includes('jjfl_')) {
      if (over.fee) return over.fee()
      return enc(FEE_PAGE)
    }
    if (url.includes('hq.sinajs.cn')) {
      if (over.index) return over.index()
      return concatBytes(sinaLine('sh000300', GBK_HS300, { prev: 3880, price: 3920 }), enc('\n'))
    }
    throw new Error(`未预期的请求 ${url}`)
  }
}
