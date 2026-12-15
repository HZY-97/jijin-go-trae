<script setup lang="ts">
defineProps<{ label: string; value: string; suffix?: string; hint?: string }>()
const emit = defineEmits<{ (e: 'update:value', v: string): void }>()
</script>

<template>
  <label class="block">
    <span class="text-[12px] font-medium text-text-secondary">{{ label }}</span>
    <div class="mt-1 flex h-9 items-center rounded-lg border border-border bg-surface px-2.5 focus-within:border-accent">
      <input
        type="number"
        step="0.01"
        :value="value"
        class="num w-full bg-transparent text-[13px] outline-none"
        @input="emit('update:value', ($event.target as HTMLInputElement).value)"
      />
      <span v-if="suffix" class="ml-1 shrink-0 text-[11px] text-text-muted">{{ suffix }}</span>
    </div>
    <span v-if="hint" class="mt-1 block text-[11px] text-text-muted">{{ hint }}</span>
  </label>
</template>
