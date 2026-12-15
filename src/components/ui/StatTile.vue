<script setup lang="ts">
withDefaults(
  defineProps<{
    label: string
    value?: string
    hint?: string
    tone?: 'default' | 'up' | 'down' | 'accent' | 'warn'
  }>(),
  { tone: 'default' },
)

const toneClass = {
  default: 'text-text',
  up: 'text-up',
  down: 'text-down',
  accent: 'text-accent',
  warn: 'text-warn',
}
</script>

<template>
  <div class="card px-4 py-3.5">
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-medium text-text-muted">{{ label }}</span>
      <span v-if="$slots.icon" class="text-text-muted"><slot name="icon" /></span>
    </div>
    <div class="num mt-1.5 text-[22px] font-semibold leading-tight" :class="toneClass[tone]">
      <slot name="value">{{ value }}</slot>
    </div>
    <div v-if="$slots.hint || hint" class="mt-1 text-xs text-text-muted">
      <slot name="hint">{{ hint }}</slot>
    </div>
  </div>
</template>
