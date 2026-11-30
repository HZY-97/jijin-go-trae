import { IconAlert } from './icons'
import { useStore } from '../lib/store'

/**
 * 顶部状态横幅：
 *  - 本地数据加载失败 → 提示错误信息
 *  - 行情数据源降级 → 展示 warnings（用了缓存旧值等）
 */
export function ErrorBanner() {
  const { meta, error, status, refresh } = useStore()

  if (status === 'loading') return null
  if (!error && (!meta || meta.source === 'live')) return null

  const warnings = meta?.warnings ?? []

  return (
    <div
      className={`mb-4 flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 text-xs ${
        error ? 'border-warn/30 bg-warn-soft/40' : 'border-info/30 bg-info-soft/40'
      }`}
    >
      <span
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
          error ? 'bg-warn-soft text-warn' : 'bg-info-soft text-info'
        }`}
      >
        <IconAlert width={14} height={14} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="font-semibold text-text">
          {error ? '本地数据加载失败' : '部分数据源降级'}
        </div>
        <div className="mt-0.5 leading-relaxed text-text-secondary">
          {error ? (
            <>
              无法读取本地账本或计算持仓，请重试。
              <span className="ml-1 text-text-muted">（{error}）</span>
            </>
          ) : (
            <>
              净值/费率来自本地缓存，可能不是最新值。
              {warnings.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-text-muted">
                  {warnings.slice(0, 4).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>

      <button
        onClick={() => void refresh({ force: true })}
        className="shrink-0 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text"
      >
        重试
      </button>
    </div>
  )
}
