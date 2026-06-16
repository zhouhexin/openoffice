import React from 'react'
import { Tooltip } from '@arco-design/web-react'

export type ChatWindowState = 'sidebar' | 'fullscreen' | 'floating'

interface ChatToolbarProps {
  onCompact: () => void
  windowState?: ChatWindowState
  onWindowStateChange?: (state: ChatWindowState) => void
  streaming: boolean
}

export default function ChatToolbar({ onCompact, windowState, onWindowStateChange, streaming }: ChatToolbarProps) {
  return (
    <div className="flex items-center gap-0.5 px-1">
      <Tooltip content="压缩上下文（对话过长时自动触发）" mini position="top">
        <button
          onClick={onCompact}
          disabled={streaming}
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 transition text-gray-400 hover:text-gray-600 disabled:opacity-40"
          title="压缩上下文"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="4 14 10 14 10 20" />
            <polyline points="20 10 14 10 14 4" />
            <line x1="14" y1="10" x2="21" y2="3" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </button>
      </Tooltip>

      {/* Window State Toggle */}
      {onWindowStateChange && (
        <>
          <span className="mx-0.5 w-px h-4 bg-gray-200" />
          <Tooltip content={windowState === 'sidebar' ? '全屏对话' : '侧边栏模式'} mini position="top">
            <button
              onClick={() => onWindowStateChange(windowState === 'sidebar' ? 'fullscreen' : 'sidebar')}
              className={`w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 transition ${windowState === 'fullscreen' ? 'text-blue-500' : 'text-gray-400 hover:text-gray-600'}`}
            >
              {windowState === 'fullscreen' ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="4 14 10 14 10 20" />
                  <polyline points="20 10 14 10 14 4" />
                  <line x1="14" y1="10" x2="21" y2="3" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 3 21 3 21 9" />
                  <polyline points="9 21 3 21 3 15" />
                  <line x1="21" y1="3" x2="14" y2="10" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
              )}
            </button>
          </Tooltip>
          <Tooltip content={windowState === 'floating' ? '固定窗口' : '浮窗模式'} mini position="top">
            <button
              onClick={() => onWindowStateChange(windowState === 'floating' ? 'sidebar' : 'floating')}
              className={`w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 transition ${windowState === 'floating' ? 'text-blue-500' : 'text-gray-400 hover:text-gray-600'}`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <line x1="8" y1="21" x2="16" y2="21" />
                <line x1="12" y1="17" x2="12" y2="21" />
              </svg>
            </button>
          </Tooltip>
        </>
      )}
    </div>
  )
}
