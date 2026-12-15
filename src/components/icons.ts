import { defineComponent, h, type VNodeChild } from 'vue'

/** 精简线性图标集（stroke 继承 currentColor） */
type IconProps = { width?: number; height?: number }

function base(props: IconProps) {
  return {
    width: props.width ?? 18,
    height: props.height ?? 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.7,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }
}

/**
 * 造一个图标组件。
 * inheritAttrs: false + 手动把 attrs 摊到 <svg> 上，
 * 这样 class / style / 事件能落到根元素，又不会重复应用。
 */
function makeIcon(name: string, children: () => VNodeChild[]) {
  return defineComponent({
    name,
    props: { width: Number, height: Number },
    inheritAttrs: false,
    setup(props, { attrs }) {
      return () => h('svg', { ...base(props), ...attrs }, children())
    },
  })
}

export const IconDashboard = makeIcon('IconDashboard', () => [
  h('rect', { x: 3, y: 3, width: 7, height: 9, rx: 1.5 }),
  h('rect', { x: 14, y: 3, width: 7, height: 5, rx: 1.5 }),
  h('rect', { x: 14, y: 12, width: 7, height: 9, rx: 1.5 }),
  h('rect', { x: 3, y: 16, width: 7, height: 5, rx: 1.5 }),
])

export const IconWallet = makeIcon('IconWallet', () => [
  h('path', { d: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H18a2 2 0 0 1 2 2v1' }),
  h('rect', { x: 3, y: 7.5, width: 18, height: 12, rx: 2.5 }),
  h('circle', { cx: 16.5, cy: 13.5, r: 1.3 }),
])

export const IconSwap = makeIcon('IconSwap', () => [
  h('path', { d: 'M4 8h13l-3.5-3.5M20 16H7l3.5 3.5' }),
])

export const IconChart = makeIcon('IconChart', () => [
  h('path', { d: 'M4 19V5M4 19h16' }),
  h('path', { d: 'M8 15l3.5-4.5 3 2.5L20 7' }),
])

export const IconCoin = makeIcon('IconCoin', () => [
  h('circle', { cx: 12, cy: 12, r: 8.5 }),
  h('path', { d: 'M9.5 9.5h4a2 2 0 0 1 0 4h-3.5a2 2 0 0 0 0 4h4M12 7.5v9' }),
])

export const IconList = makeIcon('IconList', () => [
  h('path', { d: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01' }),
])

export const IconSettings = makeIcon('IconSettings', () => [
  h('circle', { cx: 12, cy: 12, r: 3 }),
  h('path', {
    d: 'M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.7 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.7a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.1 4.7a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.3 9v.05a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z',
  }),
])

export const IconSun = makeIcon('IconSun', () => [
  h('circle', { cx: 12, cy: 12, r: 4 }),
  h('path', {
    d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  }),
])

export const IconMoon = makeIcon('IconMoon', () => [
  h('path', { d: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z' }),
])

export const IconMonitor = makeIcon('IconMonitor', () => [
  h('rect', { x: 2.5, y: 4, width: 19, height: 12, rx: 2 }),
  h('path', { d: 'M8 20h8M12 16v4' }),
])

export const IconPlus = makeIcon('IconPlus', () => [
  h('path', { d: 'M12 5v14M5 12h14' }),
])

export const IconSearch = makeIcon('IconSearch', () => [
  h('circle', { cx: 11, cy: 11, r: 7 }),
  h('path', { d: 'm20 20-3.5-3.5' }),
])

export const IconChevronRight = makeIcon('IconChevronRight', () => [
  h('path', { d: 'm9 6 6 6-6 6' }),
])

export const IconArrowLeft = makeIcon('IconArrowLeft', () => [
  h('path', { d: 'm15 6-6 6 6 6' }),
])

export const IconAlert = makeIcon('IconAlert', () => [
  h('circle', { cx: 12, cy: 12, r: 9 }),
  h('path', { d: 'M12 8v5M12 16h.01' }),
])

export const IconClock = makeIcon('IconClock', () => [
  h('circle', { cx: 12, cy: 12, r: 9 }),
  h('path', { d: 'M12 7v5l3 2' }),
])

export const IconFilter = makeIcon('IconFilter', () => [
  h('path', { d: 'M3 5h18l-7 8v6l-4 2v-8L3 5Z' }),
])

export const IconTrash = makeIcon('IconTrash', () => [
  h('path', {
    d: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12',
  }),
])
