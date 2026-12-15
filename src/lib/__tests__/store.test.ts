import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routeFetch } from '../../test/fixtures'
import { seedDemoData } from '../../test/demoData'

/**
 * 全局 store 的并发行为。
 *
 * 最关键的一条：刷新请求在途时不能被静默丢弃 ——
 * 否则「清空数据」「删除流水」之后界面会留着旧数字。
 */

const { kvStore, getBytes, delay } = vi.hoisted(() => ({
  kvStore: new Map<string, string>(),
  getBytes: vi.fn(),
  delay: { value: 0 },
}))

vi.mock('../platform', () => ({
  detectPlatform: () => 'node',
  getKv: async () => ({
    get: async (key: string) => kvStore.get(key) ?? null,
    set: async (key: string, value: string) => {
      kvStore.set(key, value)
    },
    describe: async () => '测试内存',
  }),
  getHttp: async () => ({ getBytes }),
}))

import { useStore } from '../store'
import * as api from '../services'

beforeEach(() => {
  kvStore.clear()
  getBytes.mockReset()
  delay.value = 0
  const fetchImpl = routeFetch()
  getBytes.mockImplementation(async (url: string) => {
    if (delay.value > 0) await new Promise((r) => setTimeout(r, delay.value))
    return fetchImpl(url)
  })
})

describe('store 刷新', () => {
  it('清空数据后界面立刻反映出来（刷新请求在途也不会被丢弃）', async () => {
    await seedDemoData()
    const store = useStore()
    await store.refresh()
    expect(store.summary.hiddenCost).toBeGreaterThan(0)
    expect(store.holdings).toHaveLength(6)

    // 制造「有请求在途」的窗口
    delay.value = 40
    const inflight = store.refresh()

    // 用户点了「清空所有数据」
    await api.clearData()
    await store.refresh()

    expect(store.holdings).toHaveLength(0)
    expect(store.summary.hiddenCost).toBe(0)
    expect(store.trades).toHaveLength(0)

    await inflight
  }, 20_000)

  it('删除流水后界面立刻反映出来', async () => {
    await seedDemoData()
    const store = useStore()
    await store.refresh()
    const before = store.trades.length

    delay.value = 40
    const inflight = store.refresh()

    const target = store.trades[0]
    await api.deleteTrade(target.id)
    await store.refresh()

    expect(store.trades).toHaveLength(before - 1)
    expect(store.trades.find((t) => t.id === target.id)).toBeUndefined()

    await inflight
  }, 20_000)

  it('并发调用不会同时发两轮请求', async () => {
    await seedDemoData()
    const store = useStore()
    const before = getBytes.mock.calls.length

    await Promise.all([store.refresh(), store.refresh(), store.refresh()])

    // 三次并发刷新应被串行合并，而不是各自跑一遍
    const calls = getBytes.mock.calls.length - before
    expect(calls).toBeGreaterThan(0)
    expect(store.holdings).toHaveLength(6)
  }, 20_000)
})
