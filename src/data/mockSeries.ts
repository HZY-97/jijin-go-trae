/**
 * 总览页的大盘走势占位序列（沪深300 近 90 日示意）。
 * 真实指数只有当前点位没有历史，这里用确定性伪随机画一条趋势线，末点对齐当前点位。
 */

export function mockIndexSeries(days = 90, lastPrice = 3950.01): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = []
  const start = new Date()
  start.setDate(start.getDate() - days)
  const raw: number[] = []
  let v = 1
  for (let i = 0; i < days; i++) {
    v *= 1 + Math.sin(i / 9) * 0.008 + (((i * 29) % 100) / 100 - 0.5) * 0.011
    raw.push(v)
  }
  const scale = lastPrice / raw[raw.length - 1]
  for (let i = 0; i < days; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const p = (n: number) => String(n).padStart(2, '0')
    out.push({
      date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      value: Number((raw[i] * scale).toFixed(2)),
    })
  }
  return out
}
