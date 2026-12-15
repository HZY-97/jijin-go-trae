import { computed, ref, watch } from 'vue'

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'jijin-theme'

function readStoredMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  } catch {
    return 'system'
  }
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

const mode = ref<ThemeMode>(readStoredMode())
const systemDark = ref(systemPrefersDark())

// 跟随系统
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  mq.addEventListener('change', (e) => {
    systemDark.value = e.matches
  })
}

const resolved = computed<ResolvedTheme>(() =>
  mode.value === 'system' ? (systemDark.value ? 'dark' : 'light') : mode.value,
)

// 把主题落到 <html> 上
watch(
  resolved,
  (r) => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.classList.toggle('dark', r === 'dark')
    root.style.colorScheme = r
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', r === 'dark' ? '#0b1220' : '#f4f6f9')
  },
  { immediate: true },
)

function setMode(m: ThemeMode) {
  mode.value = m
  try {
    localStorage.setItem(STORAGE_KEY, m)
  } catch {
    /* 隐私模式下写不进去，忽略 */
  }
}

function toggle() {
  setMode(resolved.value === 'dark' ? 'light' : 'dark')
}

/** 主题状态（模块级单例，所有组件共享） */
export function useTheme() {
  return { mode, resolved, setMode, toggle }
}
