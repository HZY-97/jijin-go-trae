<script setup lang="ts">
defineProps<{ text?: string }>()
</script>

<template>
  <div class="mb-2 flex items-center justify-between gap-3 px-1">
    <h3 class="text-xs font-semibold tracking-wide text-text-muted uppercase">
      <slot>{{ text }}</slot>
    </h3>
    <slot name="action" />
  </div>
</template>
