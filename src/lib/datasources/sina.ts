/**
 * 新浪财经指数行情（GBK 编码，必须带 Referer 否则 403）。
 */

import type { MarketSnapshot } from '../../types'
import * as base from './base'

// TTL 单位是毫秒（base.cached 用 Date.now() 差值比较）
export const TTL_INDEX = 60 * 1000 // 大盘指数：60 秒

const INDEX_URL = 'https://hq.sinajs.cn/list={codes}'
const INDEX_HEADERS = { Referer: 'https://finance.sina.com.cn/' }

export const DEFAULT_INDEXES: [code: string, name: string][] = [
  ['sh000300', '沪深300'],
  ['sz399001', '深证成指'],
  ['sz399006', '创业板指'],
  ['sh000905', '中证500'],
  ['sh000016', '上证50'],
]

interface ParsedLine {
  code: string
  name: string
  price: number
  change: number
  changePct: number
  updatedAt: string
}

function parseLine(line: string): ParsedLine | null {
  const m = /^var hq_str_(\w+)="(.*)";$/.exec(line.trim())
  if (!m) return null
  const [, code, payload] = m
  if (!payload) return null
  const parts = payload.split(',')
  if (parts.length < 6) return null

  const name = parts[0]
  const prevClose = Number(parts[2])
  let price = Number(parts[3])
  if (!Number.isFinite(prevClose) || !Number.isFinite(price)) return null

  // 开盘前新浪对部分指数返回现价 0（只有昨收），此时沿用昨收，避免算出 -100%
  if (price <= 0) price = prevClose
  const change = round4(price - prevClose)
  const changePct = prevClose ? round4((change / prevClose) * 100) : 0
  const date = parts[30] ?? ''
  const time = parts[31] ?? ''
  return {
    code,
    name,
    price,
    change,
    changePct,
    updatedAt: `${date} ${time}`.trim(),
  }
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

export interface SnapshotResult {
  data: MarketSnapshot
  stale: boolean
  error: string | null
}

export function fetchIndices(force = false): Promise<SnapshotResult> {
  return (async () => {
    const result = await base.cached(
      new base.DiskCache('index', TTL_INDEX),
      async (): Promise<MarketSnapshot> => {
        const codes = DEFAULT_INDEXES.map(([c]) => c).join(',')
        const raw = await base.getBytes(INDEX_URL.replace('{codes}', codes), INDEX_HEADERS)
        const text = new TextDecoder('gbk').decode(raw)

        const indices = []
        let updatedAt = ''
        for (const line of text.split('\n')) {
          const item = parseLine(line)
          if (!item) continue
          if (!updatedAt && item.updatedAt) updatedAt = item.updatedAt
          indices.push({
            code: item.code,
            name: item.name,
            price: item.price,
            change: item.change,
            changePct: item.changePct,
          })
        }
        if (!indices.length) throw new base.SourceError('指数行情解析失败')
        return { indices, updatedAt }
      },
      force,
    )

    // 兜底：用默认名称构造空快照，避免页面崩掉
    const data =
      result.data ??
      ({
        indices: DEFAULT_INDEXES.map(([code, name]) => ({ code, name, price: 0, change: 0, changePct: 0 })),
        updatedAt: '',
      } satisfies MarketSnapshot)

    return { data, stale: result.stale, error: result.error }
  })()
}
