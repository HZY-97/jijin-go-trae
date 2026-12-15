import { describe, expect, it } from 'vitest'
import {
  absPct,
  compactMoney,
  compactNum,
  money,
  nav,
  pct,
  relativeDay,
  shares,
  shortDate,
  signedMoney,
  trendClass,
} from '../format'

describe('money', () => {
  it('千分位 + 两位小数', () => {
    expect(money(1234.5)).toBe('¥1,234.50')
    expect(money(0)).toBe('¥0.00')
  })

  it('负数带前缀', () => {
    expect(money(-1234.5)).toBe('-¥1,234.50')
  })

  it('小数位可调', () => {
    expect(money(1234.5, 0)).toBe('¥1,235')
    expect(money(1234.5, 4)).toBe('¥1,234.5000')
  })
})

describe('signedMoney', () => {
  it('正数带加号，负数带减号', () => {
    expect(signedMoney(100)).toBe('+¥100.00')
    expect(signedMoney(-100)).toBe('-¥100.00')
    expect(signedMoney(0)).toBe('¥0.00')
  })
})

describe('pct / absPct', () => {
  it('带符号', () => {
    expect(pct(1.234)).toBe('+1.23%')
    expect(pct(-1.234)).toBe('-1.23%')
    expect(pct(0)).toBe('0.00%')
  })

  it('绝对值不带符号', () => {
    expect(absPct(-1.234)).toBe('1.23%')
    expect(absPct(1.234)).toBe('1.23%')
  })
})

describe('shares / nav', () => {
  it('份额千分位', () => {
    expect(shares(12345.678)).toBe('12,345.68')
  })

  it('净值固定四位', () => {
    expect(nav(1.5)).toBe('1.5000')
  })
})

describe('compactMoney / compactNum', () => {
  it('万 / 亿 分档', () => {
    expect(compactMoney(12345)).toBe('¥1.23万')
    expect(compactMoney(123456789)).toBe('¥1.23亿')
    expect(compactMoney(999)).toBe('¥999.00')
  })

  it('负数保留符号', () => {
    expect(compactMoney(-12345)).toBe('-¥1.23万')
    expect(compactNum(-12345)).toBe('-1.23万')
  })

  it('compactNum 不带货币符号', () => {
    expect(compactNum(999)).toBe('999')
    expect(compactNum(123456789)).toBe('1.23亿')
  })
})

describe('shortDate', () => {
  it('转成「11月19日」', () => {
    expect(shortDate('2026-11-19')).toBe('11月19日')
    expect(shortDate('2026-01-05')).toBe('1月5日')
  })
})

describe('relativeDay', () => {
  it('今天 / 昨天 / 前天', () => {
    expect(relativeDay('2026-12-03', '2026-12-03')).toBe('今天')
    expect(relativeDay('2026-12-02', '2026-12-03')).toBe('昨天')
    expect(relativeDay('2026-12-01', '2026-12-03')).toBe('前天')
  })

  it('未来日期', () => {
    expect(relativeDay('2026-12-10', '2026-12-03')).toBe('7天后')
  })

  it('不传 now 时用今天', () => {
    expect(relativeDay(new Date().toISOString().slice(0, 10))).toBe('今天')
  })

  it('30 天内显示天数，更早显示具体日期', () => {
    expect(relativeDay('2026-11-20', '2026-12-03')).toBe('13天前')
    expect(relativeDay('2026-01-01', '2026-12-03')).toBe('1月1日')
  })
})

describe('trendClass', () => {
  it('按正负返回语义色', () => {
    expect(trendClass(1)).toBe('text-up')
    expect(trendClass(-1)).toBe('text-down')
    expect(trendClass(0)).toBe('text-flat')
  })
})
