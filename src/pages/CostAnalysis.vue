<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Chart, { axisStyle } from '../components/Chart.vue'
import { Card } from '../components/ui'
import { Box, Insight } from '../components/bits'
import { money } from '../lib/format'
import { useStore } from '../lib/store'

const store = useStore()

/** 成本 vs 收益对比：每个基金的隐性成本占其投入的比例（待建仓的基金没有成本数据，排除） */
const ratioOption = computed(() => {
  const list = [...store.holdings]
    .filter((h) => h.shares > 0)
    .sort((a, b) => b.hiddenCostRate - a.hiddenCostRate)
  return (dark: 'light' | 'dark') => ({
    grid: { left: 120, right: 40, top: 10, bottom: 24 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: { name: string; value: number }[]) =>
        `${params[0].name}<br/>隐性成本占比 ${params[0].value.toFixed(2)}%`,
    },
    xAxis: {
      type: 'value',
      ...axisStyle(dark),
      axisLabel: { ...axisStyle(dark).axisLabel, formatter: '{value}%' },
    },
    yAxis: {
      type: 'category',
      data: list.map((h) => h.fund.name.replace(/[（(].*$/, '').slice(0, 8)),
      ...axisStyle(dark),
      splitLine: { show: false },
    },
    series: [
      {
        type: 'bar',
        data: list.map((h) => h.hiddenCostRate),
        barWidth: 14,
        itemStyle: {
          borderRadius: [0, 4, 4, 0],
          color: dark ? '#e5a13a' : '#d98207',
        },
        label: {
          show: true,
          position: 'right',
          formatter: '{c}%',
          color: dark ? '#a9b5c9' : '#4a5567',
          fontSize: 10,
        },
      },
    ],
  })
})

/** 成本构成饼图 */
const breakdownOption = computed(() => {
  const summary = store.summary
  return (dark: 'light' | 'dark') => ({
    tooltip: { trigger: 'item', formatter: '{b}: ¥{c} ({d}%)' },
    legend: {
      orient: 'vertical',
      right: 0,
      top: 'center',
      itemWidth: 8,
      itemHeight: 8,
      textStyle: { color: dark ? '#a9b5c9' : '#4a5567', fontSize: 11 },
    },
    series: [
      {
        type: 'pie',
        radius: ['54%', '78%'],
        center: ['36%', '50%'],
        itemStyle: { borderRadius: 4, borderColor: 'transparent', borderWidth: 2 },
        label: { show: false },
        data: [
          {
            name: '买入费用',
            value: summary.subscribeFeePaid,
            itemStyle: { color: dark ? '#5b8dff' : '#2f6df6' },
          },
          {
            name: '卖出费用',
            value: summary.redeemFeePaid,
            itemStyle: { color: dark ? '#35b6cf' : '#0f9bb5' },
          },
          {
            name: '持有费',
            value: summary.holdFeeAccrued,
            itemStyle: { color: dark ? '#e5a13a' : '#d98207' },
          },
        ],
      },
    ],
  })
})

/** 每只基金的隐性成本绝对值 */
const costBars = computed(() =>
  [...store.holdings]
    .filter((h) => h.shares > 0)
    .sort((a, b) => b.hiddenCost - a.hiddenCost),
)

/** 组合加权年化持有成本率（%），按各基金市值加权 */
const totalValue = computed(() => store.holdings.reduce((s, h) => s + h.marketValue, 0))
const annualHoldRate = computed(() =>
  totalValue.value > 0
    ? store.holdings.reduce((s, h) => s + h.fee.dailyHoldRate * h.marketValue, 0) /
      totalValue.value
    : 0,
)
/** 每天流失的比例（%）：年化率摊到 365 天 */
const dailyHoldRate = computed(() => annualHoldRate.value / 365)
const dailyHoldAmount = computed(() => (totalValue.value * annualHoldRate.value) / 100 / 365)

/** 关键洞察：每天流失 */
const dailyHoldValue = computed(() => `${money(dailyHoldAmount.value)} / 天`)
const dailyHoldDesc = computed(
  () =>
    `组合加权年化持有成本 ${annualHoldRate.value.toFixed(2)}%，折合每日计提 ${dailyHoldRate.value.toFixed(4)}%，这是无法通过择时规避的固定损耗。`,
)

/** 关键洞察：费率最高的基金 */
const topCostValue = computed(() => {
  const top = costBars.value[0]
  return top ? top.fund.name.replace(/[（(].*$/, '').slice(0, 10) : '—'
})
const topCostDesc = computed(() => {
  const top = costBars.value[0]
  return top
    ? `隐性成本占比 ${top.hiddenCostRate.toFixed(2)}%，是优先优化对象。`
    : '暂无数据'
})
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-4">
    <div>
      <h1 class="text-[20px] font-semibold tracking-tight sm:text-[22px]">成本分析</h1>
      <p class="mt-0.5 text-xs text-text-muted">把看不见的成本摊开：买入费、卖出费、每日计提的持有费</p>
    </div>

    <!-- 总览 -->
    <div class="card p-4 sm:p-5">
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div class="text-xs text-text-muted">累计隐性成本</div>
          <div
            class="num mt-1 text-[30px] font-semibold leading-none tracking-tight text-warn sm:text-[34px]"
          >
            {{ money(store.summary.hiddenCost) }}
          </div>
          <div class="num mt-2 text-xs text-text-muted">
            占总投入 {{ store.summary.hiddenCostRate.toFixed(2) }}%
          </div>
        </div>

        <div class="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-3">
          <Box
            label="买入费用"
            :value="store.summary.subscribeFeePaid"
            hint="一次性"
            color="var(--accent)"
          />
          <Box
            label="卖出费用"
            :value="store.summary.redeemFeePaid"
            hint="赎回产生"
            color="var(--info)"
          />
          <Box
            label="持有费"
            :value="store.summary.holdFeeAccrued"
            hint="按日计提"
            color="var(--warn)"
          />
        </div>
      </div>

      <!-- 关键洞察 -->
      <div class="mt-4 grid gap-2 border-t border-border pt-4 sm:grid-cols-2">
        <Insight title="每天都在流失" :value="dailyHoldValue" :desc="dailyHoldDesc" />
        <Insight title="费率最高的基金" :value="topCostValue" :desc="topCostDesc" />
      </div>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <Card title="成本构成" subtitle="按费用类型">
        <Chart :option="breakdownOption" :height="260" />
      </Card>
      <Card title="隐性成本占比" subtitle="各基金对比（占其投入比）">
        <Chart :option="ratioOption" :height="260" />
      </Card>
    </div>

    <!-- 明细表 -->
    <Card title="成本明细" subtitle="按基金拆分">
      <div class="-mx-4 overflow-x-auto sm:-mx-5">
        <table class="w-full min-w-[760px] text-sm">
          <thead>
            <tr class="border-b border-border text-[11px] text-text-muted">
              <th class="px-4 py-2.5 text-left font-medium sm:px-5">基金</th>
              <th class="px-3 py-2.5 text-right font-medium">买入费</th>
              <th class="px-3 py-2.5 text-right font-medium">卖出费</th>
              <th class="px-3 py-2.5 text-right font-medium">持有费</th>
              <th class="px-3 py-2.5 text-right font-medium">合计</th>
              <th class="px-3 py-2.5 text-right font-medium">占投入比</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="h in costBars"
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
                <span class="num text-[11px] text-text-muted">{{ h.fund.code }}</span>
              </td>
              <td class="num px-3 py-2.5 text-right text-text-secondary">
                {{ money(h.subscribeFeePaid) }}
              </td>
              <td class="num px-3 py-2.5 text-right text-text-secondary">
                {{ money(h.redeemFeePaid) }}
              </td>
              <td class="num px-3 py-2.5 text-right text-text-secondary">
                {{ money(h.holdFeeAccrued) }}
              </td>
              <td class="num px-3 py-2.5 text-right font-medium text-warn">
                {{ money(h.hiddenCost) }}
              </td>
              <td class="num px-3 py-2.5 text-right">
                <span
                  :class="
                    h.hiddenCostRate > 1 ? 'text-warn font-medium' : 'text-text-secondary'
                  "
                >
                  {{ h.hiddenCostRate.toFixed(2) }}%
                </span>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr class="border-t border-border bg-surface-2 text-[13px] font-medium">
              <td class="px-4 py-2.5 sm:px-5">合计</td>
              <td class="num px-3 py-2.5 text-right">
                {{ money(store.summary.subscribeFeePaid) }}
              </td>
              <td class="num px-3 py-2.5 text-right">
                {{ money(store.summary.redeemFeePaid) }}
              </td>
              <td class="num px-3 py-2.5 text-right">
                {{ money(store.summary.holdFeeAccrued) }}
              </td>
              <td class="num px-3 py-2.5 text-right text-warn">
                {{ money(store.summary.hiddenCost) }}
              </td>
              <td class="num px-3 py-2.5 text-right">
                {{ store.summary.hiddenCostRate.toFixed(2) }}%
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  </div>
</template>
