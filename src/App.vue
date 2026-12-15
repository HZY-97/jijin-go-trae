<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { RouterView } from 'vue-router'
import { useStore } from './lib/store'

const store = useStore()
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  void store.refresh()
})

// 自动刷新：设置变化或状态变为 ready 时重建定时器
watch(
  () => [store.settings.autoRefresh, store.settings.refreshSeconds, store.status],
  () => {
    if (timer) clearInterval(timer)
    timer = null
    if (!store.settings.autoRefresh || store.status !== 'ready') return
    timer = setInterval(() => void store.refresh(), store.settings.refreshSeconds * 1000)
  },
  { immediate: true },
)

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <RouterView />
</template>
