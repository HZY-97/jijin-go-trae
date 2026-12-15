<script setup lang="ts">
import { computed } from 'vue'
import { money } from '../../lib/format'

const props = defineProps<{
  label: string
  value: number
  total: number
  color: string
}>()

const ratio = computed(() => (props.total > 0 ? (props.value / props.total) * 100 : 0))
</script>

<template>
  <div class="rounded-xl border border-border p-3">
    <div class="flex items-center gap-1.5">
      <span class="h-2 w-2 rounded-full" :style="{ background: color }" />
      <span class="text-[11px] text-text-muted">{{ label }}</span>
    </div>
    <div class="num mt-1.5 text-[18px] font-semibold">{{ money(value) }}</div>
    <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
      <div
        class="h-full rounded-full transition-all"
        :style="{ width: `${Math.max(2, ratio)}%`, background: color }"
      />
    </div>
    <div class="num mt-1 text-[11px] text-text-muted">占隐性成本 {{ ratio.toFixed(1) }}%</div>
  </div>
</template>
