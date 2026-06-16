import React, { useState, useEffect, useCallback } from 'react'
import { fetchCostSummary, fetchCostToday, type CostSummary } from '../../lib/agentEnhancedApi'

interface CostTrackerProps {
  agentId?: number | null
  visible: boolean
  onClose: () => void
}

export default function CostTracker({ agentId, visible, onClose }: CostTrackerProps) {
  const [summary, setSummary] = useState<CostSummary | null>(null)
  const [today, setToday] = useState<any>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, t] = await Promise.all([
        fetchCostSummary(agentId || undefined),
        fetchCostToday(agentId || undefined),
      ])
      setSummary(s)
      setToday(t)
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }, [agentId])

  useEffect(() => {
    if (visible) load()
  }, [visible, load])

  if (!visible) return null

  const fmt = (n: number) => n >= 1000000 ? `${(n / 1000000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n)

  return (
    <>
      <div className="fixed inset-0 bg-black/20 z-40" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 w-80 bg-white shadow-xl z-50 flex flex-col">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <span className="font-medium text-sm">💰 Token 消耗</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-lg">×</button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {loading ? (
            <div className="text-center py-8 text-gray-400 text-xs">加载中...</div>
          ) : (
            <>
              {today && (
                <div className="mb-4 p-3 bg-blue-50 rounded-lg border border-blue-100">
                  <div className="text-xs text-blue-600 font-medium mb-2">📊 今日消耗</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-lg font-bold text-blue-700">{today.calls || 0}</div>
                      <div className="text-[10px] text-blue-500">调用次数</div>
                    </div>
                    <div>
                      <div className="text-lg font-bold text-blue-700">${(today.costUsd || 0).toFixed(4)}</div>
                      <div className="text-[10px] text-blue-500">费用 (USD)</div>
                    </div>
                    <div>
                      <div className="text-sm font-medium text-blue-600">{fmt(today.inputTokens || 0)}</div>
                      <div className="text-[10px] text-blue-500">输入 Token</div>
                    </div>
                    <div>
                      <div className="text-sm font-medium text-blue-600">{fmt(today.outputTokens || 0)}</div>
                      <div className="text-[10px] text-blue-500">输出 Token</div>
                    </div>
                  </div>
                </div>
              )}

              {summary && (
                <div className="p-3 bg-gray-50 rounded-lg border border-gray-100">
                  <div className="text-xs text-gray-600 font-medium mb-2">📈 总计</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-lg font-bold text-gray-800">{summary.totalCalls}</div>
                      <div className="text-[10px] text-gray-500">总调用次数</div>
                    </div>
                    <div>
                      <div className="text-lg font-bold text-gray-800">${summary.totalCostUsd.toFixed(4)}</div>
                      <div className="text-[10px] text-gray-500">总费用 (USD)</div>
                    </div>
                    <div>
                      <div className="text-sm font-medium text-gray-700">{fmt(summary.totalInputTokens)}</div>
                      <div className="text-[10px] text-gray-500">总输入 Token</div>
                    </div>
                    <div>
                      <div className="text-sm font-medium text-gray-700">{fmt(summary.totalOutputTokens)}</div>
                      <div className="text-[10px] text-gray-500">总输出 Token</div>
                    </div>
                  </div>

                  {Object.keys(summary.byModel).length > 0 && (
                    <div className="mt-3 pt-2 border-t border-gray-200">
                      <div className="text-[10px] text-gray-500 font-medium mb-1.5">按模型分布</div>
                      {Object.entries(summary.byModel).map(([model, data]) => (
                        <div key={model} className="flex items-center justify-between py-1">
                          <span className="text-[11px] text-gray-600 truncate flex-1" title={model}>{model}</span>
                          <span className="text-[10px] text-gray-500 shrink-0 ml-2">
                            {data.calls}次 / ${data.costUsd.toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!summary && !today && (
                <div className="text-center py-8 text-gray-400 text-xs">暂无费用数据</div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}
