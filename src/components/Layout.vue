<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { useStore } from '../lib/store'
import { useTheme } from '../lib/theme'
import ErrorBanner from './ErrorBanner.vue'
import {
  IconChart,
  IconCoin,
  IconDashboard,
  IconList,
  IconMoon,
  IconSettings,
  IconSun,
  IconWallet,
} from './icons'

const NAV = [
  { to: '/', label: '总览', icon: IconDashboard, end: true },
  { to: '/holdings', label: '持仓', icon: IconWallet, end: false },
  { to: '/transactions', label: '流水', icon: IconList, end: false },
  { to: '/cost', label: '成本', icon: IconCoin, end: false },
  { to: '/settings', label: '设置', icon: IconSettings, end: false },
]

const store = useStore()
const { resolved, toggle } = useTheme()
const route = useRoute()

const isDetail = computed(() => /^\/fund\//.test(route.path))

/** 当前路由是否命中某个导航项 */
function isActive(to: string, end: boolean): boolean {
  return end ? route.path === to : route.path === to || route.path.startsWith(to + '/')
}

// 盘中实时估值拿不到时，退回展示「最新已公布净值」
const hasEstimate = computed(() => store.holdings.some((h) => h.estimateNav !== null))
const latestNavDate = computed(() =>
  store.holdings.reduce((latest, h) => (h.navDate > latest ? h.navDate : latest), ''),
)
</script>

<template>
  <div class="min-h-dvh bg-canvas">
    <!-- ================= 桌面侧边栏 ================= -->
    <aside
      class="fixed inset-y-0 left-0 z-30 hidden w-[228px] flex-col border-r border-border bg-surface lg:flex"
    >
      <div class="flex items-center gap-2.5 px-5 py-5">
        <div
          class="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white"
        >
          <IconChart :width="19" :height="19" />
        </div>
        <div class="leading-tight">
          <div class="text-[15px] font-semibold tracking-tight">基金做T助手</div>
          <div class="text-[11px] text-text-muted">长周期摊薄成本</div>
        </div>
      </div>

      <nav class="flex-1 space-y-0.5 px-3">
        <RouterLink
          v-for="item in NAV"
          :key="item.to"
          :to="item.to"
          :class="[
            'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors',
            isActive(item.to, item.end)
              ? 'bg-accent-soft text-accent'
              : 'text-text-secondary hover:bg-surface-2 hover:text-text',
          ]"
        >
          <component :is="item.icon" :width="17" :height="17" />
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="border-t border-border p-3">
        <div class="rounded-lg bg-surface-2 px-3 py-2.5">
          <div class="text-[11px] text-text-muted">隐性成本累计</div>
          <div class="num mt-0.5 text-[15px] font-semibold text-warn">
            ¥{{ store.summary.hiddenCost.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}
          </div>
          <div class="num mt-0.5 text-[11px] text-text-muted">
            占投入 {{ store.summary.hiddenCostRate.toFixed(2) }}%
          </div>
        </div>
      </div>
    </aside>

    <!-- ================= 主内容 ================= -->
    <div class="lg:pl-[228px]">
      <!-- 顶部栏 -->
      <header
        class="sticky top-0 z-20 border-b border-border bg-canvas/85 backdrop-blur-md"
      >
        <!-- 大盘指数条 -->
        <div class="hidden border-b border-border bg-surface md:block">
          <div
            class="flex items-center gap-6 overflow-x-auto px-5 py-1.5 text-[12px]"
          >
            <div
              v-for="idx in store.market.indices"
              :key="idx.code"
              class="flex shrink-0 items-baseline gap-1.5"
            >
              <span class="text-text-muted">{{ idx.name }}</span>
              <span class="num font-medium text-text">{{ idx.price.toFixed(2) }}</span>
              <span
                :class="[
                  'num',
                  idx.changePct > 0
                    ? 'text-up'
                    : idx.changePct < 0
                      ? 'text-down'
                      : 'text-flat',
                ]"
              >
                {{ idx.changePct > 0 ? '+' : '' }}{{ idx.changePct.toFixed(2) }}%
              </span>
            </div>
            <span class="ml-auto shrink-0 text-[11px] text-text-muted">
              更新 {{ store.market.updatedAt }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-3 px-4 py-3 sm:px-6">
          <RouterLink
            v-if="isDetail"
            to="/holdings"
            class="-ml-1 flex items-center gap-1 rounded-lg px-1.5 py-1 text-text-secondary hover:text-text lg:hidden"
          >
            <span class="text-lg leading-none">‹</span>
          </RouterLink>
          <div class="min-w-0 flex-1 lg:hidden">
            <div class="truncate text-[15px] font-semibold tracking-tight">
              {{ isDetail ? '基金详情' : '基金做T助手' }}
            </div>
          </div>
          <div class="ml-auto flex items-center gap-2">
            <span
              :title="
                hasEstimate
                  ? '盘中实时估值可用'
                  : '天天基金盘中估值接口已下线，仅能展示最近一个已公布净值'
              "
              class="hidden items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1 text-[11px] text-text-secondary sm:inline-flex"
            >
              <span
                :class="[
                  'live-dot h-1.5 w-1.5 rounded-full',
                  hasEstimate ? 'bg-up' : 'bg-warn',
                ]"
              />
              <template v-if="hasEstimate">实时估值已开启</template>
              <template v-else-if="latestNavDate">净值已更新 · {{ latestNavDate }}</template>
              <template v-else>盘中估值不可用</template>
            </span>
            <button
              aria-label="切换主题"
              class="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-2 hover:text-text"
              @click="toggle"
            >
              <IconSun v-if="resolved === 'dark'" :width="16" :height="16" />
              <IconMoon v-else :width="16" :height="16" />
            </button>
          </div>
        </div>
      </header>

      <main class="px-4 pb-24 pt-4 sm:px-6 lg:pb-10">
        <ErrorBanner />
        <RouterView />
      </main>
    </div>

    <!-- ================= 移动端底部 Tab ================= -->
    <nav
      class="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur-md lg:hidden"
    >
      <div class="mx-auto flex max-w-md items-stretch">
        <RouterLink
          v-for="item in NAV"
          :key="item.to"
          :to="item.to"
          :class="[
            'flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors',
            isActive(item.to, item.end) ? 'text-accent' : 'text-text-muted',
          ]"
        >
          <component :is="item.icon" :width="19" :height="19" />
          {{ item.label }}
        </RouterLink>
      </div>
    </nav>
  </div>
</template>
