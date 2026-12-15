<script setup lang="ts">
defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div class="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
    <div class="flex h-11 w-11 items-center justify-center rounded-full bg-surface-3 text-text-muted">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      >
        <path d="M4 7h16M4 12h10M4 17h7" />
      </svg>
    </div>
    <p class="text-sm font-medium text-text">{{ title }}</p>
    <p v-if="description" class="max-w-xs text-xs leading-relaxed text-text-muted">
      {{ description }}
    </p>
    <div v-if="$slots.action" class="mt-2"><slot name="action" /></div>
  </div>
</template>
