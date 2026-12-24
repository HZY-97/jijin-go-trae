/**
 * 本地账本：基金档案 / 交易流水 / 应用设置，全部落在 KV 存储里。
 *
 * 基金档案与设置各自是一个 JSON 数组，读 → 改 → 整体写回；
 * 交易流水按基金分片（`ledger:trades:{code}` + 索引），记一笔只动那一片。
 */

import type { AppSettings, FeeProfile, Fund, FundRecord, Trade } from '../types'
import { getKv } from './platform'

const KEYS = {
  funds: 'ledger:funds',
  /** 旧版本的整块流水，只在迁移时读一次 */
  trades: 'ledger:trades',
  /** 分片索引：有哪些基金有流水 */
  tradeIndex: 'ledger:trades:index',
  settings: 'ledger:settings',
} as const

export const DEFAULT_SETTINGS: AppSettings = {
  autoRefresh: true,
  refreshSeconds: 30,
  remindTier: true,
}

export function nowIso(): string {
  return new Date().toISOString()
}

/* ============================================================
   账本版本

   任何改动基金档案或流水的写操作都会让版本 +1。
   上层据此判断「账本变没变」—— 成本曲线这类重计算可以按版本缓存。
   只在进程内有效：缓存本身也是进程内的，重启后一起归零。
   （注意：不在 writeJson 里 +1 —— 行情缓存层也用它）
   ============================================================ */

let revision = 0

export function getRevision(): number {
  return revision
}

/* ============================================================
   通用 JSON 读写（缓存层也用）
   ============================================================ */

export async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await (await getKv()).get(key)
  if (raw == null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  await (await getKv()).set(key, JSON.stringify(value))
}

/* ============================================================
   设置
   ============================================================ */

export async function getSettings(): Promise<AppSettings> {
  const saved = await readJson<Partial<AppSettings>>(KEYS.settings, {})
  // 只保留已知字段 —— 旧版本存档里的废弃字段（如做 T 配对窗口）不该再被写回
  const known: AppSettings = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(known) as (keyof AppSettings)[]) {
    const value = saved[key]
    if (value != null) known[key] = value as never
  }
  return known
}

/** 只接受已知字段，并夹到合法区间（对应原后端 pydantic 的校验） */
export async function putSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings()
  const next = { ...current }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
    const value = patch[key]
    if (value == null) continue
    if (typeof value === 'number') {
      next[key] = clamp(key, value) as never
    } else {
      next[key] = value as never
    }
  }
  await writeJson(KEYS.settings, next)
  return next
}

const RANGES: Partial<Record<keyof AppSettings, [number, number]>> = {
  refreshSeconds: [5, 3600],
}

function clamp(key: keyof AppSettings, value: number): number {
  const range = RANGES[key]
  return range ? Math.min(range[1], Math.max(range[0], value)) : value
}

/* ============================================================
   基金档案
   ============================================================ */

export async function listFundRecords(): Promise<FundRecord[]> {
  return readJson<FundRecord[]>(KEYS.funds, [])
}

export async function getFundRecord(code: string): Promise<FundRecord | null> {
  return (await listFundRecords()).find((r) => r.fund.code === code) ?? null
}

export async function upsertFundRecord(record: FundRecord): Promise<FundRecord> {
  const items = await listFundRecords()
  const idx = items.findIndex((r) => r.fund.code === record.fund.code)
  const next: FundRecord = { ...record, updatedAt: nowIso() }
  if (idx >= 0) items[idx] = next
  else items.push(next)
  await writeJson(KEYS.funds, items)
  revision++
  return next
}

export async function deleteFundRecord(code: string): Promise<boolean> {
  const items = await listFundRecords()
  const next = items.filter((r) => r.fund.code !== code)
  await writeJson(KEYS.funds, next)
  revision++
  return next.length !== items.length
}

/** 供导入：直接整体写入，不做字段补全 */
export async function replaceFunds(items: FundRecord[]): Promise<void> {
  await writeJson(KEYS.funds, items)
  revision++
}

/** 供导入：按 code 合并（已有的更新，新的追加），只整体写一次 */
export async function mergeFunds(items: FundRecord[]): Promise<void> {
  if (!items.length) return
  const all = await listFundRecords()
  const at = new Map(all.map((r, i) => [r.fund.code, i]))
  const next = [...all]
  for (const item of items) {
    const record: FundRecord = { ...item, updatedAt: nowIso() }
    const i = at.get(record.fund.code)
    if (i === undefined) {
      at.set(record.fund.code, next.length)
      next.push(record)
    } else {
      next[i] = record
    }
  }
  await writeJson(KEYS.funds, next)
  revision++
}

/* ============================================================
   交易流水（按基金分片）

   每只基金的流水存一片 `ledger:trades:{code}`，索引 `ledger:trades:index`
   记录有哪些分片 —— 记一笔只读写该基金那一片，不再整本读写。
   片内保持录入顺序，所以同日多笔的先后关系与旧整块一致。
   ============================================================ */

const tradeShardKey = (code: string) => `ledger:trades:${code}`

interface TradeIndex {
  version: 2
  codes: string[]
}

async function readIndex(): Promise<TradeIndex | null> {
  const raw = await readJson<TradeIndex | null>(KEYS.tradeIndex, null)
  if (!raw || !Array.isArray(raw.codes)) return null
  return { version: 2, codes: raw.codes.filter((c): c is string => typeof c === 'string') }
}

async function writeIndex(codes: string[]): Promise<void> {
  await writeJson(KEYS.tradeIndex, { version: 2, codes } satisfies TradeIndex)
}

function groupByFund(items: Trade[]): Map<string, Trade[]> {
  const map = new Map<string, Trade[]>()
  for (const t of items) {
    const list = map.get(t.fundCode)
    if (list) list.push(t)
    else map.set(t.fundCode, [t])
  }
  return map
}

/** 串行化写操作 —— 并发写同一片会互相覆盖 */
let queue: Promise<unknown> = Promise.resolve()
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn)
  queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * 旧版本把全部流水存在一个 key 里。按基金拆片、写索引、清空旧 key；
 * 幂等 —— 中途失败下次会重跑。调用方需自己持有写锁。
 */
async function migrateLegacyTrades(): Promise<void> {
  const legacy = await readJson<Trade[]>(KEYS.trades, [])
  if (!legacy.length) {
    if (!(await readIndex())) await writeIndex([])
    return
  }
  const byCode = groupByFund(legacy)
  for (const [code, items] of byCode) await writeJson(tradeShardKey(code), items)
  await writeIndex([...byCode.keys()])
  await writeJson(KEYS.trades, [])
}

/** 读路径用：加锁跑一次迁移 */
function ensureMigrated(): Promise<void> {
  return exclusive(migrateLegacyTrades)
}

export async function listTrades(): Promise<Trade[]> {
  await ensureMigrated()
  const index = await readIndex()
  if (!index) return []
  const shards = await Promise.all(
    index.codes.map((code) => readJson<Trade[]>(tradeShardKey(code), [])),
  )
  return shards.flat()
}

/** 只读一只基金那一片 —— 详情页、记一笔的赎回费测算都走这里 */
export async function listTradesByFund(code: string): Promise<Trade[]> {
  await ensureMigrated()
  return readJson<Trade[]>(tradeShardKey(code), [])
}

/** 不给 fundCode 时会扫全部分片，调用方能提供就尽量给 */
export async function getTrade(tradeId: string, fundCode?: string): Promise<Trade | null> {
  const items = fundCode ? await listTradesByFund(fundCode) : await listTrades()
  return items.find((t) => t.id === tradeId) ?? null
}

export async function upsertTrade(trade: Trade): Promise<Trade> {
  return exclusive(async () => {
    await migrateLegacyTrades()
    const items = await readJson<Trade[]>(tradeShardKey(trade.fundCode), [])
    const idx = items.findIndex((t) => t.id === trade.id)
    if (idx >= 0) items[idx] = trade
    else items.push(trade)
    await writeJson(tradeShardKey(trade.fundCode), items)

    const index = await readIndex()
    const codes = index?.codes ?? []
    if (!codes.includes(trade.fundCode)) await writeIndex([...codes, trade.fundCode])
    revision++
    return trade
  })
}

export async function deleteTrade(tradeId: string, fundCode?: string): Promise<boolean> {
  return exclusive(async () => {
    await migrateLegacyTrades()
    const index = await readIndex()
    const codes = fundCode ? [fundCode] : (index?.codes ?? [])
    for (const code of codes) {
      const items = await readJson<Trade[]>(tradeShardKey(code), [])
      const next = items.filter((t) => t.id !== tradeId)
      if (next.length === items.length) continue
      await writeJson(tradeShardKey(code), next)
      revision++
      return true
    }
    return false
  })
}

/** 删掉一只基金的整片流水，返回删了多少笔 */
export async function deleteTradesByFund(code: string): Promise<number> {
  return exclusive(async () => {
    await migrateLegacyTrades()
    const items = await readJson<Trade[]>(tradeShardKey(code), [])
    const index = await readIndex()
    await writeJson(tradeShardKey(code), [])
    await writeIndex((index?.codes ?? []).filter((c) => c !== code))
    revision++
    return items.length
  })
}

export async function replaceTrades(items: Trade[]): Promise<void> {
  return exclusive(async () => {
    await migrateLegacyTrades()
    const index = await readIndex()
    const byCode = groupByFund(items)
    // 新数据里没有的旧分片要清空，否则会残留在存储里
    for (const code of index?.codes ?? []) {
      if (!byCode.has(code)) await writeJson(tradeShardKey(code), [])
    }
    for (const [code, list] of byCode) await writeJson(tradeShardKey(code), list)
    await writeIndex([...byCode.keys()])
    revision++
  })
}

/** 供导入：按 id 合并（已有的覆盖、新的追加），每片只写一次 */
export async function mergeTrades(items: Trade[]): Promise<void> {
  return exclusive(async () => {
    await migrateLegacyTrades()
    if (!items.length) return
    const index = await readIndex()
    const codes = new Set(index?.codes ?? [])
    for (const [code, incoming] of groupByFund(items)) {
      const existing = await readJson<Trade[]>(tradeShardKey(code), [])
      const at = new Map(existing.map((t, i) => [t.id, i]))
      const merged = [...existing]
      for (const t of incoming) {
        const i = at.get(t.id)
        if (i === undefined) {
          at.set(t.id, merged.length)
          merged.push(t)
        } else {
          merged[i] = t
        }
      }
      await writeJson(tradeShardKey(code), merged)
      codes.add(code)
    }
    await writeIndex([...codes])
    revision++
  })
}

/* ============================================================
   类型守卫（导入接口用）
   ============================================================ */

export function isFundRecord(value: unknown): value is FundRecord {
  if (!isObj(value) || !isObj(value.fund) || !isObj(value.fee)) return false
  const fund = value.fund as unknown as Partial<Fund>
  const fee = value.fee as unknown as Partial<FeeProfile>
  return (
    typeof fund.code === 'string' &&
    fund.code !== '' &&
    typeof fund.name === 'string' &&
    isNum(fee.subscribeRate) &&
    isNum(fee.dailyHoldRate) &&
    isNum(fee.minSubscribe) &&
    Array.isArray(fee.redeemTiers) &&
    fee.redeemTiers.every(
      (t) =>
        isObj(t) &&
        isNum(t.minDays) &&
        (t.maxDays === null || isNum(t.maxDays)) &&
        isNum(t.rate),
    )
  )
}

export function isTrade(value: unknown): value is Trade {
  if (!isObj(value)) return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' &&
    t.id !== '' &&
    typeof t.fundCode === 'string' &&
    t.fundCode !== '' &&
    typeof t.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
    (t.side === 'buy' || t.side === 'sell') &&
    isNum(t.shares) &&
    t.shares > 0 &&
    isNum(t.nav) &&
    t.nav >= 0 &&
    // amount / fee / feeRate 缺一不可 —— 缺了会让整本账的金额变成 NaN
    isNum(t.amount) &&
    isNum(t.fee) &&
    isNum(t.feeRate)
  )
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}
