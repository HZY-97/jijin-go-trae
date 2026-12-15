<script setup lang="ts">
withDefaults(
  defineProps<{
    tone?: 'neutral' | 'accent' | 'up' | 'down' | 'warn' | 'info'
    className?: string
  }>(),
  { tone: 'neutral' },
)

const tones: Record<string, string> = {
  neutral: 'bg-surface-3 text-text-secondary',
  accent: 'bg-accent-soft text-accent',
  up: 'bg-up-soft text-up',
  down: 'bg-down-soft text-down',
  warn: 'bg-warn-soft text-warn',
  info: 'bg-info-soft text-info',
}
</script>

<template>
  <span
    :class="[
      'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
      tones[tone],
      className,
    ]"
  >
    <slot />
  </span>
</template>
