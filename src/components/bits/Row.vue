<script setup lang="ts">
defineProps<{ label: string; value: string; tone?: 'warn'; strong?: boolean }>()
</script>

<template>
  <div class="flex items-center justify-between text-[13px]">
    <span :class="strong ? 'font-medium' : 'text-text-secondary'">{{ label }}</span>
    <span
      :class="[
        'num',
        strong ? 'font-semibold' : 'font-medium',
        tone === 'warn' ? 'text-warn' : 'text-text',
      ]"
    >
      {{ value }}
    </span>
  </div>
</template>
