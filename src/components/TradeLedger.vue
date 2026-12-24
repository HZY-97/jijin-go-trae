<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { Badge, Button, EmptyState } from './ui'
import { IconPlus, IconTrash } from './icons'
import { money, relativeDay, shares, shortDate } from '../lib/format'
import { useStore } from '../lib/store'
import * as api from '../lib/services'
import type { Trade } from '../types'
import TradeFormModal from './TradeFormModal.vue'

/**
 * 流水区块 —— 全局「流水」页和单只基金的「流水」标签页共用。
 *
 * 自己渲染整张卡片（含标题栏），两个页面外观一致；
 * 桌面端是宽表格，移动端是卡片时间线，两边都能编辑 / 删除。
 */
const props = withDefaults(
  defineProps<{
    /** 要展示的流水 */
    trades: Trade[]
    /** 显示「基金」列 —— 全局流水页 true，单只基金详情页 false */
    showFund?: boolean
    /** 标题栏是否显示「记一笔」 */
    showCreate?: boolean
    /** 「记一笔」预置的基金代码 */
    createFundCode?: string
    title?: string
    subtitle?: string
    emptyTitle?: string
    emptyDescription?: string
  }>(),
  {
    showFund: false,
    showCreate: false,
    createFundCode: '',
    title: '',
    subtitle: '',
    emptyTitle: '还没有流水',
    emptyDescription: '记一笔买入或卖出，隐性成本核算就会从这笔开始。',
  },
)

const store = useStore()

/** 每页笔数 —— 几万笔流水一次全渲染会把页面拖死 */
const PAGE_SIZE = 50

/** 按日期倒序；同一天按 id 倒序（后记的那笔排在前面） */
const sorted = computed(() =>
  [...props.trades].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  ),
)

const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(sorted.value.length / PAGE_SIZE)))
const paged = computed(() => {
  const from = (page.value - 1) * PAGE_SIZE
  return sorted.value.slice(from, from + PAGE_SIZE)
})

// 删掉整页之后别停在空页上
watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})

/** 基金名查表：每行两次线性 find 在大账本里是 O(行数 × 基金数) */
const fundNames = computed(() => {
  const map = new Map<string, string>()
  for (const f of store.funds) map.set(f.fund.code, f.fund.name)
  for (const h of store.holdings) if (!map.has(h.fund.code)) map.set(h.fund.code, h.fund.name)
  return map
})

/** 基金名：已添加的档案优先，其次持仓，最后退回代码 */
function fundName(code: string): string {
  return fundNames.value.get(code) ?? code
}

/** 相对日期标签；超过 30 天时 relativeDay 退化成短日期，此时不再重复展示 */
function relativeLabel(date: string): string {
  const r = relativeDay(date)
  return r === shortDate(date) ? '' : r
}

/* ---------- 弹窗与增删改 ---------- */

const formOpen = ref(false)
const editing = ref<Trade | null>(null)
const busyId = ref<string | null>(null)
const error = ref<string | null>(null)

function openCreate() {
  editing.value = null
  error.value = null
  formOpen.value = true
}

function openEdit(t: Trade) {
  editing.value = t
  error.value = null
  formOpen.value = true
}

function closeForm() {
  formOpen.value = false
  editing.value = null
}

async function remove(t: Trade) {
  const tip = `确定删除 ${t.date} 的这笔${t.side === 'buy' ? '买入' : '卖出'}流水？`
  if (!window.confirm(tip)) return
  busyId.value = t.id
  error.value = null
  try {
    await api.deleteTrade(t.id, t.fundCode)
    await store.refresh()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '删除失败'
  } finally {
    busyId.value = null
  }
}

/** 让页面能直接触发「记一笔」（全局流水页的页头按钮用它） */
defineExpose({
  openCreate,
  /** 筛选条件变了就回到第一页 */
  resetPage() {
    page.value = 1
  },
})
</script>

<template>
  <section class="card">
    <header
      v-if="title || showCreate"
      class="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-3.5"
    >
      <div class="min-w-0">
        <h2
          v-if="title"
          class="truncate text-[15px] font-semibold tracking-tight text-text"
        >
          {{ title }}
        </h2>
        <p v-if="subtitle" class="mt-0.5 text-xs text-text-muted">{{ subtitle }}</p>
      </div>
      <div v-if="showCreate" class="shrink-0">
        <Button size="sm" variant="primary" @click="openCreate">
          <IconPlus :width="14" :height="14" />
          记一笔
        </Button>
      </div>
    </header>

    <div class="p-4 sm:p-5">
      <div
        v-if="error"
        class="mb-3 rounded-lg border border-up/30 bg-up-soft px-3 py-2 text-[12px] text-up"
      >
        {{ error }}
      </div>

      <slot name="summary" />

      <EmptyState
        v-if="sorted.length === 0"
        :title="emptyTitle"
        :description="emptyDescription"
      />

      <template v-else>
        <!-- ===== 桌面端表格 ===== -->
        <div class="hidden lg:block">
          <div class="overflow-x-auto">
            <table class="w-full min-w-[880px] text-sm">
              <thead>
                <tr class="border-b border-border text-[11px] text-text-muted">
                  <th class="px-2 py-2 text-left font-medium">日期</th>
                  <th v-if="showFund" class="px-3 py-2 text-left font-medium">基金</th>
                  <th class="px-3 py-2 text-left font-medium">方向</th>
                  <th class="px-3 py-2 text-right font-medium">份额</th>
                  <th class="px-3 py-2 text-right font-medium">净值</th>
                  <th class="px-3 py-2 text-right font-medium">金额</th>
                  <th class="px-3 py-2 text-right font-medium">费率</th>
                  <th class="px-3 py-2 text-right font-medium">费用</th>
                  <th class="px-3 py-2 text-left font-medium">备注</th>
                  <th class="px-2 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="t in paged"
                  :key="t.id"
                  class="border-b border-border last:border-0 hover:bg-surface-2"
                >
                  <td class="num px-2 py-3 text-text-secondary">
                    {{ t.date }}
                    <div class="text-[11px] text-text-muted">{{ relativeDay(t.date) }}</div>
                  </td>
                  <td v-if="showFund" class="px-3 py-3">
                    <RouterLink
                      :to="`/fund/${t.fundCode}`"
                      class="block max-w-[200px] truncate font-medium hover:text-accent"
                    >
                      {{ fundName(t.fundCode) }}
                    </RouterLink>
                    <span class="num text-[11px] text-text-muted">{{ t.fundCode }}</span>
                  </td>
                  <td class="px-3 py-3">
                    <Badge :tone="t.side === 'buy' ? 'up' : 'down'">
                      {{ t.side === 'buy' ? '买入' : '卖出' }}
                    </Badge>
                    <Badge v-if="t.pending" tone="warn" class="ml-1">待确认</Badge>
                  </td>
                  <td class="num px-3 py-3 text-right text-text-secondary">
                    <span v-if="t.pending" class="text-text-muted">—</span>
                    <template v-else>
                      {{ shares(t.shares) }}
                    </template>
                  </td>
                  <td class="num px-3 py-3 text-right">
                    <span v-if="t.pending" class="text-text-muted">—</span>
                    <template v-else>{{ t.nav.toFixed(4) }}</template>
                  </td>
                  <td class="num px-3 py-3 text-right">{{ money(t.amount) }}</td>
                  <td class="num px-3 py-3 text-right text-text-muted">
                    {{ t.feeRate.toFixed(2) }}%
                  </td>
                  <td class="num px-3 py-3 text-right text-warn">{{ money(t.fee) }}</td>
                  <td class="px-3 py-3 text-text-muted">{{ t.note ?? '—' }}</td>
                  <td class="px-2 py-3">
                    <div class="flex items-center justify-end gap-1">
                      <button
                        :disabled="busyId === t.id"
                        class="rounded-md px-2 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-40"
                        @click="openEdit(t)"
                      >
                        编辑
                      </button>
                      <button
                        :disabled="busyId === t.id"
                        aria-label="删除流水"
                        class="flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-up-soft hover:text-up disabled:opacity-40"
                        @click="remove(t)"
                      >
                        <IconTrash :width="13" :height="13" />
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- ===== 移动端卡片 ===== -->
        <div class="space-y-2 lg:hidden">
          <div
            v-for="t in paged"
            :key="t.id"
            class="rounded-lg border border-border bg-surface-2/50 p-3.5"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <Badge :tone="t.side === 'buy' ? 'up' : 'down'">
                    {{ t.side === 'buy' ? '买入' : '卖出' }}
                  </Badge>
                  <Badge v-if="t.pending" tone="warn">待确认</Badge>
                  <span class="num text-[11px] text-text-muted">{{ t.date }}</span>
                  <span v-if="relativeLabel(t.date)" class="text-[11px] text-text-muted">
                    {{ relativeLabel(t.date) }}
                  </span>
                </div>
                <div v-if="showFund" class="mt-1 truncate text-[13px] font-medium">
                  {{ fundName(t.fundCode) }}
                </div>
                <div class="num mt-0.5 text-[11px] text-text-muted">
                  <template v-if="t.pending">净值与份额待公布</template>
                  <template v-else>
                    {{ shares(t.shares) }} 份 @
                    {{ t.nav.toFixed(4) }} · 费率 {{ t.feeRate.toFixed(2) }}%
                  </template>
                </div>
              </div>
              <div class="shrink-0 text-right">
                <div class="num text-[14px] font-semibold">{{ money(t.amount) }}</div>
                <div class="num text-[11px] text-warn">费 {{ money(t.fee) }}</div>
              </div>
            </div>
            <div
              v-if="t.note"
              class="mt-2 border-t border-border pt-2 text-[11px] text-text-muted"
            >
              {{ t.note }}
            </div>
            <div class="mt-2 flex items-center justify-end gap-2 border-t border-border pt-2">
              <button
                :disabled="busyId === t.id"
                class="rounded-md px-2 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-40"
                @click="openEdit(t)"
              >
                编辑
              </button>
              <button
                :disabled="busyId === t.id"
                aria-label="删除流水"
                class="flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-up-soft hover:text-up disabled:opacity-40"
                @click="remove(t)"
              >
                <IconTrash :width="13" :height="13" />
              </button>
            </div>
          </div>
        </div>

        <!-- ===== 分页 ===== -->
        <div
          v-if="sorted.length > PAGE_SIZE"
          class="mt-3 flex items-center justify-between gap-3 text-xs text-text-muted"
        >
          <span class="num">
            第 {{ page }} / {{ pageCount }} 页 · 共 {{ sorted.length }} 笔
          </span>
          <div class="flex items-center gap-2">
            <Button size="sm" :disabled="page <= 1" @click="page -= 1">上一页</Button>
            <Button size="sm" :disabled="page >= pageCount" @click="page += 1">下一页</Button>
          </div>
        </div>
      </template>
    </div>

    <TradeFormModal
      :open="formOpen"
      :editing-trade="editing"
      :default-fund-code="createFundCode"
      @close="closeForm"
    />
  </section>
</template>
