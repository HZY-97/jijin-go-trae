<script setup lang="ts">
defineProps<{ label: string; value?: string; sub?: string }>()
</script>

<template>
  <div>
    <div class="text-[11px] text-text-muted">{{ label }}</div>
    <div class="num mt-0.5 text-[15px] font-semibold">
      <slot name="value">{{ value }}</slot>
    </div>
    <div v-if="$slots.sub || sub" class="num mt-0.5 text-[11px] text-text-muted">
      <slot name="sub">{{ sub }}</slot>
    </div>
  </div>
</template>
