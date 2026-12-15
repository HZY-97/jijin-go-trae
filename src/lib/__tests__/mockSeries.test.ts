import { describe, expect, it } from 'vitest'
import { mockIndexSeries } from '../../data/mockSeries'

describe('mockIndexSeries', () => {
  it('长度正确', () => {
    expect(mockIndexSeries(30)).toHaveLength(30)
    expect(mockIndexSeries(90)).toHaveLength(90)
  })

  it('末点对齐给定的最新点位', () => {
    const s = mockIndexSeries(90, 3950.01)
    expect(s[s.length - 1].value).toBeCloseTo(3950.01, 2)
  })

  it('日期按天递增且格式合法', () => {
    const s = mockIndexSeries(90)
    expect(s.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date))).toBe(true)
    expect(s.every((p, i) => i === 0 || p.date > s[i - 1].date)).toBe(true)
  })

  it('同一参数结果确定（伪随机但可复现）', () => {
    expect(mockIndexSeries(30, 100)).toEqual(mockIndexSeries(30, 100))
  })

  it('点位都是正数', () => {
    expect(mockIndexSeries(90).every((p) => p.value > 0)).toBe(true)
  })
})
