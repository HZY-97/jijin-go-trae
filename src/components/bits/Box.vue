<script setup lang="ts">
import { money } from '../../lib/format'

defineProps<{
  label: string
  value: number
  hint: string
  color: string
}>()
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5">
      <span class="h-2 w-2 rounded-full" :style="{ background: color }" />
      <span class="text-[11px] text-text-muted">{{ label }}</span>
    </div>
    <div class="num mt-1 text-[17px] font-semibold">{{ money(value) }}</div>
    <div class="text-[11px] text-text-muted">{{ hint }}</div>
  </div>
</template>
