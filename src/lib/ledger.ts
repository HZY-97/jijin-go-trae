/**
 * 本地账本：基金档案 / 交易流水 / 应用设置，全部落在 KV 存储里。
 * 每个集合是一个 JSON 数组，读 → 改 → 整体写回。
 */

import type { AppSettings, FeeProfile, Fund, FundRecord, Trade } from '../types'
import { getKv } from './platform'

const KEYS = {
  funds: 'ledger:funds',
  trades: 'ledger:trades',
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
  return next
}

export async function deleteFundRecord(code: string): Promise<boolean> {
  const items = await listFundRecords()
  const next = items.filter((r) => r.fund.code !== code)
  await writeJson(KEYS.funds, next)
  return next.length !== items.length
}

/** 供导入：直接整体写入，不做字段补全 */
export async function replaceFunds(items: FundRecord[]): Promise<void> {
  await writeJson(KEYS.funds, items)
}

/* ============================================================
   交易流水
   ============================================================ */

export async function listTrades(): Promise<Trade[]> {
  return readJson<Trade[]>(KEYS.trades, [])
}

export async function getTrade(tradeId: string): Promise<Trade | null> {
  return (await listTrades()).find((t) => t.id === tradeId) ?? null
}

export async function upsertTrade(trade: Trade): Promise<Trade> {
  const items = await listTrades()
  const idx = items.findIndex((t) => t.id === trade.id)
  if (idx >= 0) items[idx] = trade
  else items.push(trade)
  await writeJson(KEYS.trades, items)
  return trade
}

export async function deleteTrade(tradeId: string): Promise<boolean> {
  const items = await listTrades()
  const next = items.filter((t) => t.id !== tradeId)
  await writeJson(KEYS.trades, next)
  return next.length !== items.length
}

export async function replaceTrades(items: Trade[]): Promise<void> {
  await writeJson(KEYS.trades, items)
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
