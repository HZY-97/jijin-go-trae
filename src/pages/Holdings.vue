<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Badge, Button, Card, ChangeText, EmptyState } from '../components/ui'
import { Cell, CurrentTierBadge } from '../components/bits'
import { IconPlus, IconSearch, IconTrash } from '../components/icons'
import { money, pct, shares } from '../lib/format'
import { useStore } from '../lib/store'
import * as api from '../lib/services'
import type { Holding } from '../types'
import FundFormModal from '../components/FundFormModal.vue'

const store = useStore()
const query = ref('')
const formOpen = ref(false)
/** 正在删除的基金代码 */
const busyCode = ref<string | null>(null)
const notice = ref<{ tone: 'ok' | 'err'; text: string } | null>(null)

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = [...store.holdings].sort((a, b) => b.marketValue - a.marketValue)
  if (!q) return list
  return list.filter(
    (h) =>
      h.fund.name.toLowerCase().includes(q) ||
      h.fund.code.includes(q) ||
      h.fund.company.toLowerCase().includes(q),
  )
})

/** 已添加但还没有任何流水（份额为 0）的基金 —— 引导用户去记第一笔 */
const pendingCount = computed(() => filtered.value.filter((h) => h.shares <= 0).length)

/** 删除一只基金（连同它的流水一起删） */
async function removeFund(h: Holding) {
  const tradeCount = store.trades.filter((t) => t.fundCode === h.fund.code).length
  const tip = tradeCount
    ? `确定删除「${h.fund.name}」？该基金的 ${tradeCount} 笔流水也会一并删除，此操作不可撤销。`
    : `确定删除「${h.fund.name}」？此操作不可撤销。`
  if (!window.confirm(tip)) return

  busyCode.value = h.fund.code
  notice.value = null
  try {
    await api.deleteFund(h.fund.code)
    await store.refresh()
    notice.value = { tone: 'ok', text: `已删除「${h.fund.name}」` }
  } catch (err) {
    notice.value = {
      tone: 'err',
      text: err instanceof Error ? err.message : '删除失败',
    }
  } finally {
    busyCode.value = null
  }
}
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="text-[20px] font-semibold tracking-tight sm:text-[22px]">持仓</h1>
        <p class="mt-0.5 text-xs text-text-muted">
          {{ filtered.length }} 只 · 总市值
          {{ money(store.summary.marketValue) }}
          <template v-if="pendingCount > 0">
            · {{ pendingCount }} 只待建仓
          </template>
        </p>
      </div>
      <div class="flex items-center gap-2">
        <div class="relative flex-1 sm:w-56 sm:flex-none">
          <span
            class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted"
          >
            <IconSearch :width="15" :height="15" />
          </span>
          <input
            v-model="query"
            placeholder="搜索基金名称或代码"
            class="h-9 w-full rounded-lg border border-border bg-surface pl-8 pr-3 text-[13px] outline-none placeholder:text-text-muted focus:border-accent"
          />
        </div>
        <Button variant="primary" @click="formOpen = true">
          <IconPlus :width="15" :height="15" />
          添加基金
        </Button>
      </div>
    </div>

    <div
      v-if="notice"
      :class="[
        'rounded-lg border px-3 py-2 text-[12px]',
        notice.tone === 'ok'
          ? 'border-accent-border bg-accent-soft text-accent'
          : 'border-up/30 bg-up-soft text-up',
      ]"
    >
      {{ notice.text }}
    </div>

    <Card v-if="filtered.length === 0">
      <EmptyState
        :title="query ? '没有匹配的基金' : '还没有持仓'"
        :description="
          query
            ? '换个关键词试试'
            : '添加一只基金并配置它的买入费率、每日持有费与卖出费率，系统会自动核算隐性成本。'
        "
      >
        <template v-if="!query" #action>
          <Button variant="primary" @click="formOpen = true">
            <IconPlus :width="15" :height="15" />
            添加基金
          </Button>
        </template>
      </EmptyState>
    </Card>

    <template v-else>
      <!-- ===== 桌面端表格 ===== -->
      <Card class-name="hidden lg:block" body-class="">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[1220px] text-sm">
            <thead>
              <tr class="border-b border-border text-[11px] text-text-muted">
                <th class="px-5 py-2.5 text-left font-medium">基金</th>
                <th class="px-3 py-2.5 text-right font-medium">持有份额</th>
                <th class="px-3 py-2.5 text-right font-medium">成本价</th>
                <th class="px-3 py-2.5 text-right font-medium">现价 / 估值</th>
                <th class="px-3 py-2.5 text-right font-medium">市值</th>
                <th class="px-3 py-2.5 text-right font-medium">持仓盈亏</th>
                <th class="px-3 py-2.5 text-right font-medium">已实现</th>
                <th class="px-3 py-2.5 text-right font-medium">总盈亏</th>
                <th class="px-3 py-2.5 text-right font-medium">隐性成本</th>
                <th class="px-3 py-2.5 text-right font-medium">赎回费</th>
                <th class="px-3 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="h in filtered"
                :key="h.fund.code"
                class="border-b border-border last:border-0 hover:bg-surface-2"
              >
                <td class="px-5 py-3">
                  <RouterLink
                    :to="`/fund/${h.fund.code}`"
                    class="block max-w-[240px] truncate font-medium hover:text-accent"
                  >
                    {{ h.fund.name }}
                  </RouterLink>
                  <div class="mt-0.5 flex items-center gap-1.5">
                    <span class="num text-[11px] text-text-muted">
                      {{ h.fund.code }} · {{ h.fund.category }}
                    </span>
                    <template v-if="h.shares <= 0">
                      <Badge tone="info">待建仓</Badge>
                      <RouterLink
                        to="/transactions"
                        class="text-[11px] font-medium text-accent hover:underline"
                      >
                        去记一笔
                      </RouterLink>
                    </template>
                  </div>
                </td>
                <td class="num px-3 py-3 text-right text-text-secondary">
                  {{ shares(h.shares) }}
                </td>
                <td class="num px-3 py-3 text-right text-text-secondary">
                  <template v-if="h.shares > 0">
                    {{ h.costPrice.toFixed(4) }}
                    <div class="text-[11px] text-text-muted">
                      原始 {{ h.rawCostPrice.toFixed(4) }}
                    </div>
                  </template>
                  <span v-else class="text-text-muted">—</span>
                </td>
                <td class="num px-3 py-3 text-right">
                  {{ h.nav.toFixed(4) }}
                  <div v-if="h.dayChangePct !== undefined" class="text-[11px]">
                    <ChangeText :value="h.dayChangePct" :text="pct(h.dayChangePct)" />
                  </div>
                </td>
                <td class="num px-3 py-3 text-right font-medium">
                  {{ money(h.marketValue) }}
                </td>
                <td class="num px-3 py-3 text-right">
                  <ChangeText :value="h.profit" :text="money(h.profit)" />
                  <div class="text-[11px]">
                    <ChangeText :value="h.profitRate" :text="pct(h.profitRate)" />
                  </div>
                </td>
                <td class="num px-3 py-3 text-right">
                  <template v-if="h.realizedProfit !== 0">
                    <ChangeText
                      :value="h.realizedProfit"
                      :text="money(h.realizedProfit)"
                    />
                  </template>
                  <span v-else class="text-text-muted">—</span>
                </td>
                <td class="num px-3 py-3 text-right">
                  <ChangeText :value="h.totalProfit" :text="money(h.totalProfit)" />
                </td>
                <td class="num px-3 py-3 text-right">
                  <span class="text-warn">{{ money(h.hiddenCost) }}</span>
                  <div class="text-[11px] text-text-muted">
                    买 {{ money(h.subscribeFeePaid) }} · 持 {{ money(h.holdFeeAccrued) }}
                  </div>
                </td>
                <td class="px-3 py-3 text-right">
                  <CurrentTierBadge v-if="h.shares > 0" :holding="h" />
                  <span v-else class="text-text-muted">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex items-center justify-end gap-1">
                    <button
                      :disabled="busyCode === h.fund.code"
                      aria-label="删除基金"
                      class="flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-up-soft hover:text-up disabled:opacity-40"
                      @click="removeFund(h)"
                    >
                      <IconTrash :width="13" :height="13" />
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <!-- ===== 移动端卡片 ===== -->
      <div class="space-y-3 lg:hidden">
        <!-- 卡片本身是链接，删除按钮放在链接外面（链接里不能嵌套按钮） -->
        <div v-for="h in filtered" :key="h.fund.code" class="card p-4">
          <RouterLink
            :to="`/fund/${h.fund.code}`"
            class="block transition-opacity active:opacity-70"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="truncate text-[15px] font-semibold">{{ h.fund.name }}</div>
                <div class="num mt-0.5 text-[11px] text-text-muted">
                  {{ h.fund.code }} · {{ h.fund.category }} ·
                  <template v-if="h.shares > 0">
                    持有 {{ shares(h.shares) }} 份 · {{ h.holdingDays }} 天
                  </template>
                  <template v-else>尚未建仓</template>
                </div>
              </div>
              <div class="shrink-0 text-right">
                <div class="num text-[15px] font-semibold">{{ money(h.marketValue) }}</div>
                <ChangeText
                  :value="h.profitRate"
                  :text="pct(h.profitRate)"
                  class="text-xs"
                />
              </div>
            </div>

            <div class="mt-3 grid grid-cols-4 gap-2 border-t border-border pt-3">
              <Cell label="成本价" :value="h.costPrice.toFixed(4)" />
              <Cell label="净值" :value="h.nav.toFixed(4)" />
              <Cell
                label="日涨跌"
                :value="h.dayChangePct !== undefined ? pct(h.dayChangePct) : '—'"
                :tone="h.dayChangePct ?? 0"
              />
              <Cell label="隐性成本" :value="money(h.hiddenCost)" color="text-warn" />
            </div>
          </RouterLink>

          <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Badge v-if="h.shares <= 0" tone="info">待建仓</Badge>
            <CurrentTierBadge v-if="h.shares > 0" :holding="h" />
            <Badge v-if="h.realizedProfit !== 0" :tone="h.realizedProfit >= 0 ? 'up' : 'down'">
              已实现 {{ money(h.realizedProfit) }}
            </Badge>
            <Badge :tone="h.totalProfit >= 0 ? 'up' : 'down'">
              总盈亏 {{ money(h.totalProfit) }}
            </Badge>
            <button
              :disabled="busyCode === h.fund.code"
              aria-label="删除基金"
              class="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-up-soft hover:text-up disabled:opacity-40"
              @click="removeFund(h)"
            >
              <IconTrash :width="13" :height="13" />
            </button>
          </div>
        </div>
      </div>
    </template>

    <FundFormModal :open="formOpen" @close="formOpen = false" />
  </div>
</template>
