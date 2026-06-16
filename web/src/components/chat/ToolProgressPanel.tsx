import React from 'react'

export interface ToolCallInfo {
  id: string
  name: string
  status: 'running' | 'success' | 'error'
  args?: string
  result?: string
  startTime: number
  endTime?: number
}

interface ToolProgressPanelProps {
  toolCalls: ToolCallInfo[]
}

const STATUS_ICON: Record<string, string> = {
  running: '⏳',
  success: '✅',
  error: '❌',
}

export default function ToolProgressPanel({ toolCalls }: ToolProgressPanelProps) {
  if (toolCalls.length === 0) return null

  return (
    <div className="mx-2 mb-1.5 border border-gray-100 rounded-lg overflow-hidden bg-gray-50/80">
      <div className="px-2.5 py-1 text-[10px] text-gray-400 font-medium border-b border-gray-100 flex items-center gap-1">
        <span>🔧</span> 工具调用 ({toolCalls.length})
      </div>
      <div className="max-h-36 overflow-auto">
        {toolCalls.map(tc => {
          const elapsed = tc.endTime ? tc.endTime - tc.startTime : Date.now() - tc.startTime
          return (
            <div key={tc.id} className="px-2.5 py-1.5 border-b border-gray-50 last:border-0 flex items-start gap-1.5">
              <span className="text-[11px] shrink-0">{STATUS_ICON[tc.status] || '•'}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono font-medium text-gray-700">{tc.name}</span>
                  <span className="text-[9px] text-gray-400">{Math.round(elapsed)}ms</span>
                </div>
                {tc.status === 'running' && (
                  <div className="mt-0.5 h-1 bg-gray-200 rounded-full overflow-hidden">
                    <div className="h-full bg-blue-400 rounded-full animate-pulse" style={{ width: '60%' }} />
                  </div>
                )}
                {tc.result && (
                  <div className="mt-0.5 text-[10px] text-gray-500 truncate" title={tc.result}>
                    {tc.result.slice(0, 120)}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
