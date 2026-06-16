import React, { useState, useEffect } from 'react'

export interface CompactEvent {
  id: string
  summarizedMessageCount: number
  keptMessageCount: number
  preCompactTokens: number
  postCompactTokens: number
  summary?: string
  timestamp: number
}

interface CompactNotificationProps {
  event: CompactEvent | null
  onDismiss: () => void
}

export default function CompactNotification({ event, onDismiss }: CompactNotificationProps) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (event) {
      setVisible(true)
      const timer = setTimeout(() => { setVisible(false); onDismiss() }, 8000)
      return () => clearTimeout(timer)
    }
  }, [event, onDismiss])

  if (!event || !visible) return null

  const saved = event.preCompactTokens - event.postCompactTokens
  const pct = event.preCompactTokens > 0 ? Math.round((saved / event.preCompactTokens) * 100) : 0

  return (
    <div className="mx-2 mb-2 px-3 py-2 bg-green-50 border border-green-200 rounded-lg text-xs animate-fade-in">
      <div className="flex items-center justify-between mb-1">
        <span className="text-green-700 font-medium">✅ 上下文已压缩</span>
        <button onClick={() => { setVisible(false); onDismiss() }} className="text-green-400 hover:text-green-600">×</button>
      </div>
      <div className="text-green-600 space-y-0.5">
        <div>已摘要 {event.summarizedMessageCount} 条消息，保留 {event.keptMessageCount} 条</div>
        <div>Token: {event.preCompactTokens.toLocaleString()} → {event.postCompactTokens.toLocaleString()} (节省 {pct}%)</div>
        {event.summary && (
          <div className="mt-1 text-[10px] text-green-500 line-clamp-2" title={event.summary}>
            摘要: {event.summary.slice(0, 150)}...
          </div>
        )}
      </div>
    </div>
  )
}
