<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '../components/ui'
import { IconFilter, IconPlus } from '../components/icons'
import TradeLedger from '../components/TradeLedger.vue'
import { money } from '../lib/format'
import { useStore } from '../lib/store'

type Filter = 'all' | 'buy' | 'sell'

const store = useStore()

const filter = ref<Filter>('all')
const ledgerRef = ref<InstanceType<typeof TradeLedger> | null>(null)

/** 按当前筛选条件过滤；排序交给 TradeLedger（它自己也要排一次） */
const filtered = computed(() => {
  switch (filter.value) {
    case 'buy':
      return store.trades.filter((t) => t.side === 'buy')
    case 'sell':
      return store.trades.filter((t) => t.side === 'sell')
    default:
      return store.trades
  }
})

/** 当前筛选结果的费用合计 */
const totalFee = computed(() => filtered.value.reduce((s, t) => s + t.fee, 0))

const filterOptions: [Filter, string][] = [
  ['all', '全部'],
  ['buy', '买入'],
  ['sell', '卖出'],
]

// 换筛选条件就回到第一页
watch(filter, () => ledgerRef.value?.resetPage())
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="text-[20px] font-semibold tracking-tight sm:text-[22px]">交易流水</h1>
        <p class="mt-0.5 text-xs text-text-muted">
          共 {{ store.trades.length }} 笔 · 当前筛选费用合计 {{ money(totalFee) }}
        </p>
      </div>
      <Button variant="primary" @click="ledgerRef?.openCreate()">
        <IconPlus :width="15" :height="15" />
        记一笔
      </Button>
    </div>

    <!-- 筛选 -->
    <div class="flex items-center gap-2 overflow-x-auto pb-1">
      <span class="flex shrink-0 items-center gap-1 text-xs text-text-muted">
        <IconFilter :width="13" :height="13" />
      </span>
      <button
        v-for="[k, label] in filterOptions"
        :key="k"
        @click="filter = k"
        :class="[
          'shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
          filter === k
            ? 'bg-accent text-white'
            : 'bg-surface text-text-secondary hover:bg-surface-2',
        ]"
      >
        {{ label }}
      </button>
    </div>

    <TradeLedger
      ref="ledgerRef"
      :trades="filtered"
      show-fund
      empty-title="没有符合条件的流水"
      empty-description="换个筛选条件试试"
    />
  </div>
</template>
