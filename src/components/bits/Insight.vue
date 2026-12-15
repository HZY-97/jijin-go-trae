<script setup lang="ts">
defineProps<{ title: string; value: string; desc: string }>()
</script>

<template>
  <div class="rounded-lg bg-surface-2 px-3 py-2.5">
    <div class="text-[11px] text-text-muted">{{ title }}</div>
    <div class="num mt-0.5 truncate text-[14px] font-semibold">{{ value }}</div>
    <p class="mt-1 text-[11px] leading-relaxed text-text-secondary">{{ desc }}</p>
  </div>
</template>
