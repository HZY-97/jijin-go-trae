<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import { Badge, Button, Card } from '../components/ui'
import { Stat, ToggleRow } from '../components/bits'
import { IconMonitor, IconMoon, IconSun } from '../components/icons'
import { useTheme, type ThemeMode } from '../lib/theme'
import { useStore } from '../lib/store'
import * as api from '../lib/services'
import type { HealthInfo } from '../types'

const store = useStore()
const { mode, setMode } = useTheme()

const health = ref<HealthInfo | null>(null)
const busy = ref<string | null>(null)
const message = ref<{ tone: 'ok' | 'err'; text: string } | null>(null)
const fileRef = ref<HTMLInputElement | null>(null)

/** 外观选项 */
const themeModes: { value: ThemeMode; label: string; icon: Component }[] = [
  { value: 'light', label: '浅色', icon: IconSun },
  { value: 'dark', label: '深色', icon: IconMoon },
  { value: 'system', label: '跟随系统', icon: IconMonitor },
]

/** 刷新间隔候选（秒） */
const REFRESH_SECOND_OPTIONS = [15, 30, 60, 120]

// 持仓/流水数量变化时重新读取运行环境信息
watch(
  [() => store.holdings.length, () => store.trades.length],
  () => {
    api
      .getHealth()
      .then((h) => {
        health.value = h
      })
      .catch(() => {
        health.value = null
      })
  },
  { immediate: true },
)

async function run(key: string, fn: () => Promise<void>) {
  busy.value = key
  message.value = null
  try {
    await fn()
  } catch (err) {
    message.value = {
      tone: 'err',
      text: err instanceof Error ? err.message : '操作失败',
    }
  } finally {
    busy.value = null
  }
}

function handleExport() {
  return run('export', async () => {
    const data = await api.exportData()
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fund-t-backup-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    message.value = { tone: 'ok', text: '已导出备份文件' }
  })
}

function handleImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  void run('import', async () => {
    const parsed = JSON.parse(await file.text())
    const res = await api.importData({
      funds: Array.isArray(parsed.funds) ? parsed.funds : [],
      trades: Array.isArray(parsed.trades) ? parsed.trades : [],
      settings: parsed.settings ?? {},
    })
    await store.refresh()
    message.value = {
      tone: 'ok',
      text: `已导入 ${res.importedFunds} 只基金、${res.importedTrades} 笔流水`,
    }
  })
}

function handleClear() {
  if (!window.confirm('确定清空全部基金与流水？该操作不可撤销。')) return
  void run('clear', async () => {
    await api.clearData()
    await store.refresh()
    message.value = { tone: 'ok', text: '已清空全部数据' }
  })
}

/** 打开系统文件选择框 */
function openFilePicker() {
  fileRef.value?.click()
}

function setRefreshSeconds(s: number) {
  void store.saveSettings({ refreshSeconds: s })
}

/** 开关项：写入 store 后立即落库 */
const autoRefresh = computed({
  get: () => store.settings.autoRefresh,
  set: (v: boolean) => void store.saveSettings({ autoRefresh: v }),
})

const remindTier = computed({
  get: () => store.settings.remindTier,
  set: (v: boolean) => void store.saveSettings({ remindTier: v }),
})
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-4">
    <div>
      <h1 class="text-[20px] font-semibold tracking-tight sm:text-[22px]">设置</h1>
      <p class="mt-0.5 text-xs text-text-muted">单用户本地使用 · 数据保存在本机</p>
    </div>

    <div
      v-if="message"
      :class="[
        'rounded-lg border px-3 py-2 text-[12px]',
        message.tone === 'ok'
          ? 'border-accent-border bg-accent-soft text-accent'
          : 'border-up/30 bg-up-soft text-up',
      ]"
    >
      {{ message.text }}
    </div>

    <!-- 外观 -->
    <Card title="外观" subtitle="默认跟随系统，可手动覆盖">
      <div class="grid grid-cols-3 gap-2">
        <button
          v-for="item in themeModes"
          :key="item.value"
          :class="[
            'flex flex-col items-center gap-1.5 rounded-xl border p-3 transition-colors',
            mode === item.value
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-border text-text-secondary hover:bg-surface-2',
          ]"
          @click="setMode(item.value)"
        >
          <component :is="item.icon" :width="18" :height="18" />
          <span class="text-[12px] font-medium">{{ item.label }}</span>
        </button>
      </div>
    </Card>

    <!-- 数据刷新 -->
    <Card title="数据刷新" subtitle="净值与大盘指数的更新节奏">
      <div class="space-y-4">
        <ToggleRow
          v-model:checked="autoRefresh"
          label="自动刷新"
          desc="按设定间隔重新拉取净值与大盘指数"
        />
        <div class="h-px bg-border" />
        <div>
          <div class="text-[13px] font-medium">刷新间隔</div>
          <div class="mt-2 flex gap-2">
            <button
              v-for="s in REFRESH_SECOND_OPTIONS"
              :key="s"
              :class="[
                'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                store.settings.refreshSeconds === s
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-border text-text-secondary hover:bg-surface-2',
              ]"
              @click="setRefreshSeconds(s)"
            >
              {{ s }} 秒
            </button>
          </div>
        </div>
      </div>
    </Card>

    <!-- 提醒规则 -->
    <Card title="提醒规则" subtitle="赎回费档位变更时提示">
      <div class="space-y-4">
        <ToggleRow
          v-model:checked="remindTier"
          label="赎回费档位提醒"
          desc="当某只基金即将进入更低赎回费档位时提示"
        />
      </div>
    </Card>

    <!-- 数据管理 -->
    <Card title="数据管理" subtitle="全部保存在本机，不经过任何服务器">
      <div class="space-y-3">
        <div class="grid grid-cols-3 gap-3">
          <Stat label="基金" :value="`${store.holdings.length}`" />
          <Stat label="交易流水" :value="`${store.trades.length}`" />
          <Stat label="隐性成本" :value="`¥${store.summary.hiddenCost.toFixed(0)}`" />
        </div>
        <div class="rounded-lg border border-border bg-surface-2 px-3 py-2.5">
          <div class="text-[12px] font-medium">数据存放位置</div>
          <code class="mt-1 block text-[11px] break-all text-text-muted">
            {{ health ? health.storage : '读取中…' }}
          </code>
          <div v-if="health" class="mt-1 text-[11px] text-text-muted">
            运行环境 {{ health.platform }} · 版本 v{{ health.version }}
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button variant="default" :disabled="busy === 'export'" @click="handleExport">
            {{ busy === 'export' ? '导出中…' : '导出数据 (JSON)' }}
          </Button>
          <Button variant="default" :disabled="busy === 'import'" @click="openFilePicker">
            {{ busy === 'import' ? '导入中…' : '导入数据' }}
          </Button>
          <Button variant="danger" :disabled="busy === 'clear'" @click="handleClear">
            {{ busy === 'clear' ? '清空中…' : '清空所有数据' }}
          </Button>
          <input
            ref="fileRef"
            type="file"
            accept="application/json,.json"
            class="hidden"
            @change="handleImportFile"
          />
        </div>
      </div>
    </Card>

    <!-- 关于 -->
    <Card title="关于">
      <div class="flex items-start justify-between gap-4">
        <div>
          <div class="text-[13px] font-medium">基金做 T 助手</div>
          <p class="mt-1 text-xs leading-relaxed text-text-muted">
            长周期持有场外基金，通过择时做 T 稀释持仓成本，
            并把买入费、每日持有费、卖出费这些隐性成本完整摊开。
          </p>
          <p class="mt-2 text-[11px] leading-relaxed text-text-muted">
            行情与费率来自天天基金 / 新浪财经；盘中实时估值接口已下线，
            页面展示的是最近一个已公布净值。
          </p>
        </div>
        <Badge tone="accent">v0.1.0</Badge>
      </div>
    </Card>
  </div>
</template>
