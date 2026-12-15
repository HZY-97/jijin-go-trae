<script setup lang="ts">
defineProps<{ label: string; value: string; hint?: string; accent?: boolean }>()
</script>

<template>
  <div class="rounded-xl border border-border p-3">
    <div class="text-[11px] text-text-muted">{{ label }}</div>
    <div :class="['num mt-1 text-[19px] font-semibold', accent ? 'text-up' : 'text-text']">
      {{ value }}
    </div>
    <div v-if="hint" class="num mt-0.5 text-[11px] text-text-muted">{{ hint }}</div>
  </div>
</template>
