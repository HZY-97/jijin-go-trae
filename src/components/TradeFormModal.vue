<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Button } from './ui'
import { redeemBreakdown, round2, today } from '../lib/calc'
import { shares as fmtShares } from '../lib/format'
import * as api from '../lib/services'
import { useStore } from '../lib/store'
import type { Trade } from '../types'

/**
 * 记一笔 / 编辑流水的表单。
 *
 * 买入：填「买入金额（含费）」+ 日期，应用自动查出当日净值，
 *       按费率档案反算 净金额 = 总额 ÷ (1 + 费率)，再得出 份额 = 净金额 ÷ 净值。
 *       当日净值尚未公布时存为「待确认」，净值公布后自动补全。
 * 卖出：填份额 + 净值，金额与费率自动推导（赎回费按 FIFO 分段精算）。
 *
 * 任何自动值都可以手工覆盖；服务层（services.createTrade）在缺省时也会用同样的规则补全。
 */

interface FormState {
  fundCode: string
  date: string
  side: 'buy' | 'sell'
  shares: string
  nav: string
  amount: string
  /** 买入金额（含费总额），买入方向的主动输入 */
  gross: string
  feeRate: string
  note: string
}

function emptyForm(fundCode = ''): FormState {
  return {
    fundCode,
    date: today(),
    side: 'buy',
    shares: '',
    nav: '',
    amount: '',
    gross: '',
    feeRate: '',
    note: '',
  }
}

const props = defineProps<{
  open: boolean
  editingTrade?: Trade | null
  /** 新建时预置的基金代码（基金详情页的「记一笔」用当前基金） */
  defaultFundCode?: string
}>()
const emit = defineEmits<{ (e: 'close'): void }>()

const store = useStore()
const form = reactive<FormState>(emptyForm())
const amountTouched = ref(false)
const feeTouched = ref(false)
const sharesTouched = ref(false)
const navTouched = ref(false)
const submitting = ref(false)
const error = ref<string | null>(null)

/* ---------- 按日期查净值 ---------- */

const navLookup = ref<api.NavLookup | null>(null)
const navLoading = ref(false)
/** 上次查的是哪只基金哪一天，避免重复查 */
let lastLookupKey = ''

/** 净值提示：非交易日回退 / 待确认 / 取数失败 */
const navHint = computed(() => {
  const hit = navLookup.value
  if (!hit) return null
  if (hit.error) return { tone: 'err' as const, text: `净值查询失败：${hit.error}` }
  if (hit.pending) {
    return {
      tone: 'wait' as const,
      text: `${form.date} 的净值尚未公布，将存为待确认，净值公布后自动补全`,
    }
  }
  if (!hit.exact && hit.navDate) {
    return {
      tone: 'info' as const,
      text: `${form.date} 无净值（非交易日），已用 ${hit.navDate} 的净值 ${hit.nav}`,
    }
  }
  return { tone: 'ok' as const, text: `${form.date} 净值 ${hit.nav}` }
})

/** 只在打开弹窗时初始化表单，后台刷新 store 不应该清掉用户正在填的内容 */
watch(
  [() => props.open, () => props.editingTrade],
  () => {
    if (!props.open) return
    if (props.editingTrade) {
      const t = props.editingTrade
      Object.assign(form, {
        fundCode: t.fundCode,
        date: t.date,
        side: t.side,
        shares: String(t.shares),
        nav: String(t.nav),
        amount: String(t.amount),
        gross: t.side === 'buy' ? String(round2(t.amount + t.fee)) : '',
        feeRate: String(t.feeRate),
        note: t.note ?? '',
      })
      amountTouched.value = true
      feeTouched.value = true
      // 编辑已有流水：净值与份额都是核对过的，不自动覆盖
      sharesTouched.value = true
      navTouched.value = true
    } else {
      const preset = props.defaultFundCode || store.funds[0]?.fund.code || ''
      Object.assign(form, emptyForm(preset))
      amountTouched.value = false
      feeTouched.value = false
      sharesTouched.value = false
      navTouched.value = false
    }
    navLookup.value = null
    lastLookupKey = ''
    error.value = null
  },
  { immediate: true },
)

const record = computed(() => store.funds.find((f) => f.fund.code === form.fundCode))

const shares = computed(() => Number(form.shares) || 0)
const nav = computed(() => Number(form.nav) || 0)
const gross = computed(() => Number(form.gross) || 0)

/** 卖出时用来算赎回分段的既有流水（排除正在编辑的那笔） */
const otherTrades = computed(() =>
  store.trades.filter((t) => t.fundCode === form.fundCode && t.id !== props.editingTrade?.id),
)

/** 赎回分段：按 FIFO 把卖出份额拆到各批次，每段按自己的持有天数匹配档位 */
const redeemInfo = computed(() => {
  if (!record.value || form.side !== 'sell') return null
  return redeemBreakdown(
    otherTrades.value,
    form.date,
    shares.value,
    nav.value,
    record.value.fee.redeemTiers,
  )
})

/**
 * 待确认卖出的赎回费率。
 *
 * 费率 = Σ分段费用 ÷ Σ分段金额，而分段金额 = 份额 × 净值 —— 净值约掉了，
 * 所以费率与净值无关，用名义净值 1 就能算准。只有费用金额依赖净值。
 */
const pendingSellRate = computed(() => {
  if (!record.value || form.side !== 'sell' || shares.value <= 0) return null
  return redeemBreakdown(
    otherTrades.value,
    form.date,
    shares.value,
    1,
    record.value.fee.redeemTiers,
  ).weightedRate
})

/** 赎回分段展示用的费率：待确认时用名义净值算出的费率（与净值无关） */
const displayRedeemRate = computed(() =>
  willBePending.value
    ? pendingSellRate.value ?? 0
    : redeemInfo.value?.weightedRate ?? 0,
)

/** 自动费率：买入取申购费率，卖出取分段加权平均 */
const autoFeeRate = computed(() => {
  if (form.side === 'buy') return record.value?.fee.subscribeRate ?? 0
  if (willBePending.value) return pendingSellRate.value ?? 0
  return redeemInfo.value?.weightedRate ?? 0
})

/**
 * 净金额：买入优先由「买入金额（含费）」按费率反算，否则退回 份额 × 净值。
 * 卖出是 份额 × 净值（赎回费另计）。
 */
const autoAmount = computed(() => {
  if (form.side === 'buy' && gross.value > 0 && !amountTouched.value) {
    const rate = feeTouched.value ? Number(form.feeRate) || 0 : autoFeeRate.value
    return Math.round((gross.value / (1 + rate / 100)) * 100) / 100
  }
  return Math.round(shares.value * nav.value * 100) / 100
})

const amount = computed(() =>
  amountTouched.value ? Number(form.amount) || 0 : autoAmount.value,
)
const feeRate = computed(() =>
  feeTouched.value ? Number(form.feeRate) || 0 : autoFeeRate.value,
)
const fee = computed(() => {
  if (willBePending.value) return 0
  return feeTouched.value
    ? Math.round(amount.value * (feeRate.value / 100) * 100) / 100
    : form.side === 'sell'
      ? redeemInfo.value?.totalFee ?? 0
      : Math.round(amount.value * (feeRate.value / 100) * 100) / 100
})

/** 买入方向是否走「买入金额驱动」的自动补全 */
const autoFill = computed(
  () => form.side === 'buy' && gross.value > 0 && !amountTouched.value,
)

/**
 * 该笔是否存为「待确认」：当日净值还没公布。
 * 用户手填过净值就不算 —— 那是用户自己的数据，不该被判定成待确认。
 */
const willBePending = computed(() => {
  if (navLookup.value?.pending !== true) return false
  if (navTouched.value) return false
  if (form.side === 'buy') return autoFill.value
  return shares.value > 0
})

const canSubmit = computed(
  () =>
    form.fundCode !== '' &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.date) &&
    !submitting.value &&
    (willBePending.value
      ? form.side === 'buy'
        ? gross.value > 0
        : shares.value > 0
      : shares.value > 0 && nav.value >= 0),
)

const overSell = computed(
  () =>
    form.side === 'sell' &&
    redeemInfo.value !== null &&
    redeemInfo.value.available + 1e-9 < shares.value,
)

/** 把查到的净值填进表单，并按需重算份额 / 金额 */
function applyNav(hit: api.NavLookup, force = false) {
  navLookup.value = hit
  if (hit.nav === null) return
  // 净值框已被手工填过（或在编辑已有流水）时不覆盖
  if (navTouched.value && !force) return
  form.nav = String(hit.nav)
  if (!sharesTouched.value && form.side === 'buy' && gross.value > 0 && hit.nav > 0) {
    form.shares = String(round2(autoAmount.value / hit.nav))
  }
}

/**
 * 查当日净值并补全净值 / 份额 / 金额。
 * 净值框已被手工填过（或在编辑已有流水）时不覆盖。
 */
async function lookupNav(force = false) {
  if (!form.fundCode || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return
  const key = `${form.fundCode}|${form.date}`
  if (!force && key === lastLookupKey) return
  lastLookupKey = key
  navLoading.value = true
  try {
    const hit = await api.getNavForDate(form.fundCode, form.date, force)
    applyNav(hit, force)
  } finally {
    navLoading.value = false
  }
}

/**
 * 净值只取决于「基金 + 日期」，所以查一次就够了；
 * 份额 / 金额的联动另行处理。
 */
watch(
  [() => form.fundCode, () => form.date],
  () => {
    if (!props.open) return
    if (!form.fundCode || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)) {
      navLookup.value = null
      return
    }
    void lookupNav()
  },
)

/** 买入金额变了要重算份额；方向变了要重算费率 */
watch(
  [() => form.gross, () => form.side],
  () => {
    if (!props.open) return
    if (navLookup.value && navLookup.value.nav !== null) {
      applyNav(navLookup.value)
    }
  },
)

function onGrossInput(e: Event) {
  form.gross = (e.target as HTMLInputElement).value
  amountTouched.value = false
  sharesTouched.value = false
}

function onAmountInput(e: Event) {
  amountTouched.value = true
  form.amount = (e.target as HTMLInputElement).value
}

function onSharesInput(e: Event) {
  form.shares = (e.target as HTMLInputElement).value
  sharesTouched.value = true
  amountTouched.value = false
}

function onNavInput(e: Event) {
  form.nav = (e.target as HTMLInputElement).value
  navTouched.value = true
  amountTouched.value = false
}

function onFeeRateInput(e: Event) {
  feeTouched.value = true
  form.feeRate = (e.target as HTMLInputElement).value
}

/** 切换方向：两个方向的主输入不同，切过去要把上一个方向留下的值清掉 */
function setSide(v: 'buy' | 'sell') {
  if (form.side === v) return
  form.side = v
  feeTouched.value = false
  amountTouched.value = false
  if (v === 'sell') {
    // 卖出的份额由用户自己填，买入时自动算出来的份额不能沿用
    form.shares = ''
    sharesTouched.value = false
  } else {
    form.gross = ''
  }
}

async function submit() {
  if (!canSubmit.value) return
  submitting.value = true
  error.value = null
  const pending = willBePending.value
  const payload: api.TradePayload = {
    fundCode: form.fundCode,
    date: form.date,
    side: form.side,
    // 待确认的买入差份额（等净值），待确认的卖出差金额与费用（等净值）
    shares: pending && form.side === 'buy' ? 0 : shares.value,
    nav: pending ? 0 : nav.value,
    amount: pending ? 0 : amount.value,
    feeRate: feeRate.value,
    fee: fee.value,
    pending,
  }
  if (form.note.trim()) payload.note = form.note.trim()
  try {
    if (props.editingTrade) await api.updateTrade(props.editingTrade.id, payload)
    else await api.createTrade(payload)
    await store.refresh()
    emit('close')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    submitting.value = false
  }
}

const SIDES: ['buy' | 'sell', string][] = [
  ['buy', '买入 / 申购'],
  ['sell', '卖出 / 赎回'],
]
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
  >
    <div class="absolute inset-0" @click="emit('close')" />
    <div
      class="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-surface shadow-pop sm:rounded-2xl"
    >
      <div class="flex items-center justify-between border-b border-border px-5 py-4">
        <div>
          <h2 class="text-[15px] font-semibold">
            {{ editingTrade ? '编辑流水' : '记一笔' }}
          </h2>
          <p class="mt-0.5 text-xs text-text-muted">
            {{
              form.side === 'buy'
                ? '填买入金额与日期，净值与份额自动补全'
                : '填份额与日期，净值与金额自动补全'
            }}
          </p>
        </div>
        <button
          aria-label="关闭"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-surface-2 hover:text-text"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <!-- 基金 -->
        <label class="block">
          <span class="text-[12px] font-medium text-text-secondary">基金</span>
          <select
            v-model="form.fundCode"
            class="mt-1 h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none focus:border-accent"
            @change="amountTouched = false; feeTouched = false"
          >
            <option value="">请选择基金</option>
            <option v-for="f in store.funds" :key="f.fund.code" :value="f.fund.code">
              {{ f.fund.name }}（{{ f.fund.code }}）
            </option>
          </select>
          <span v-if="store.funds.length === 0" class="mt-1 block text-[11px] text-text-muted">
            还没有基金，请先到「设置 → 添加基金」创建
          </span>
        </label>

        <!-- 方向 -->
        <div>
          <span class="text-[12px] font-medium text-text-secondary">方向</span>
          <div class="mt-1 grid grid-cols-2 gap-2">
            <button
              v-for="[v, label] in SIDES"
              :key="v"
              :class="[
                'h-9 rounded-lg border text-[13px] font-medium transition-colors',
                form.side === v
                  ? v === 'buy'
                    ? 'border-up/40 bg-up-soft text-up'
                    : 'border-down/40 bg-down-soft text-down'
                  : 'border-border bg-surface text-text-secondary hover:bg-surface-2',
              ]"
              @click="setSide(v)"
            >
              {{ label }}
            </button>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="text-[12px] font-medium text-text-secondary">日期</span>
            <input
              v-model="form.date"
              type="date"
              class="num mt-1 h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none focus:border-accent"
            />
          </label>

          <!-- 买入方向：买入金额（含费）是主动输入，净值与份额自动补全 -->
          <label v-if="form.side === 'buy'" class="block">
            <span class="text-[12px] font-medium text-text-secondary">买入金额（含费）</span>
            <div
              class="mt-1 flex h-9 items-center rounded-lg border border-border bg-surface-2 px-2.5 focus-within:border-accent"
            >
              <input
                type="number"
                step="0.01"
                :value="form.gross"
                placeholder="10000"
                class="num w-full bg-transparent text-[13px] outline-none placeholder:text-text-muted"
                @input="onGrossInput"
              />
              <span class="ml-1 shrink-0 text-[11px] text-text-muted">元</span>
            </div>
          </label>

          <!-- 卖出方向：份额是主动输入，净值与金额自动补全 -->
          <label v-else class="block">
            <span class="text-[12px] font-medium text-text-secondary">卖出份额</span>
            <input
              type="number"
              step="0.01"
              :value="form.shares"
              placeholder="1000"
              class="num mt-1 h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none placeholder:text-text-muted focus:border-accent"
              @input="onSharesInput"
            />
          </label>

          <label class="block">
            <span class="text-[12px] font-medium text-text-secondary">成交净值</span>
            <div class="mt-1 flex gap-2">
              <input
                type="number"
                step="0.0001"
                :value="form.nav"
                placeholder="1.2345"
                class="num h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none placeholder:text-text-muted focus:border-accent"
                @input="onNavInput"
              />
              <button
                type="button"
                :disabled="navLoading || !form.fundCode"
                class="shrink-0 rounded-lg border border-border px-2.5 text-[12px] font-medium text-text-secondary transition-colors hover:bg-surface-2 disabled:opacity-40"
                @click="lookupNav(true)"
              >
                {{ navLoading ? '查询中…' : '查当日净值' }}
              </button>
            </div>
            <span
              v-if="navHint"
              :class="[
                'mt-1 block text-[11px] leading-relaxed',
                navHint.tone === 'err'
                  ? 'text-up'
                  : navHint.tone === 'wait'
                    ? 'text-warn'
                    : 'text-text-muted',
              ]"
            >
              {{ navHint.text }}
            </span>
          </label>

          <label v-if="form.side === 'buy'" class="block">
            <span class="text-[12px] font-medium text-text-secondary">份额</span>
            <input
              type="number"
              step="0.01"
              :value="form.shares"
              placeholder="自动计算"
              class="num mt-1 h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none placeholder:text-text-muted focus:border-accent"
              @input="onSharesInput"
            />
          </label>

          <label class="block">
            <span class="text-[12px] font-medium text-text-secondary">净金额（不含费）</span>
            <div
              class="mt-1 flex h-9 items-center rounded-lg border border-border bg-surface-2 px-2.5 focus-within:border-accent"
            >
              <input
                type="number"
                step="0.01"
                :value="form.amount || (autoAmount || '')"
                class="num w-full bg-transparent text-[13px] outline-none"
                @input="onAmountInput"
              />
              <span class="ml-1 shrink-0 text-[11px] text-text-muted">元</span>
            </div>
          </label>
          <label class="block">
            <span class="text-[12px] font-medium text-text-secondary">费率</span>
            <div
              class="mt-1 flex h-9 items-center rounded-lg border border-border bg-surface-2 px-2.5 focus-within:border-accent"
            >
              <input
                type="number"
                step="0.01"
                :value="form.feeRate || (autoFeeRate || '')"
                class="num w-full bg-transparent text-[13px] outline-none"
                @input="onFeeRateInput"
              />
              <span class="ml-1 shrink-0 text-[11px] text-text-muted">%</span>
            </div>
          </label>
          <label class="block">
            <span class="text-[12px] font-medium text-text-secondary">备注（可选）</span>
            <input
              v-model="form.note"
              type="text"
              placeholder="做T卖出"
              class="mt-1 h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none placeholder:text-text-muted focus:border-accent"
            />
          </label>
        </div>

        <!-- 汇总 -->
        <div class="rounded-xl border border-border bg-surface-2 p-4">
          <div class="text-xs font-semibold text-text">本笔测算</div>
          <div class="mt-3 grid grid-cols-3 gap-3">
            <div>
              <div class="text-[11px] text-text-muted">净金额</div>
              <div class="num mt-0.5 text-[15px] font-semibold text-text">
                {{ willBePending ? '—' : `¥${amount.toFixed(2)}` }}
              </div>
            </div>
            <div>
              <div class="text-[11px] text-text-muted">费率</div>
              <div class="num mt-0.5 text-[15px] font-semibold text-text">
                {{ feeRate.toFixed(2) }}%
              </div>
            </div>
            <div>
              <div class="text-[11px] text-text-muted">费用</div>
              <div class="num mt-0.5 text-[15px] font-semibold text-warn">
                {{ willBePending ? '—' : `¥${fee.toFixed(2)}` }}
              </div>
            </div>
          </div>
          <div class="mt-3 flex items-center justify-between border-t border-border pt-2.5">
            <span class="text-[11px] text-text-muted">
              {{ form.side === 'buy' ? '实际支付' : '实际到手' }}
            </span>
            <span class="num text-[13px] font-semibold text-text">
              {{
                willBePending
                  ? '—'
                  : `¥${(form.side === 'buy' ? amount + fee : amount - fee).toFixed(2)}`
              }}
            </span>
          </div>
          <p v-if="!feeTouched" class="mt-3 text-[11px] leading-relaxed text-text-muted">
            {{
              form.side === 'sell'
                ? '费率按先进先出分段匹配（每段按自己批次的持有天数）'
                : '费率按当前费率档案自动匹配'
            }}，留空即用自动值。
          </p>
        </div>

        <!-- 待确认提示 -->
        <div
          v-if="willBePending"
          class="rounded-lg border border-warn/30 bg-warn-soft/40 px-3 py-2 text-[12px] leading-relaxed text-text-secondary"
        >
          该日净值尚未公布，这笔会先存为<b class="font-medium text-text">待确认</b>：
          <template v-if="form.side === 'buy'">净金额与费用已记下，净值与份额</template>
          <template v-else>份额与赎回费率已记下，净值、金额与赎回费</template>
          等净值公布后自动补全（通常当晚或次日）。
        </div>

        <!-- 赎回分段明细 -->
        <div
          v-if="form.side === 'sell' && redeemInfo && redeemInfo.slices.length > 0"
          class="rounded-xl border border-border bg-surface-2 p-4"
        >
          <div class="text-xs font-semibold text-text">赎回分段（先进先出）</div>
          <div class="mt-2 space-y-1">
            <div
              v-for="(s, i) in redeemInfo.slices"
              :key="`${s.lotDate}-${i}`"
              class="flex items-center justify-between gap-3 text-[12px]"
            >
              <span class="text-text-secondary">
                {{ fmtShares(s.shares) }} 份 ← {{ s.lotDate }} 批次（持有
                {{ s.days }} 天）
              </span>
              <span class="num shrink-0 text-text">
                {{ s.rate.toFixed(2) }}% · {{ willBePending ? '—' : `¥${s.fee.toFixed(2)}` }}
              </span>
            </div>
          </div>
          <p class="mt-2 text-[11px] leading-relaxed text-text-muted">
            {{
              redeemInfo.slices.length > 1
                ? `横跨 ${redeemInfo.slices.length} 个批次，费率取加权平均 ${displayRedeemRate.toFixed(2)}%`
                : '最早买入的批次优先赎回'
            }}，按当前费率档案估算{{ willBePending ? '（费用待净值公布后核算）' : '' }}。
          </p>
        </div>

        <div
          v-if="overSell && redeemInfo"
          class="rounded-lg border border-up/30 bg-up-soft px-3 py-2 text-[12px] text-up"
        >
          {{ form.date }} 可赎回份额仅 {{ fmtShares(redeemInfo.available) }} 份，本次卖出
          {{ fmtShares(shares) }} 份
        </div>

        <div
          v-if="error"
          class="rounded-lg border border-up/30 bg-up-soft px-3 py-2 text-[12px] text-up"
        >
          {{ error }}
        </div>
      </div>

      <div class="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
        <Button variant="ghost" @click="emit('close')">取消</Button>
        <Button variant="primary" :disabled="!canSubmit" @click="submit">
          {{ submitting ? '保存中…' : editingTrade ? '保存修改' : '保存' }}
        </Button>
      </div>
    </div>
  </div>
</template>
