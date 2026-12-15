<script setup lang="ts">
defineProps<{ label: string; desc: string; checked: boolean }>()
const emit = defineEmits<{ (e: 'update:checked', v: boolean): void }>()
</script>

<template>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <div class="text-[13px] font-medium">{{ label }}</div>
      <p class="mt-0.5 text-xs leading-relaxed text-text-muted">{{ desc }}</p>
    </div>
    <button
      role="switch"
      :aria-checked="checked"
      :class="[
        'relative h-6 w-11 shrink-0 rounded-full transition-colors',
        checked ? 'bg-accent' : 'bg-surface-3',
      ]"
      @click="emit('update:checked', !checked)"
    >
      <span
        :class="[
          'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-0.5',
        ]"
      />
    </button>
  </div>
</template>
