<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Chart, { axisStyle } from '../components/Chart.vue'
import { Badge, Card, ChangeText, StatTile } from '../components/ui'
import { CostBlock, MiniStat } from '../components/bits'
import { IconClock } from '../components/icons'
import { mockIndexSeries } from '../data/mockSeries'
import { money, pct, shares } from '../lib/format'
import { useStore } from '../lib/store'

const store = useStore()

const indexOption = computed(() => {
  const series = mockIndexSeries(90)
  return (dark: 'light' | 'dark') => ({
    grid: { left: 44, right: 14, top: 16, bottom: 24 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'line' } },
    xAxis: {
      type: 'category',
      data: series.map((s) => s.date.slice(5)),
      boundaryGap: false,
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, interval: 29 },
    },
    yAxis: {
      type: 'value',
      scale: true,
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, formatter: (v: number) => v.toFixed(0) },
    },
    series: [
      {
        type: 'line',
        data: series.map((s) => s.value),
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2 },
        areaStyle: {
          opacity: 0.14,
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: dark ? '#5b8dff' : '#2f6df6' },
              { offset: 1, color: 'rgba(47,109,246,0)' },
            ],
          },
        },
      },
    ],
  })
})

const costOption = computed(() => {
  const series = store.costCurve
  return (dark: 'light' | 'dark') => ({
    grid: { left: 48, right: 14, top: 16, bottom: 24 },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: series.map((s) => s.date.slice(5)),
      boundaryGap: false,
      ...axisStyle(dark),
      axisLabel: {
        ...axisStyle(dark).axisLabel,
        interval: Math.max(1, Math.floor(series.length / 6)),
      },
    },
    yAxis: {
      type: 'value',
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, formatter: (v: number) => `¥${v}` },
    },
    series: [
      {
        type: 'line',
        data: series.map((s) => s.value),
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2, color: dark ? '#e5a13a' : '#d98207' },
        areaStyle: { opacity: 0.12, color: dark ? '#e5a13a' : '#d98207' },
      },
    ],
  })
})

/** 持仓分布：只算有市值的持仓，待建仓的基金（份额 0）不占比例 */
const allocationData = computed(() =>
  store.holdings
    .filter((h) => h.marketValue > 0)
    .map((h) => ({ name: h.fund.name.slice(0, 6), value: h.marketValue })),
)

const allocationOption = computed(() => {
  return (dark: 'dark' | 'light') => ({
    tooltip: { trigger: 'item', formatter: '{b}: {c} 元 ({d}%)' },
    legend: {
      orient: 'vertical',
      right: 4,
      top: 'center',
      itemWidth: 8,
      itemHeight: 8,
      textStyle: { color: dark ? '#a9b5c9' : '#4a5567', fontSize: 11 },
    },
    series: [
      {
        type: 'pie',
        radius: ['52%', '76%'],
        center: ['38%', '50%'],
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: 4, borderColor: 'transparent', borderWidth: 2 },
        label: { show: false },
        data: allocationData.value,
      },
    ],
  })
})

/** 持有天数未满 365 天的持仓（费率档位提醒用），顺带算出当前档位 */
const tierWatchlist = computed(() =>
  store.holdings
    .filter((h) => h.shares > 0 && h.holdingDays < 365)
    .map((h) => ({
      h,
      tier:
        h.fee.redeemTiers.find(
          (t) =>
            h.holdingDays >= t.minDays &&
            (t.maxDays === null || h.holdingDays <= t.maxDays),
        ) ?? null,
    })),
)

/** 按市值排序的持仓速览 */
const holdingsByValue = computed(() =>
  [...store.holdings].sort((a, b) => b.marketValue - a.marketValue),
)

/** 已添加但还没建仓的基金（份额 0） */
const pendingCount = computed(() => store.holdings.filter((h) => h.shares <= 0).length)
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-5">
    <!-- ===== 组合总览 ===== -->
    <div>
      <div class="mb-3 flex items-end justify-between gap-3">
        <div>
          <h1 class="text-[20px] font-semibold tracking-tight sm:text-[22px]">组合总览</h1>
          <p class="mt-0.5 text-xs text-text-muted">
            {{ store.summary.positionCount }} 只持仓
            <template v-if="pendingCount > 0">
              · {{ pendingCount }} 只待建仓
            </template>
          </p>
        </div>
      </div>

      <!-- 主卡：总资产 -->
      <div class="card mb-3 overflow-hidden">
        <div
          class="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between"
        >
          <div>
            <div class="text-xs text-text-muted">总市值</div>
            <div
              class="num mt-1 text-[30px] font-semibold leading-none tracking-tight sm:text-[36px]"
            >
              {{ money(store.summary.marketValue) }}
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <span class="text-xs text-text-muted">今日</span>
              <ChangeText :value="store.summary.dayProfit" :text="money(store.summary.dayProfit)" />
              <ChangeText
                :value="store.summary.dayProfitRate"
                :text="pct(store.summary.dayProfitRate)"
                class="text-xs"
              />
            </div>
          </div>

          <div
            class="hidden grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid lg:grid-cols-5 lg:gap-x-8"
          >
            <MiniStat label="持仓成本" :value="money(store.summary.costAmount)" />
            <MiniStat label="持仓盈亏">
              <template #value>
                <ChangeText :value="store.summary.profit" :text="money(store.summary.profit)" />
              </template>
              <template #sub>
                <ChangeText
                  :value="store.summary.profitRate"
                  :text="pct(store.summary.profitRate)"
                  class="text-[11px]"
                />
              </template>
            </MiniStat>
            <MiniStat label="已实现盈亏">
              <template #value>
                <ChangeText
                  :value="store.summary.realizedProfit"
                  :text="money(store.summary.realizedProfit)"
                />
              </template>
            </MiniStat>
            <MiniStat label="总盈亏">
              <template #value>
                <ChangeText
                  :value="store.summary.totalProfit"
                  :text="money(store.summary.totalProfit)"
                />
              </template>
            </MiniStat>
            <MiniStat label="隐性成本">
              <template #value>
                <span class="text-warn">{{ money(store.summary.hiddenCost) }}</span>
              </template>
              <template #sub>占投入 {{ store.summary.hiddenCostRate.toFixed(2) }}%</template>
            </MiniStat>
          </div>
        </div>
      </div>

      <!-- 移动端指标块 -->
      <div class="grid grid-cols-2 gap-3 lg:hidden">
        <StatTile label="持仓成本" :value="money(store.summary.costAmount)" />
        <StatTile
          label="持仓盈亏"
          :value="money(store.summary.profit)"
          :tone="store.summary.profit >= 0 ? 'up' : 'down'"
        >
          <template #hint>
            <ChangeText
              :value="store.summary.profitRate"
              :text="pct(store.summary.profitRate)"
            />
          </template>
        </StatTile>
        <StatTile
          label="已实现盈亏"
          :value="money(store.summary.realizedProfit)"
          :tone="store.summary.realizedProfit >= 0 ? 'up' : 'down'"
        />
        <StatTile
          label="总盈亏"
          :value="money(store.summary.totalProfit)"
          :tone="store.summary.totalProfit >= 0 ? 'up' : 'down'"
        />
        <StatTile
          label="隐性成本"
          :value="money(store.summary.hiddenCost)"
          tone="warn"
        >
          <template #hint>占投入 {{ store.summary.hiddenCostRate.toFixed(2) }}%</template>
        </StatTile>
      </div>
    </div>

    <!-- ===== 空状态引导 ===== -->
    <div v-if="!store.funds.length" class="card p-8 text-center">
      <p class="text-sm font-medium text-text">还没有任何持仓</p>
      <p class="mx-auto mt-1 max-w-md text-xs leading-relaxed text-text-muted">
        先添加一只基金并配置它的买入费率、每日持有成本与赎回费阶梯，
        然后在「流水」里记录你的每一笔交易 —— 隐性成本会自动帮你摊开。
      </p>
      <RouterLink
        to="/holdings"
        class="mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover"
      >
        添加基金
      </RouterLink>
    </div>

    <!-- ===== 图表区 ===== -->
    <div class="grid gap-4 lg:grid-cols-3">
      <Card title="大盘走势" subtitle="沪深300 · 近 90 日（示意，非真实行情）" class-name="lg:col-span-2">
        <Chart :option="indexOption" :height="240" />
      </Card>

      <Card title="持仓分布" subtitle="按市值占比">
        <Chart v-if="allocationData.length" :option="allocationOption" :height="240" />
        <p v-else class="py-16 text-center text-xs text-text-muted">暂无持仓</p>
      </Card>
    </div>

    <div class="grid gap-4 lg:grid-cols-3">
      <!-- 隐性成本构成 -->
      <Card title="隐性成本构成" subtitle="累计已发生" class-name="lg:col-span-2">
        <div class="grid gap-3 sm:grid-cols-3">
          <CostBlock
            label="买入费用"
            :value="store.summary.subscribeFeePaid"
            :total="store.summary.hiddenCost"
            color="var(--accent)"
          />
          <CostBlock
            label="卖出费用"
            :value="store.summary.redeemFeePaid"
            :total="store.summary.hiddenCost"
            color="var(--info)"
          />
          <CostBlock
            label="持有费（按日计提）"
            :value="store.summary.holdFeeAccrued"
            :total="store.summary.hiddenCost"
            color="var(--warn)"
          />
        </div>
        <div class="mt-4 border-t border-border pt-3">
          <div class="mb-1 flex items-center justify-between text-xs">
            <span class="text-text-muted">隐性成本累计曲线</span>
            <span class="num font-medium text-text">
              {{ money(store.costCurve[store.costCurve.length - 1]?.value ?? 0) }}
            </span>
          </div>
          <Chart :option="costOption" :height="170" />
        </div>
      </Card>

      <!-- 费率档位提醒 -->
      <Card title="赎回费率档位" subtitle="按当前持有天数">
        <div class="space-y-2.5">
          <RouterLink
            v-for="{ h, tier } in tierWatchlist.slice(0, 5)"
            :key="h.fund.code"
            :to="`/fund/${h.fund.code}`"
            class="block rounded-lg border border-border p-2.5 transition-colors hover:bg-surface-2"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-[13px] font-medium">{{ h.fund.name }}</span>
              <Badge :tone="tier && tier.rate > 0 ? 'warn' : 'down'">
                {{ tier ? `${tier.rate.toFixed(2)}%` : '免赎回费' }}
              </Badge>
            </div>
            <div class="mt-1.5 flex items-center gap-1.5 text-[11px] text-text-muted">
              <IconClock :width="12" :height="12" />
              已持有 {{ h.holdingDays }} 天
              <template v-if="h.daysToNextTier !== null && h.nextRedeemTier">
                <span class="text-text-muted">·</span>
                <span>
                  {{ h.daysToNextTier }} 天后降至 {{ h.nextRedeemTier.rate.toFixed(2) }}%
                </span>
              </template>
            </div>
          </RouterLink>
          <p v-if="!tierWatchlist.length" class="py-10 text-center text-xs text-text-muted">
            {{
              store.summary.positionCount
                ? '所有持仓均已过收费档期'
                : '添加基金后这里会显示赎回费档位提醒'
            }}
          </p>
        </div>
      </Card>
    </div>

    <!-- ===== 持仓速览 ===== -->
    <Card title="持仓速览" subtitle="按市值排序">
      <template #action>
        <RouterLink to="/holdings" class="text-xs font-medium text-accent hover:underline">
          全部持仓
        </RouterLink>
      </template>
      <div class="-mx-4 overflow-x-auto sm:-mx-5">
        <table class="w-full min-w-[720px] text-sm">
          <thead>
            <tr class="border-b border-border text-[11px] text-text-muted">
              <th class="px-4 py-2 text-left font-medium sm:px-5">基金</th>
              <th class="px-3 py-2 text-right font-medium">持有份额</th>
              <th class="px-3 py-2 text-right font-medium">成本价</th>
              <th class="px-3 py-2 text-right font-medium">净值</th>
              <th class="px-3 py-2 text-right font-medium">持仓盈亏</th>
              <th class="px-3 py-2 text-right font-medium">隐性成本</th>
              <th class="px-4 py-2 text-right font-medium sm:px-5">市值</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="h in holdingsByValue"
              :key="h.fund.code"
              class="border-b border-border last:border-0 hover:bg-surface-2"
            >
              <td class="px-4 py-2.5 sm:px-5">
                <RouterLink
                  :to="`/fund/${h.fund.code}`"
                  class="block max-w-[220px] truncate font-medium hover:text-accent"
                >
                  {{ h.fund.name }}
                </RouterLink>
                <div class="mt-0.5 flex items-center gap-1.5">
                  <span class="num text-[11px] text-text-muted">
                    {{ h.fund.code }} · {{ h.fund.category }}
                  </span>
                  <Badge v-if="h.shares <= 0" tone="info">待建仓</Badge>
                </div>
              </td>
              <td class="num px-3 py-2.5 text-right text-text-secondary">
                {{ shares(h.shares) }}
              </td>
              <td class="num px-3 py-2.5 text-right text-text-secondary">
                {{ h.costPrice.toFixed(4) }}
              </td>
              <td class="num px-3 py-2.5 text-right">
                {{ h.nav.toFixed(4) }}
                <div v-if="h.dayChangePct !== undefined" class="text-[11px]">
                  <ChangeText :value="h.dayChangePct" :text="pct(h.dayChangePct)" />
                </div>
              </td>
              <td class="num px-3 py-2.5 text-right">
                <ChangeText :value="h.profit" :text="money(h.profit)" />
                <div class="text-[11px]">
                  <ChangeText :value="h.profitRate" :text="pct(h.profitRate)" />
                </div>
              </td>
              <td class="num px-3 py-2.5 text-right text-warn">
                {{ money(h.hiddenCost) }}
                <div class="text-[11px] text-text-muted">{{ h.hiddenCostRate.toFixed(2) }}%</div>
              </td>
              <td class="num px-3 py-2.5 text-right font-medium">
                {{ money(h.marketValue) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  </div>
</template>
