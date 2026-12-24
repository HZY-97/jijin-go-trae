<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import Chart, { axisStyle } from '../components/Chart.vue'
import { Button, Card, ChangeText, StatTile } from '../components/ui'
import { Metric, Row } from '../components/bits'
import { IconArrowLeft, IconClock } from '../components/icons'
import TradeLedger from '../components/TradeLedger.vue'
import FundFormModal from '../components/FundFormModal.vue'
import { money, pct, shares } from '../lib/format'
import { buildCostHistory, today } from '../lib/calc'
import { useFundDetail } from '../lib/store'
import * as api from '../lib/services'
import type { CostPoint, NavPoint } from '../types'

/** 详情页分两个标签：概览（净值 / 费率 / 批次）与流水（这只基金的全部交易） */
type Tab = 'overview' | 'trades'

const route = useRoute()
const code = computed(() => String(route.params.code ?? ''))
const { holding, fundTrades } = useFundDetail(code)

const tab = ref<Tab>('overview')
const range = ref<'30' | '90' | '180' | 'all'>('180')
const editOpen = ref(false)
const series = ref<NavPoint[]>([])
const navLoading = ref(false)
const navError = ref<string | null>(null)

const h = holding

/** 这只基金的流水汇总 —— 「流水」标签页顶部的几个数 */
const tradeSummary = computed(() => {
  let buy = 0
  let sell = 0
  let fee = 0
  let buyCount = 0
  let sellCount = 0
  for (const t of fundTrades.value) {
    fee += t.fee
    if (t.side === 'buy') {
      buy += t.amount
      buyCount += 1
    } else {
      sell += t.amount
      sellCount += 1
    }
  }
  return {
    count: fundTrades.value.length,
    buy,
    sell,
    fee,
    buyCount,
    sellCount,
    net: buy - sell,
  }
})

// 真实净值曲线：来自天天基金历史净值
watch(
  [code, range],
  ([c, r], _prev, onCleanup) => {
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    if (!c) return
    navLoading.value = true
    navError.value = null
    api
      .getNavHistory(c, r)
      .then((res) => {
        if (!cancelled) series.value = res.points
      })
      .catch((err: unknown) => {
        if (cancelled) return
        series.value = []
        navError.value = err instanceof Error ? err.message : '净值历史获取失败'
      })
      .finally(() => {
        if (!cancelled) navLoading.value = false
      })
  },
  { immediate: true },
)

const navOption = computed(() => {
  const data = series.value
  return (dark: 'light' | 'dark') => ({
    grid: { left: 48, right: 14, top: 16, bottom: 24 },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: data.map((s) => s.date.slice(5)),
      boundaryGap: false,
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, interval: Math.floor(data.length / 6) },
    },
    yAxis: {
      type: 'value',
      scale: true,
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, formatter: (v: number) => v.toFixed(3) },
    },
    series: [
      {
        name: '单位净值',
        type: 'line',
        data: data.map((s) => s.nav),
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2 },
      },
      {
        name: '累计净值',
        type: 'line',
        data: data.map((s) => s.accNav),
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1.5, type: 'dashed' },
        itemStyle: { color: dark ? '#35b6cf' : '#0f9bb5' },
      },
      {
        name: '持仓成本价',
        type: 'line',
        data: data.map(() => holding.value?.costPrice ?? 0),
        showSymbol: false,
        lineStyle: { width: 1.5, type: 'dotted' },
        itemStyle: { color: dark ? '#e5a13a' : '#d98207' },
      },
    ],
  })
})

/** 待确认的流水净值未公布，算不出成本，不进曲线 */
const pendingCount = computed(() => fundTrades.value.filter((t) => t.pending).length)

/**
 * 成本变化曲线的点：每笔操作之后那一刻的持仓成本，末尾补一个「今天」端点 ——
 * 成本按移动加权平均，卖出不改变成本价，补上端点是为了标出当前持仓状态。
 */
const costPoints = computed<CostPoint[]>(() => {
  const cur = holding.value
  if (!cur) return []
  const points = buildCostHistory(cur.fund, fundTrades.value)
  if (points.length === 0) return points

  const now = today()
  // 最后一笔操作就是今天时不再重复补点
  if (points[points.length - 1].date !== now) {
    points.push({
      tradeId: null,
      date: now,
      side: null,
      nav: cur.nav,
      shares: 0,
      sharesAfter: cur.shares,
      costPrice: cur.shares > 0 ? cur.costPrice : null,
      rawCostPrice: cur.shares > 0 ? cur.rawCostPrice : null,
    })
  }
  return points
})

/** x 轴标签：同一天多笔操作加序号后缀，「今天」端点直接写「今天」 */
const costLabels = computed(() => {
  const seen = new Map<string, number>()
  return costPoints.value.map((p) => {
    const base = p.tradeId === null ? '今天' : p.date.slice(5)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base}(${n})`
  })
})

const costSubtitle = computed(() => {
  const count = costPoints.value.filter((p) => p.tradeId !== null).length
  const pending = pendingCount.value
  return (
    `每笔操作后的持仓成本价 · 共 ${count} 笔操作` +
    (pending > 0 ? ` · 另有 ${pending} 笔待确认未计入` : '')
  )
})

const costOption = computed(() => {
  const pts = costPoints.value
  return (dark: 'light' | 'dark') => {
    const c = {
      cost: dark ? '#e5a13a' : '#d98207',
      raw: dark ? '#35b6cf' : '#0f9bb5',
      buy: dark ? '#f2555b' : '#dc2f36',
      sell: dark ? '#2ec48a' : '#17a673',
      now: dark ? '#5b8dff' : '#2f6df6',
      surface: dark ? '#131d31' : '#ffffff',
      muted: dark ? '#6f7d95' : '#8a93a3',
    }

    const row = (label: string, value: string, color?: string) =>
      '<div style="display:flex;justify-content:space-between;gap:18px;line-height:1.7">' +
      `<span style="color:${c.muted}">${label}</span>` +
      `<span style="font-variant-numeric:tabular-nums${color ? `;color:${color}` : ''}">${value}</span>` +
      '</div>'

    const symbolOf = (p: CostPoint) => (p.side === 'sell' ? 'diamond' : 'circle')
    const colorOf = (p: CostPoint) =>
      p.side === 'buy' ? c.buy : p.side === 'sell' ? c.sell : c.now

    return {
      grid: { left: 52, right: 18, top: 16, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        formatter: (params: { dataIndex: number }[]) => {
          const index = params[0]?.dataIndex
          if (index === undefined) return ''
          const p = pts[index]
          if (!p) return ''

          const head =
            p.tradeId === null
              ? '今天 · 当前持仓'
              : `${p.date} · ${p.side === 'buy' ? '买入' : '卖出'} ${shares(p.shares)} 份 @ ${p.nav.toFixed(4)}`
          if (p.costPrice === null) return `${head}<br/>已清仓，成本价不再有意义`

          let html = `<div style="margin-bottom:2px">${head}</div>`
          html += row('持仓成本价', p.costPrice.toFixed(4), c.cost)
          // 只和紧邻的上一笔比 —— 中间隔着清仓时成本已经重置，再比没有意义
          const prev = index > 0 ? pts[index - 1].costPrice : null
          if (prev !== null && prev > 0) {
            const diff = p.costPrice - prev
            const sign = diff > 0 ? '+' : diff < 0 ? '-' : ''
            html += row(
              '较上一笔',
              `${sign}${Math.abs(diff).toFixed(4)} / ${pct((diff / prev) * 100)}`,
              diff > 0 ? c.buy : diff < 0 ? c.sell : undefined,
            )
          }
          html += row('原始成本价', p.rawCostPrice?.toFixed(4) ?? '—', c.raw)
          html += row('持有份额', shares(p.sharesAfter))
          return html
        },
      },
      xAxis: {
        type: 'category',
        data: costLabels.value,
        // 只有一个点时居中显示，否则贴着左边
        boundaryGap: pts.length < 2,
        ...axisStyle(dark),
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...axisStyle(dark),
        axisLabel: { ...axisStyle(dark).axisLabel, formatter: (v: number) => v.toFixed(3) },
      },
      series: [
        {
          // 原始成本价先画：两条线几乎重合时，让主线压在虚线上面
          name: '原始成本价',
          type: 'line',
          data: pts.map((p) => p.rawCostPrice),
          showSymbol: false,
          connectNulls: false,
          clip: false,
          lineStyle: { width: 1.5, type: 'dashed', color: c.raw },
          itemStyle: { color: c.raw },
        },
        {
          name: '持仓成本价',
          type: 'line',
          data: pts.map((p) => ({
            value: p.costPrice,
            symbol: symbolOf(p),
            symbolSize: p.tradeId === null ? 8 : 7,
            itemStyle: { color: colorOf(p), borderColor: c.surface, borderWidth: 1 },
          })),
          showSymbol: true,
          // 清仓处留空断线，不画到 0；clip: false 让首尾的点不被网格裁掉
          connectNulls: false,
          clip: false,
          lineStyle: { width: 2, color: c.cost },
        },
      ],
    }
  }
})

const RANGES: ('30' | '90' | '180' | 'all')[] = ['30', '90', '180', 'all']
</script>

<template>
  <div v-if="!holding" class="mx-auto max-w-2xl py-16 text-center">
    <p class="text-sm text-text-muted">未找到该基金</p>
    <RouterLink to="/holdings" class="mt-3 inline-block text-sm text-accent">返回持仓</RouterLink>
  </div>

  <div v-else class="mx-auto max-w-[1400px] space-y-4">
    <!-- 头部 -->
    <div class="card overflow-hidden">
      <div class="border-b border-border p-4 sm:p-5">
        <RouterLink
          to="/holdings"
          class="mb-2 inline-flex items-center gap-1 text-xs text-text-muted hover:text-text"
        >
          <IconArrowLeft :width="13" :height="13" />
          返回持仓
        </RouterLink>
        <div
          class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
        >
          <div class="min-w-0">
            <h1 class="text-[19px] font-semibold tracking-tight sm:text-[21px]">
              {{ h.fund.name }}
            </h1>
            <div
              class="num mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted"
            >
              <span>{{ h.fund.code }}</span>
              <span>·</span>
              <span>{{ h.fund.category }}</span>
              <span>·</span>
              <span>{{ h.fund.company }}</span>
            </div>
          </div>
          <Button size="sm" variant="default" @click="editOpen = true">编辑费率</Button>
        </div>
      </div>

      <!-- 关键指标 -->
      <div class="grid grid-cols-2 gap-x-4 gap-y-4 p-4 sm:grid-cols-3 sm:p-5 lg:grid-cols-7">
        <Metric label="最新净值" :value="h.nav.toFixed(4)" :sub="`${h.navDate}`" />
        <Metric
          label="净值日涨跌"
          :value="h.dayChangePct !== undefined ? pct(h.dayChangePct) : '—'"
          :tone="h.dayChangePct ?? 0"
        >
          <template v-if="h.estimateNav !== null" #sub>
            <ChangeText
              :value="h.estimateChange ?? 0"
              :text="pct(h.estimateChange ?? 0)"
            />
          </template>
          <template v-else #sub>已公布净值日涨跌幅</template>
        </Metric>
        <Metric label="持有份额" :value="shares(h.shares)" />
        <Metric
          label="持仓成本价"
          :value="h.costPrice.toFixed(4)"
          :sub="`原始 ${h.rawCostPrice.toFixed(4)}`"
        />
        <Metric label="持仓盈亏" :value="money(h.profit)" :tone="h.profit">
          <template #sub>
            <ChangeText :value="h.profitRate" :text="pct(h.profitRate)" />
          </template>
        </Metric>
        <Metric
          label="已实现盈亏"
          :value="money(h.realizedProfit)"
          :tone="h.realizedProfit"
        />
        <Metric
          label="总盈亏"
          :value="money(h.totalProfit)"
          :tone="h.totalProfit"
        />
      </div>
    </div>

    <!-- 标签：概览 / 流水 -->
    <div class="flex gap-1 rounded-lg border border-border bg-surface p-1">
      <button
        v-for="item in [
          { key: 'overview', label: '概览' },
          { key: 'trades', label: '流水' },
        ]"
        :key="item.key"
        class="flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors sm:flex-none sm:px-4"
        :class="
          tab === item.key
            ? 'bg-accent text-white'
            : 'text-text-secondary hover:bg-surface-2 hover:text-text'
        "
        @click="tab = item.key as Tab"
      >
        {{ item.label }}
        <span
          v-if="item.key === 'trades'"
          class="num rounded-md px-1.5 text-[11px]"
          :class="tab === 'trades' ? 'bg-white/20' : 'bg-surface-3 text-text-muted'"
        >
          {{ tradeSummary.count }}
        </span>
      </button>
    </div>

    <!-- ================= 概览 ================= -->
    <template v-if="tab === 'overview'">
      <!-- 待建仓提示 -->
      <div v-if="h.shares <= 0" class="card border-accent-border bg-accent-soft/40 p-4">
        <div class="text-[13px] font-semibold">这只基金还没有交易记录</div>
        <p class="mt-0.5 text-xs leading-relaxed text-text-secondary">
          费率档案已经配置好了。到「流水」记一笔买入，隐性成本核算就会从这笔开始。
        </p>
        <button
          class="mt-2 inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover"
          @click="tab = 'trades'"
        >
          去记一笔
        </button>
      </div>

      <!-- 指标卡 -->
      <div class="grid grid-cols-2 gap-3 lg:hidden">
        <StatTile
          label="持有份额"
          :value="shares(h.shares)"
        />
        <StatTile label="市值" :value="money(h.marketValue)" />
        <StatTile
          label="持仓盈亏"
          :value="money(h.profit)"
          :tone="h.profit >= 0 ? 'up' : 'down'"
        >
          <template #hint>
            <ChangeText :value="h.profitRate" :text="pct(h.profitRate)" />
          </template>
        </StatTile>
        <StatTile
          label="已实现盈亏"
          :value="money(h.realizedProfit)"
          :tone="h.realizedProfit >= 0 ? 'up' : 'down'"
        />
        <StatTile
          label="总盈亏"
          :value="money(h.totalProfit)"
          :tone="h.totalProfit >= 0 ? 'up' : 'down'"
        />
        <StatTile
          label="隐性成本"
          :value="money(h.hiddenCost)"
          tone="warn"
        >
          <template #hint>占投入 {{ h.hiddenCostRate.toFixed(2) }}%</template>
        </StatTile>
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <!-- 净值走势 -->
        <Card
          title="净值走势"
          :subtitle="`${h.fund.name} · 单位净值与累计净值`"
          class-name="lg:col-span-2"
        >
          <template #action>
            <div class="flex rounded-lg border border-border p-0.5">
              <button
                v-for="r in RANGES"
                :key="r"
                :class="[
                  'rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                  range === r ? 'bg-accent text-white' : 'text-text-muted hover:text-text',
                ]"
                @click="range = r"
              >
                {{ r === 'all' ? '全部' : `${r}日` }}
              </button>
            </div>
          </template>

          <p v-if="navError" class="py-16 text-center text-xs text-warn">
            净值历史获取失败：{{ navError }}
          </p>
          <p
            v-else-if="navLoading && series.length === 0"
            class="py-16 text-center text-xs text-text-muted"
          >
            正在加载净值曲线…
          </p>
          <p v-else-if="series.length === 0" class="py-16 text-center text-xs text-text-muted">
            暂无净值数据
          </p>
          <Chart v-else :option="navOption" :height="280" />

          <div class="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-text-muted">
            <span class="flex items-center gap-1.5">
              <span class="h-0.5 w-4 rounded bg-accent" />
              单位净值
            </span>
            <span class="flex items-center gap-1.5">
              <span class="h-0.5 w-4 rounded border-t border-dashed border-info" />
              累计净值
            </span>
            <span class="flex items-center gap-1.5">
              <span class="h-0.5 w-4 rounded border-t border-dotted border-warn" />
              持仓成本价
            </span>
          </div>
        </Card>

        <!-- 费率与成本 -->
        <Card title="费率与成本" subtitle="当前生效配置">
          <div class="space-y-2.5">
            <Row label="买入费率" :value="`${h.fee.subscribeRate.toFixed(2)}%`" />
            <Row label="每日持有成本" :value="`${h.fee.dailyHoldRate.toFixed(2)}% / 年`" />
            <div>
              <div class="text-[11px] text-text-muted">赎回费率阶梯</div>
              <div class="mt-1.5 space-y-1">
                <div
                  v-for="(t, i) in h.fee.redeemTiers"
                  :key="i"
                  :class="[
                    'flex items-center justify-between rounded-md px-2 py-1 text-[12px]',
                    h.holdingDays >= t.minDays && (t.maxDays === null || h.holdingDays <= t.maxDays)
                      ? 'bg-warn-soft text-warn'
                      : 'bg-surface-2 text-text-secondary',
                  ]"
                >
                  <span class="num">{{ t.minDays }} – {{ t.maxDays ?? '不限' }} 天</span>
                  <span class="num font-medium">{{ t.rate.toFixed(2) }}%</span>
                </div>
              </div>
            </div>

            <div class="h-px bg-border" />

            <Row label="累计买入费" :value="money(h.subscribeFeePaid)" tone="warn" />
            <Row label="累计卖出费" :value="money(h.redeemFeePaid)" tone="warn" />
            <Row label="累计持有费" :value="money(h.holdFeeAccrued)" tone="warn" />
            <Row label="隐性成本合计" :value="money(h.hiddenCost)" tone="warn" strong />

            <div class="h-px bg-border" />

            <Row label="持仓盈亏（未实现）" :value="money(h.profit)" />
            <Row label="已实现盈亏（已落袋）" :value="money(h.realizedProfit)" />
            <Row label="总盈亏" :value="money(h.totalProfit)" strong />

            <div class="rounded-lg bg-surface-2 px-3 py-2 text-[11px] leading-relaxed text-text-muted">
              <IconClock :width="12" :height="12" class="mr-1 inline" />
              已持有 {{ h.holdingDays }} 天
              <template v-if="h.daysToNextTier !== null && h.nextRedeemTier">
                ，再持有 {{ h.daysToNextTier }} 天赎回费降至
                {{ h.nextRedeemTier.rate.toFixed(2) }}%
              </template>
            </div>
          </div>
        </Card>
      </div>

      <!-- 持仓成本变化 -->
      <Card title="持仓成本变化" :subtitle="costSubtitle">
        <p v-if="costPoints.length === 0" class="py-16 text-center text-xs text-text-muted">
          暂无操作记录
        </p>
        <Chart v-else :option="costOption" :height="280" />

        <div
          v-if="costPoints.length > 0"
          class="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-text-muted"
        >
          <span class="flex items-center gap-1.5">
            <span class="h-0.5 w-4 rounded bg-warn" />
            持仓成本价（含买入费）
          </span>
          <span class="flex items-center gap-1.5">
            <span class="h-0.5 w-4 rounded border-t border-dashed border-info" />
            原始成本价（不含买入费）
          </span>
          <span class="flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full bg-up" />
            买入
          </span>
          <span class="flex items-center gap-1.5">
            <span class="h-2 w-2 rotate-45 bg-down" />
            卖出
          </span>
          <span class="flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full bg-accent" />
            今天
          </span>
        </div>
      </Card>

      <!-- 持仓批次（先进先出） -->
      <Card
        title="持仓批次"
        :subtitle="`赎回按先进先出 · ${h.lots.length} 个批次 · 合计 ${shares(h.shares)} 份`"
      >
        <p v-if="h.lots.length === 0" class="py-10 text-center text-xs text-text-muted">
          暂无持仓批次
        </p>
        <div v-else class="-mx-4 overflow-x-auto sm:-mx-5">
          <table class="w-full min-w-[620px] text-sm">
            <thead>
              <tr class="border-b border-border text-[11px] text-text-muted">
                <th class="px-4 py-2 text-left font-medium sm:px-5">买入日期</th>
                <th class="px-3 py-2 text-right font-medium">剩余份额</th>
                <th class="px-3 py-2 text-right font-medium">买入净值</th>
                <th class="px-3 py-2 text-right font-medium">持有天数</th>
                <th class="px-3 py-2 text-right font-medium">赎回费率</th>
                <th class="px-4 py-2 text-right font-medium sm:px-5">距下一档</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="lot in h.lots"
                :key="lot.tradeId"
                class="border-b border-border last:border-0"
              >
                <td class="num px-4 py-2.5 text-text-secondary sm:px-5">{{ lot.date }}</td>
                <td class="num px-3 py-2.5 text-right text-text-secondary">
                  {{ shares(lot.shares) }}
                  <div v-if="lot.shares < lot.originalShares" class="text-[11px] text-text-muted">
                    原 {{ shares(lot.originalShares) }}
                  </div>
                </td>
                <td class="num px-3 py-2.5 text-right">{{ lot.nav.toFixed(4) }}</td>
                <td class="num px-3 py-2.5 text-right text-text-secondary">{{ lot.holdingDays }}</td>
                <td class="num px-3 py-2.5 text-right text-warn">{{ lot.redeemRate.toFixed(2) }}%</td>
                <td class="num px-4 py-2.5 text-right text-text-secondary sm:px-5">
                  <template v-if="lot.daysToNextTier !== null && lot.nextRedeemTier">
                    {{ lot.daysToNextTier }} 天后 {{ lot.nextRedeemTier.rate.toFixed(2) }}%
                  </template>
                  <template v-else>已是最低档</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </template>

    <!-- ================= 流水 ================= -->
    <template v-else>
      <TradeLedger
        title="交易流水"
        :subtitle="`共 ${tradeSummary.count} 笔 · 买入 ${tradeSummary.buyCount} 笔 · 卖出 ${tradeSummary.sellCount} 笔`"
        :trades="fundTrades"
        show-create
        :create-fund-code="code"
        empty-title="这只基金还没有流水"
        empty-description="记一笔买入或卖出，这只基金的隐性成本核算就会从这笔开始。"
      >
        <template #summary>
          <div class="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div class="rounded-xl border border-border p-3">
              <div class="text-[11px] text-text-muted">累计买入</div>
              <div class="num mt-1 text-[17px] font-semibold">
                {{ money(tradeSummary.buy) }}
              </div>
              <div class="num mt-0.5 text-[11px] text-text-muted">
                {{ tradeSummary.buyCount }} 笔
              </div>
            </div>
            <div class="rounded-xl border border-border p-3">
              <div class="text-[11px] text-text-muted">累计卖出</div>
              <div class="num mt-1 text-[17px] font-semibold">
                {{ money(tradeSummary.sell) }}
              </div>
              <div class="num mt-0.5 text-[11px] text-text-muted">
                {{ tradeSummary.sellCount }} 笔
              </div>
            </div>
            <div class="rounded-xl border border-border p-3">
              <div class="text-[11px] text-text-muted">净投入</div>
              <div class="num mt-1 text-[17px] font-semibold">
                {{ money(tradeSummary.net) }}
              </div>
              <div class="num mt-0.5 text-[11px] text-text-muted">买入 − 卖出</div>
            </div>
            <div class="rounded-xl border border-border p-3">
              <div class="text-[11px] text-text-muted">累计费用</div>
              <div class="num mt-1 text-[17px] font-semibold text-warn">
                {{ money(tradeSummary.fee) }}
              </div>
              <div class="num mt-0.5 text-[11px] text-text-muted">申购 + 赎回</div>
            </div>
          </div>
        </template>
      </TradeLedger>
    </template>

    <FundFormModal :open="editOpen" :editing-code="code" @close="editOpen = false" />
  </div>
</template>
