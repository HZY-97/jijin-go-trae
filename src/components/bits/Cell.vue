<script setup lang="ts">
withDefaults(
  defineProps<{ label: string; value: string; tone?: number; color?: string }>(),
  {},
)
</script>

<template>
  <div>
    <div class="text-[10px] text-text-muted">{{ label }}</div>
    <div
      :class="[
        'num mt-0.5 text-[13px] font-medium',
        color ??
          (tone === undefined
            ? 'text-text'
            : tone > 0
              ? 'text-up'
              : tone < 0
                ? 'text-down'
                : 'text-text'),
      ]"
    >
      {{ value }}
    </div>
  </div>
</template>
