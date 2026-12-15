<script setup lang="ts">
defineProps<{ label: string; value: number; accent?: boolean }>()
</script>

<template>
  <div>
    <div class="text-[11px] text-text-muted">{{ label }}</div>
    <div
      :class="[
        'num mt-0.5 text-[15px] font-semibold',
        accent ? 'text-warn' : 'text-text',
      ]"
    >
      ¥{{
        value.toLocaleString('zh-CN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      }}
    </div>
  </div>
</template>
