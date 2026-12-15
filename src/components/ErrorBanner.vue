<script setup lang="ts">
import { computed } from 'vue'
import { IconAlert } from './icons'
import { useStore } from '../lib/store'

/**
 * 顶部状态横幅：
 *  - 本地数据加载失败 → 提示错误信息
 *  - 行情数据源降级 → 展示 warnings（用了缓存旧值等）
 */
const store = useStore()

const visible = computed(
  () =>
    store.status !== 'loading' &&
    (!!store.error || !store.meta || store.meta.source !== 'live'),
)

const warnings = computed(() => store.meta?.warnings ?? [])
</script>

<template>
  <div
    v-if="visible"
    :class="[
      'mb-4 flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 text-xs',
      store.error ? 'border-warn/30 bg-warn-soft/40' : 'border-info/30 bg-info-soft/40',
    ]"
  >
    <span
      :class="[
        'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg',
        store.error ? 'bg-warn-soft text-warn' : 'bg-info-soft text-info',
      ]"
    >
      <IconAlert :width="14" :height="14" />
    </span>

    <div class="min-w-0 flex-1">
      <div class="font-semibold text-text">
        {{ store.error ? '本地数据加载失败' : '部分数据源降级' }}
      </div>
      <div class="mt-0.5 leading-relaxed text-text-secondary">
        <template v-if="store.error">
          无法读取本地账本或计算持仓，请重试。
          <span class="ml-1 text-text-muted">（{{ store.error }}）</span>
        </template>
        <template v-else>
          净值/费率来自本地缓存，可能不是最新值。
          <ul v-if="warnings.length > 0" class="mt-1 list-disc pl-4 text-text-muted">
            <li v-for="(w, i) in warnings.slice(0, 4)" :key="i">{{ w }}</li>
          </ul>
        </template>
      </div>
    </div>

    <button
      class="shrink-0 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text"
      @click="store.refresh({ force: true })"
    >
      重试
    </button>
  </div>
</template>
