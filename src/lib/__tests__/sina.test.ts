import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 新浪财经指数行情。
 *
 * 新浪返回的是 GBK 编码，必须带 Referer，浏览器不支持 gbk 标签时会静默降级 ——
 * 这些都靠下面的用例钉住。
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

import * as sina from '../datasources/sina'

const enc = (s: string) => new TextEncoder().encode(s)

/** 「沪深300」的 GBK 字节（UTF-8 解出来是乱码，正好验证解码路径） */
const GBK_HS300 = new Uint8Array([187, 166, 201, 238, 51, 48, 48])
/** 「深证成指」的 GBK 字节 */
const GBK_SZZCZ = new Uint8Array([201, 238, 214, 164, 179, 201, 214, 184])

/** 按新浪的字段顺序拼一行：名称,今开,昨收,现价,...,日期,时间 */
function sinaLine(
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

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

beforeEach(() => {
  store.clear()
  getBytes.mockReset()
})

/* ============================================================
   正常解析
   ============================================================ */

describe('fetchIndices', () => {
  it('解析 GBK 编码的指数行情', async () => {
    getBytes.mockResolvedValue(
      concat(
        sinaLine('sh000300', GBK_HS300, { open: 3900, prev: 3880, price: 3920 }),
        enc('\n'),
        sinaLine('sz399001', GBK_SZZCZ, { open: 10480, prev: 10480.2, price: 10500.5 }),
      ),
    )
    const r = await sina.fetchIndices()
    expect(r.data.indices).toHaveLength(2)

    const hs300 = r.data.indices[0]
    expect(hs300.code).toBe('sh000300')
    expect(hs300.name).toBe('沪深300') // GBK 解码正确，不是乱码
    expect(hs300.price).toBe(3920)
    expect(hs300.change).toBe(40)
    expect(hs300.changePct).toBeCloseTo(1.0309, 4)
    expect(r.data.updatedAt).toBe('2026-12-03 15:00:00')
  })

  it('开盘前现价为 0 时沿用昨收（避免算出 -100%）', async () => {
    getBytes.mockResolvedValue(sinaLine('sh000300', GBK_HS300, { prev: 3880, price: 0 }))
    const r = await sina.fetchIndices()
    expect(r.data.indices[0].price).toBe(3880)
    expect(r.data.indices[0].change).toBe(0)
    expect(r.data.indices[0].changePct).toBe(0)
  })

  it('昨收为 0 时涨跌幅为 0', async () => {
    getBytes.mockResolvedValue(sinaLine('sh000300', GBK_HS300, { prev: 0, price: 100 }))
    const r = await sina.fetchIndices()
    expect(r.data.indices[0].changePct).toBe(0)
  })

  it('非法行被跳过，不影响其它行', async () => {
    getBytes.mockResolvedValue(
      concat(
        enc('这不是指数行情\n'),
        enc('var hq_str_sh000300="";\n'),
        enc('var hq_str_sh000300="字段太少";\n'),
        sinaLine('sh000300', GBK_HS300, { prev: 100, price: 101 }),
      ),
    )
    const r = await sina.fetchIndices()
    expect(r.data.indices).toHaveLength(1)
    expect(r.data.indices[0].code).toBe('sh000300')
  })

  it('全部无效时返回兜底快照（5 个指数，点位为 0）', async () => {
    getBytes.mockResolvedValue(enc('全是垃圾\n'))
    const r = await sina.fetchIndices()
    expect(r.data.indices).toHaveLength(sina.DEFAULT_INDEXES.length)
    expect(r.data.indices.every((i) => i.price === 0)).toBe(true)
    expect(r.data.updatedAt).toBe('')
    expect(r.error).toBeTruthy()
  })

  it('抓取失败时不抛错，交给上层兜底', async () => {
    getBytes.mockRejectedValue(new Error('403'))
    const r = await sina.fetchIndices()
    expect(r.data.indices).toHaveLength(sina.DEFAULT_INDEXES.length)
    expect(r.error).toBeTruthy()
  })

  it('命中缓存时不重复请求', async () => {
    getBytes.mockResolvedValue(sinaLine('sh000300', GBK_HS300))
    await sina.fetchIndices()
    const before = getBytes.mock.calls.length
    await sina.fetchIndices()
    expect(getBytes.mock.calls.length).toBe(before)
  })

  it('force=true 时强制刷新', async () => {
    getBytes.mockResolvedValue(sinaLine('sh000300', GBK_HS300))
    await sina.fetchIndices()
    const before = getBytes.mock.calls.length
    await sina.fetchIndices(true)
    expect(getBytes.mock.calls.length).toBeGreaterThan(before)
  })
})

describe('DEFAULT_INDEXES', () => {
  it('覆盖 5 个大盘指数', () => {
    expect(sina.DEFAULT_INDEXES.map(([c]) => c)).toEqual([
      'sh000300',
      'sz399001',
      'sz399006',
      'sh000905',
      'sh000016',
    ])
    expect(sina.DEFAULT_INDEXES.map(([, n]) => n)).toEqual([
      '沪深300',
      '深证成指',
      '创业板指',
      '中证500',
      '上证50',
    ])
  })
})

describe('TTL_INDEX', () => {
  it('指数缓存 60 秒（单位毫秒）', () => {
    expect(sina.TTL_INDEX).toBe(60 * 1000)
  })
})
