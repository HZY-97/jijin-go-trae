<script setup lang="ts">
defineProps<{ label: string; value: string; sub?: string; tone?: number }>()
</script>

<template>
  <div>
    <div class="text-[11px] text-text-muted">{{ label }}</div>
    <div
      :class="[
        'num mt-1 text-[19px] font-semibold',
        tone === undefined || tone === 0 ? 'text-text' : tone > 0 ? 'text-up' : 'text-down',
      ]"
    >
      {{ value }}
    </div>
    <div v-if="$slots.sub || sub" class="num mt-0.5 text-[11px] text-text-muted">
      <slot name="sub">{{ sub }}</slot>
    </div>
  </div>
</template>
