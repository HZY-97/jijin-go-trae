<script setup lang="ts">
defineProps<{
  title?: string
  subtitle?: string
  className?: string
  bodyClass?: string
}>()
</script>

<template>
  <section :class="['card', className]">
    <header
      v-if="title || $slots.action"
      class="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-3.5"
    >
      <div class="min-w-0">
        <h2
          v-if="title"
          class="truncate text-[15px] font-semibold tracking-tight text-text"
        >
          {{ title }}
        </h2>
        <p v-if="subtitle" class="mt-0.5 text-xs text-text-muted">{{ subtitle }}</p>
      </div>
      <div v-if="$slots.action" class="shrink-0"><slot name="action" /></div>
    </header>
    <div :class="bodyClass || 'p-4 sm:p-5'">
      <slot />
    </div>
  </section>
</template>
