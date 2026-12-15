<script lang="ts">
/** 通用坐标轴配置 */
export function axisStyle(theme: 'light' | 'dark') {
  const dark = theme === 'dark'
  return {
    axisLine: { lineStyle: { color: dark ? '#33435f' : '#e4e8ee' } },
    axisTick: { show: false },
    axisLabel: { color: dark ? '#6f7d95' : '#8a93a3', fontSize: 10 },
    splitLine: {
      lineStyle: { color: dark ? '#22304a' : '#eef1f5', type: 'dashed' as const },
    },
  }
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart, PieChart, BarChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useTheme } from '../lib/theme'

echarts.use([
  LineChart,
  PieChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  CanvasRenderer,
])

const props = withDefaults(
  defineProps<{
    /** 图表配置工厂：主题变化时重新生成 */
    option: (theme: 'light' | 'dark') => Record<string, unknown>
    height?: number | string
    className?: string
  }>(),
  { height: 260, className: '' },
)

/**
 * ECharts 包装：自动跟随明暗主题，并注入统一的设计 token。
 * 仅注册用到的图表与组件，避免打包整个 echarts。
 */
const { resolved } = useTheme()
const el = ref<HTMLDivElement | null>(null)
let chart: echarts.ECharts | null = null

const merged = computed(() => {
  const isDark = resolved.value === 'dark'
  const base = {
    color: isDark
      ? ['#5b8dff', '#2ec48a', '#f2555b', '#e5a13a', '#35b6cf', '#a78bfa']
      : ['#2f6df6', '#17a673', '#dc2f36', '#d98207', '#0f9bb5', '#7c5cf0'],
    backgroundColor: 'transparent',
    textStyle: {
      color: isDark ? '#a9b5c9' : '#4a5567',
      fontFamily: "'Inter', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
      fontSize: 11,
    },
    animationDuration: 420,
    tooltip: {
      backgroundColor: isDark ? '#1b2740' : '#ffffff',
      borderColor: isDark ? '#33435f' : '#e4e8ee',
      borderWidth: 1,
      padding: [8, 10],
      textStyle: { color: isDark ? '#e8edf6' : '#0d1526', fontSize: 12 },
      extraCssText:
        'box-shadow: 0 8px 32px rgba(13,21,38,.14); border-radius: 10px;',
    },
  }
  const option = props.option(resolved.value)
  return {
    ...base,
    ...option,
    // 图表自带的 tooltip 只写自己关心的项（如 trigger / formatter），其余样式沿用基础配置
    tooltip: {
      ...base.tooltip,
      ...(option.tooltip as Record<string, unknown> | undefined),
    },
  }
})

watch(
  merged,
  (option) => {
    if (!el.value) return
    if (!chart) {
      chart = echarts.init(el.value, undefined, { renderer: 'canvas' })
    }
    chart.setOption(option, { notMerge: true })
  },
  { immediate: true, flush: 'post' },
)

// 容器尺寸变化时重绘（响应式布局切换时必需）
onMounted(() => {
  if (!el.value) return
  const observer = new ResizeObserver(() => chart?.resize())
  observer.observe(el.value)
  onBeforeUnmount(() => observer.disconnect())
})

onBeforeUnmount(() => {
  chart?.dispose()
  chart = null
})

const boxStyle = computed(() => ({
  height: typeof props.height === 'number' ? `${props.height}px` : props.height,
  width: '100%',
}))
</script>

<template>
  <div ref="el" :style="boxStyle" :class="className" />
</template>
