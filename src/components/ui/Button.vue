<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: 'default' | 'primary' | 'ghost' | 'danger'
    size?: 'sm' | 'md'
    disabled?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  { variant: 'default', size: 'md', type: 'button' },
)

defineOptions({ inheritAttrs: false })

const variants = {
  default:
    'bg-surface-2 text-text border border-border hover:bg-surface-3 hover:border-border-strong',
  primary: 'bg-accent text-white hover:bg-accent-hover border border-transparent shadow-sm',
  ghost: 'bg-transparent text-text-secondary hover:bg-surface-2 border border-transparent',
  danger: 'bg-up-soft text-up border border-transparent hover:brightness-95',
}

const sizes = {
  sm: 'h-8 px-2.5 text-xs gap-1',
  md: 'h-9 px-3.5 text-[13px] gap-1.5',
}
</script>

<template>
  <button
    v-bind="$attrs"
    :type="type"
    :disabled="disabled"
    :class="[
      'inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
      variants[variant],
      sizes[size],
    ]"
  >
    <slot />
  </button>
</template>
