<script setup lang="ts">
defineProps<{ label: string; value: string }>()
</script>

<template>
  <div class="rounded-lg border border-border px-3 py-2">
    <div class="text-[11px] text-text-muted">{{ label }}</div>
    <div class="num mt-0.5 text-[15px] font-semibold">{{ value }}</div>
  </div>
</template>
