/**
 * 天天基金 / 东方财富 数据源。
 *
 * - 基本信息与最新净值：fundmobapi FundMNBasicInformation / FundMNDetailInformation
 * - 历史净值：pingzhongdata（全量）为主，f10/lsjz（分页）为降级
 * - 费率档案（赎回费阶梯、申购起点、运作费用）：f10/jjfl_{code}.html，用 DOMParser 解析
 */

import type { FeeProfile, NavPoint } from '../../types'
import * as base from './base'

// TTL 单位是毫秒（base.cached 用 Date.now() 差值比较）
export const TTL_QUOTE = 10 * 60 * 1000 // 基金最新净值 / 涨跌幅：10 分钟
export const TTL_NAV_HISTORY = 6 * 3600 * 1000 // 历史净值序列：6 小时
export const TTL_FEE = 7 * 24 * 3600 * 1000 // 费率档案（合约条款，存得最久）：7 天

const MOBILE_API = 'https://fundmobapi.eastmoney.com/FundMNewApi'
const MOBILE_PARAMS = 'deviceid=1&plat=Iphone&product=EFund&version=6.2.8'
const PINGZHONG_URL = 'https://fund.eastmoney.com/pingzhongdata/{code}.js'
const LSJZ_URL = 'https://api.fund.eastmoney.com/f10/lsjz?fundCode={code}&pageIndex={page}&pageSize={size}'
const FEE_PAGE_URL = 'https://fundf10.eastmoney.com/jjfl_{code}.html'

const LSJZ_HEADERS = { Referer: 'https://fundf10.eastmoney.com/' }
const PINGZHONG_HEADERS = { Referer: 'https://fund.eastmoney.com/' }
const FEE_PAGE_HEADERS = { Referer: 'https://fund.eastmoney.com/' }

/** 历史净值最多缓存的点数：够「全部」区间看趋势，又不至于把存储撑太大 */
const MAX_NAV_POINTS = 1500

/** 天天基金的基金类型前缀 → 前端使用的粗分类 */
const CATEGORY_MAP: Record<string, string> = {
  指数型: '指数型',
  股票型: '股票型',
  混合型: '混合型',
  债券型: '债券型',
  QDII: 'QDII',
  货币型: '货币型',
  FOF: 'FOF',
}

/* ============================================================
   解析工具
   ============================================================ */

/** '1.00%' → 1；'---' / null → 0；'每笔300元' → 0 */
export function parsePct(text: string | null | undefined): number {
  if (!text) return 0
  const cleaned = text.replace(/（/g, '(').replace(/）/g, ')')
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(cleaned)
  return m ? Number(m[1]) : 0
}

function unitDays(amount: number, unit: string): number {
  if (unit === '月') return amount * 30
  if (unit === '年') return amount * 365
  return amount
}

/**
 * 赎回费阶梯的期限文本 → [minDays, maxDays]。
 * 支持「小于7天」「小于等于6天」「大于等于7天，小于365天」「大于等于730天」「大于等于7天，小于2年」。
 */
export function parseHoldingSpan(text: string): [number, number | null] | null {
  if (!text) return null
  const normalized = text.replace(/[ 　]/g, '').replace(/，/g, ',')
  if (!/[天日月年]/.test(normalized)) return null

  let lower = 0
  let upper: number | null = null

  let m = /大于等于(\d+)([天日月年])/.exec(normalized)
  if (m) lower = unitDays(Number(m[1]), m[2])
  else {
    m = /大于(\d+)([天日月年])/.exec(normalized)
    if (m) lower = unitDays(Number(m[1]), m[2]) + 1
  }

  m = /小于等于(\d+)([天日月年])/.exec(normalized)
  if (m) upper = unitDays(Number(m[1]), m[2])
  else {
    m = /小于(\d+)([天日月年])/.exec(normalized)
    if (m) upper = unitDays(Number(m[1]), m[2]) - 1
  }

  if (lower === 0 && upper === null) return null
  return [lower, upper]
}

/** 从 `var Data_netWorthTrend = [...]` 这类赋值里取出 JSON 值 */
function extractJsJson(text: string, varName: string): unknown {
  const m = new RegExp(`var\\s+${varName}\\s*=\\s*`).exec(text)
  if (!m) return null
  try {
    return readJsonValueAt(text, m.index + m[0].length)
  } catch {
    return null
  }
}

function readJsonValueAt(text: string, start: number): unknown {
  const first = text[start]
  if (first !== '[' && first !== '{') {
    const stop = indexOfMin(text.indexOf(';', start), text.indexOf('\n', start), text.length)
    return JSON.parse(text.slice(start, stop).trim())
  }
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') {
      depth--
      if (depth === 0) return JSON.parse(text.slice(start, i + 1))
    }
  }
  throw new base.SourceError('JS 变量值未闭合')
}

function indexOfMin(...values: number[]): number {
  return Math.min(...values.filter((v) => v >= 0))
}

/** pingzhongdata 的 x 是「北京时间零点」对应的 epoch，加 8 小时后取 UTC 日期才对得上 */
function epochToDate(epochMs: number): string {
  return new Date(epochMs + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

/* ============================================================
   基本信息与最新净值
   ============================================================ */

export interface BasicInfo {
  code: string
  name: string
  category: string
  company: string
  nav: number
  navDate: string
  accNav: number
  changePct: number
  subscribeRate: number
  sourceRate: number
  minSubscribe: number
  subscribeStatus: string
  redeemStatus: string
  riskLevel: string
}

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function parseBasic(code: string, payload: unknown): BasicInfo {
  const datas = ((payload as { Datas?: Record<string, unknown> })?.Datas) ?? {}
  if (Object.keys(datas).length === 0) throw new base.SourceError(`基金 ${code} 基本信息为空`)

  const ftype = String(datas.FTYPE ?? '')
  const category = ftype.includes('-') ? ftype.split('-')[0] : ftype
  return {
    code,
    name: String(datas.SHORTNAME || code),
    category: CATEGORY_MAP[category] ?? (category || '其他'),
    company: String(datas.JJGS ?? ''),
    nav: num(datas.DWJZ),
    navDate: String(datas.FSRQ ?? ''),
    accNav: num(datas.LJJZ),
    changePct: num(datas.RZDF),
    subscribeRate: parsePct(String(datas.RATE ?? '')),
    sourceRate: parsePct(String(datas.SOURCERATE ?? '')),
    minSubscribe: num(datas.MINSG),
    subscribeStatus: String(datas.SGZT ?? ''),
    redeemStatus: String(datas.SHZT ?? ''),
    riskLevel: String(datas.RISKLEVEL ?? ''),
  }
}

export function fetchBasic(code: string, force = false): Promise<base.Cached<BasicInfo>> {
  return base.cached(
    new base.DiskCache(`quote:${code}`, TTL_QUOTE),
    async () => parseBasic(code, await base.getJson(`${MOBILE_API}/FundMNBasicInformation?FCODE=${code}&${MOBILE_PARAMS}`)),
    force,
  )
}

export interface Expense {
  manageRate: number
  trustRate: number
  salesRate: number
}

/** 管理费 / 托管费 / 销售服务费（年化 %） */
export function fetchExpense(code: string, force = false): Promise<base.Cached<Expense>> {
  return base.cached(
    new base.DiskCache(`quote:${code}.expense`, TTL_FEE),
    async () => {
      const payload = await base.getJson<{ Datas?: Record<string, unknown> }>(
        `${MOBILE_API}/FundMNDetailInformation?FCODE=${code}&${MOBILE_PARAMS}`,
      )
      const datas = payload.Datas
      if (!datas || Object.keys(datas).length === 0) throw new base.SourceError(`基金 ${code} 运作费用为空`)
      return {
        manageRate: parsePct(String(datas.MGREXP ?? '')),
        trustRate: parsePct(String(datas.TRUSTEXP ?? '')),
        salesRate: parsePct(String(datas.SALESEXP ?? '')),
      }
    },
    force,
  )
}

/* ============================================================
   历史净值
   ============================================================ */

interface TrendItem {
  x: number
  y: number
  equityReturn?: number | string
}

function parsePingzhong(code: string, text: string): NavPoint[] {
  const trend = extractJsJson(text, 'Data_netWorthTrend') as TrendItem[] | null
  // 必须是数组 —— 上游改了结构时走降级链，而不是抛一个类型错误出去
  if (!Array.isArray(trend)) throw new base.SourceError(`基金 ${code} 净值序列解析失败`)

  const accRaw = extractJsJson(text, 'Data_ACWorthTrend') as [number, number][] | null
  const accTrend = Array.isArray(accRaw) ? accRaw : []
  const accMap = new Map<string, number>()
  for (const [x, y] of accTrend) accMap.set(epochToDate(x), y)

  const points: NavPoint[] = []
  for (const item of trend) {
    const date = epochToDate(item.x)
    points.push({
      date,
      nav: item.y,
      accNav: accMap.get(date) ?? item.y,
      changePct: num(item.equityReturn),
    })
  }
  return points.sort((a, b) => a.date.localeCompare(b.date))
}

interface LsjzPayload {
  Data?: { LSJZList?: Record<string, unknown>[] }
}

function parseLsjz(payload: LsjzPayload): NavPoint[] {
  const items = payload.Data?.LSJZList ?? []
  const points: NavPoint[] = []
  for (const item of items) {
    if (typeof item.FSRQ !== 'string' || item.DWJZ == null) continue
    points.push({
      date: item.FSRQ,
      nav: num(item.DWJZ),
      accNav: item.LJJZ == null ? num(item.DWJZ) : num(item.LJJZ),
      changePct: num(item.JZZZL),
    })
  }
  return points.sort((a, b) => a.date.localeCompare(b.date))
}

/** 全量历史净值。pingzhongdata 失败时降级到 lsjz 分页接口。 */
export function fetchNavHistory(code: string, force = false): Promise<base.Cached<NavPoint[]>> {
  return base.cached(
    new base.DiskCache(`nav:${code}`, TTL_NAV_HISTORY),
    async () => {
      try {
        const points = parsePingzhong(code, await base.getText(PINGZHONG_URL.replace('{code}', code), PINGZHONG_HEADERS))
        if (points.length) return points.slice(-MAX_NAV_POINTS)
      } catch (err) {
        if (!(err instanceof base.SourceError)) throw err
      }

      const byDate = new Map<string, NavPoint>()
      for (const page of [1, 2, 3]) {
        const url = LSJZ_URL.replace('{code}', code).replace('{page}', String(page)).replace('{size}', '200')
        const batch = parseLsjz(await base.getJson<LsjzPayload>(url, LSJZ_HEADERS))
        if (!batch.length) break
        for (const p of batch) byDate.set(p.date, p)
      }
      if (!byDate.size) throw new base.SourceError(`基金 ${code} 历史净值获取失败`)
      return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
    },
    force,
  )
}

/* ============================================================
   费率档案
   ============================================================ */

interface FeePage {
  redeemTiers: { minDays: number; maxDays: number | null; rate: number }[]
  subscribeRate: number | null
  minSubscribe: number | null
  dailyHoldRate: number | null
}

function parseHtml(html: string): Document {
  const Ctor = (globalThis as unknown as { DOMParser?: new () => DOMParser }).DOMParser
  if (!Ctor) throw new base.SourceError('当前环境没有 DOMParser，无法解析费率页')
  return new Ctor().parseFromString(html, 'text/html')
}

const textOf = (el: Element | null): string => (el?.textContent ?? '').trim()

/** 找标题里含 keyword 的 h4/h3，取文档顺序上紧随其后的第一个 table */
function tableAfter(doc: Document, keyword: string): HTMLTableElement | null {
  const order = new Map<Element, number>(Array.from(doc.querySelectorAll('*')).map((el, i) => [el, i]))
  const heading = Array.from(doc.querySelectorAll('h4, h3')).find((h) => textOf(h).includes(keyword))
  if (!heading) return null
  const at = order.get(heading) ?? 0
  return (Array.from(doc.querySelectorAll('table')).find((t) => (order.get(t) ?? 0) > at) as HTMLTableElement | undefined) ?? null
}

function rows(table: HTMLTableElement | null): Element[][] {
  if (!table) return []
  return Array.from(table.querySelectorAll('tr'))
    .map((tr) => Array.from(tr.children).filter((c) => c.tagName === 'TD'))
    .filter((cells) => cells.length >= 2)
}

/** 取形如 <td>申购起点</td><td>10.00元</td> 中 label 后面那个单元格 */
function cellAfterLabel(doc: Document, label: string): string | null {
  for (const td of Array.from(doc.querySelectorAll('td'))) {
    if (textOf(td) === label) {
      const sibling = td.nextElementSibling
      return sibling ? textOf(sibling) : null
    }
  }
  return null
}

export function parseFeePage(html: string): FeePage {
  const doc = parseHtml(html)

  const redeemTiers: FeePage['redeemTiers'] = []
  for (const cells of rows(tableAfter(doc, '赎回费率'))) {
    const span = parseHoldingSpan(textOf(cells[0]))
    if (!span) continue
    redeemTiers.push({ minDays: span[0], maxDays: span[1], rate: parsePct(textOf(cells[1])) })
  }
  redeemTiers.sort((a, b) => a.minDays - b.minDays)

  // 申购费率：取最小金额档的折后价（单元格是「原费率 | 折后费率」）
  let subscribeRate: number | null = null
  const subscribeRows = rows(tableAfter(doc, '申购费率'))
  if (subscribeRows.length) {
    const pcts = Array.from(textOf(subscribeRows[0][1]).matchAll(/(\d+(?:\.\d+)?)\s*%/g))
    if (pcts.length) subscribeRate = Number(pcts[pcts.length - 1][1])
  }

  let minSubscribe: number | null = null
  const rawMin = cellAfterLabel(doc, '申购起点')
  if (rawMin) {
    const m = /(\d+(?:\.\d+)?)/.exec(rawMin)
    if (m) minSubscribe = Number(m[1])
  }

  const manage = cellAfterLabel(doc, '管理费率')
  const trust = cellAfterLabel(doc, '托管费率')
  const sales = cellAfterLabel(doc, '销售服务费率')
  const dailyHoldRate =
    manage !== null || trust !== null ? parsePct(manage) + parsePct(trust) + parsePct(sales) : null

  return { redeemTiers, subscribeRate, minSubscribe, dailyHoldRate }
}

/** 抓取并组装完整费率档案，字段名与 FeeProfile 一致 */
export function fetchFeeProfile(code: string, force = false): Promise<base.Cached<FeeProfile>> {
  return base.cached(
    new base.DiskCache(`fee:${code}`, TTL_FEE),
    async (): Promise<FeeProfile> => {
      const page = parseFeePage(await base.getText(FEE_PAGE_URL.replace('{code}', code), FEE_PAGE_HEADERS))
      if (!page.redeemTiers.length) throw new base.SourceError(`基金 ${code} 未解析到赎回费阶梯`)

      const basic = (await fetchBasic(code)).data
      const expense = (await fetchExpense(code)).data

      return {
        subscribeRate: page.subscribeRate ?? basic?.subscribeRate ?? 0,
        dailyHoldRate: page.dailyHoldRate ?? sumExpense(expense),
        redeemTiers: page.redeemTiers,
        minSubscribe: page.minSubscribe ?? basic?.minSubscribe ?? 0,
      }
    },
    force,
  )
}

function sumExpense(expense: Expense | null): number {
  if (!expense) return 0
  return expense.manageRate + expense.trustRate + expense.salesRate
}
