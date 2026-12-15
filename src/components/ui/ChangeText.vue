<script setup lang="ts">
withDefaults(
  defineProps<{
    value: number
    text: string
    className?: string
    showSign?: boolean
  }>(),
  { showSign: true },
)
</script>

<template>
  <span
    :class="[
      'num',
      value > 0 ? 'text-up' : value < 0 ? 'text-down' : 'text-flat',
      className,
    ]"
  >
    <template v-if="showSign && value > 0">+</template>{{ text }}
  </span>
</template>
