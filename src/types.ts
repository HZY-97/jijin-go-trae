/**
 * 领域模型 —— 围绕“长周期做 T 稀释持仓成本 + 隐性成本可见化”设计。
 *
 * 核心概念：
 *  - FeeProfile：一只基金的费率档案。买入费率、每日持有费（按日计提）、卖出费率（阶梯）。
 *  - Trade：一笔买入或卖出。
 *  - Holding：由流水推导出的持仓，成本按移动加权平均核算，赎回费档位与持有费按 FIFO 批次计提。
 */

/** 卖出（赎回）费率阶梯：按持有天数分档 */
export interface RedeemTier {
  /** 持有天数下限（含） */
  minDays: number
  /** 持有天数上限（含）；null 表示无上限 */
  maxDays: number | null
  /** 赎回费率，单位 % */
  rate: number
}

/** 一只基金的费率档案 */
export interface FeeProfile {
  /** 买入（申购）费率 %，已含平台折扣 */
  subscribeRate: number
  /** 每日持有成本，年化 %（管理费 + 托管费 + 销售服务费），按日计提 */
  dailyHoldRate: number
  /** 卖出（赎回）费率阶梯 */
  redeemTiers: RedeemTier[]
  /** 单笔最低申购金额 */
  minSubscribe: number
}

/** 场外基金基本信息 */
export interface Fund {
  code: string
  name: string
  /** 基金类型，如 混合型 / 股票型 / 债券型 / 指数型 */
  category: string
  /** 基金公司 */
  company: string
}

/** 一笔交易流水 */
export interface Trade {
  id: string
  fundCode: string
  /** YYYY-MM-DD */
  date: string
  /** buy = 买入/申购；sell = 卖出/赎回 */
  side: 'buy' | 'sell'
  /** 份额 */
  shares: number
  /** 成交净值 */
  nav: number
  /** 净金额（不含费） */
  amount: number
  /** 费率 % */
  feeRate: number
  /** 费用金额 */
  fee: number
  /** 备注 */
  note?: string
  /**
   * 待确认：该日净值尚未公布，份额与净值等净值公布后自动补全。
   * 为 true 时 shares / nav 都是 0，但 amount（净金额）、feeRate、fee 已经确定。
   * 只可能出现在买入方向 —— 卖出时用户填的是份额，不存在「未知份额」。
   */
  pending?: boolean
}

/**
 * 赎回分段：一笔卖出按 FIFO 拆到各持仓批次后的其中一段。
 *
 * 做 T 遵循先进先出 —— 最早买入的份额优先被赎回，所以一笔卖出可能横跨多个批次，
 * 每一段按各自批次的持有天数匹配赎回费率档位。
 */
export interface RedeemSlice {
  /** 被赎回批次的买入日期 */
  lotDate: string
  /** 本段赎回份额 */
  shares: number
  /** 本段份额自买入起的持有天数（到赎回日） */
  days: number
  /** 本段适用的赎回费率 % */
  rate: number
  /** 本段赎回金额（不含费） */
  amount: number
  /** 本段费用 */
  fee: number
  /** 本段对应的批次成本（被赎回部分） */
  cost: number
}

/** 持仓批次明细（视图用） */
export interface LotView {
  /** 批次来源交易的 id */
  tradeId: string
  /** 买入日期 */
  date: string
  /** 买入净值 */
  nav: number
  /** 原始买入份额 */
  originalShares: number
  /** 剩余份额 */
  shares: number
  /** 持有天数（到今天） */
  holdingDays: number
  /** 当前适用的赎回费率 % */
  redeemRate: number
  /** 下一档更有利的赎回费率 */
  nextRedeemTier: RedeemTier | null
  /** 距下一档还有几天 */
  daysToNextTier: number | null
}

/** 持仓（由交易流水推导） */
export interface Holding {
  fund: Fund
  fee: FeeProfile
  /** 持有份额 */
  shares: number
  /** 持仓成本价（移动加权平均，含买入费，不含持有费） */
  costPrice: number
  /** 原始成本价（不含买入费，用于对比） */
  rawCostPrice: number
  /** 最新单位净值 */
  nav: number
  /** 净值日期 */
  navDate: string
  /** 实时估算净值；非交易时段为 null */
  estimateNav: number | null
  /** 实时估算涨跌幅 % */
  estimateChange: number | null
  /** 估值时间戳 */
  estimateTime: string | null
  /** 市值 */
  marketValue: number
  /** 持仓盈亏（未实现；= 市值 − 剩余批次成本，已含已计提持有费） */
  profit: number
  /** 持仓盈亏率 % */
  profitRate: number
  /** 已实现盈亏（赎回落袋；= Σ 卖出净额 − 卖出时均价 × 份额 − 已卖出份额的持有费） */
  realizedProfit: number
  /** 总盈亏 = 持仓盈亏 + 已实现盈亏（已含持有期间计提的持有费） */
  totalProfit: number
  /** 持仓批次明细（FIFO） */
  lots: LotView[]
  /** 累计买入费用 */
  subscribeFeePaid: number
  /** 累计卖出费用 */
  redeemFeePaid: number
  /** 累计已计提持有费 */
  holdFeeAccrued: number
  /** 隐性成本合计 */
  hiddenCost: number
  /** 隐性成本占投入比 % */
  hiddenCostRate: number
  /** 持仓天数 */
  holdingDays: number
  /** 下一档赎回费率（按已持有天数） */
  nextRedeemTier: RedeemTier | null
  /** 距下一档还有几天 */
  daysToNextTier: number | null
  /** 已公布净值日涨跌幅 %（盘中估值不可得时，用它折算当日盈亏） */
  dayChangePct?: number
}

/**
 * 成本变化曲线上的一个点：某笔操作做完那一刻的持仓成本。
 *
 * 「今天」端点不是某一笔操作，它的 tradeId / side 为 null。
 */
export interface CostPoint {
  /** 触发这个点的交易 id；「今天」端点为 null */
  tradeId: string | null
  /** YYYY-MM-DD */
  date: string
  /** 操作方向；「今天」端点为 null */
  side: 'buy' | 'sell' | null
  /** 本笔成交净值 */
  nav: number
  /** 本笔份额 */
  shares: number
  /** 操作后持有份额 */
  sharesAfter: number
  /** 操作后的持仓成本价（移动加权平均，含买入费）；已清仓为 null */
  costPrice: number | null
  /** 操作后的原始成本价（不含买入费）；已清仓为 null */
  rawCostPrice: number | null
}

/** 大盘指数 */
export interface IndexQuote {
  code: string
  name: string
  price: number
  change: number
  changePct: number
}

/** 大盘/板块热度，用于做 T 参考 */
export interface MarketSnapshot {
  indices: IndexQuote[]
  updatedAt: string
}

/** 服务层返回结构（原 HTTP 接口，现全部本地执行） */

/** 组合汇总 */
export interface PortfolioSummary {
  marketValue: number
  costAmount: number
  profit: number
  profitRate: number
  /** 已实现盈亏合计 */
  realizedProfit: number
  /** 总盈亏 = 持仓盈亏 + 已实现盈亏 */
  totalProfit: number
  hiddenCost: number
  subscribeFeePaid: number
  redeemFeePaid: number
  holdFeeAccrued: number
  hiddenCostRate: number
  dayProfit: number
  dayProfitRate: number
  positionCount: number
}

/** 基金 + 费率档案 + 来源 */
export interface FundRecord {
  fund: Fund
  fee: FeeProfile
  /** manual = 手工填写；eastmoney = 自动抓取 */
  feeSource: string
  updatedAt: string
}

/** 净值曲线上的一个点 */
export interface NavPoint {
  date: string
  nav: number
  accNav: number
  changePct: number
}

/** 聚合接口的元信息 */
export interface ApiMeta {
  generatedAt: string
  /** live = 全部实时；stale = 用了缓存旧值；degraded = 有数据源不可用 */
  source: 'live' | 'stale' | 'degraded'
  warnings: string[]
  fundStatus: {
    code: string
    navDate: string
    fetchedAt: string
    stale: boolean
  }[]
}

/** services.getPortfolio() 的完整返回 */
export interface PortfolioResponse {
  asOf: string
  holdings: Holding[]
  trades: Trade[]
  market: MarketSnapshot
  summary: PortfolioSummary
  costCurve: { date: string; value: number }[]
  meta: ApiMeta
}

/** 应用设置 */
export interface AppSettings {
  autoRefresh: boolean
  refreshSeconds: number
  remindTier: boolean
}

/** 运行环境 */
export type Platform = 'web' | 'tauri' | 'android' | 'ios' | 'node'

/** getHealth() */
export interface HealthInfo {
  status: string
  version: string
  asOf: string
  platform: Platform
  /** 数据存储位置说明 */
  storage: string
  funds: number
  trades: number
}
