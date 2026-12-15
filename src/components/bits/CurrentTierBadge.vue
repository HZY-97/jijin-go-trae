<script setup lang="ts">
import { computed } from 'vue'
import { Badge } from '../ui'
import type { Holding } from '../../types'

const props = defineProps<{ holding: Holding }>()

const tier = computed(
  () =>
    props.holding.fee.redeemTiers.find(
      (t) =>
        props.holding.holdingDays >= t.minDays &&
        (t.maxDays === null || props.holding.holdingDays <= t.maxDays),
    ) ?? null,
)
</script>

<template>
  <span class="inline-flex items-center gap-1">
    <Badge :tone="tier && tier.rate > 0 ? 'warn' : 'down'">
      {{ tier ? `${tier.rate.toFixed(2)}%` : '免赎回费' }}
    </Badge>
    <span
      v-if="holding.daysToNextTier !== null && holding.nextRedeemTier"
      class="num text-[11px] text-text-muted"
    >
      {{ holding.daysToNextTier }}天后→{{ holding.nextRedeemTier.rate.toFixed(2) }}%
    </span>
  </span>
</template>
