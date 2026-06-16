import React, { useState } from 'react'
import { Tooltip } from '@arco-design/web-react'

/* ─── Types ─── */
export interface Conversation {
  id: string
  title: string
  agentId: number | null
  agentName?: string
  messages: any[]
  createdAt: number
  updatedAt: number
}

/* ─── Generate unique ID ─── */
function genId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

/* ─── Create new conversation ─── */
export function createConversation(agentId: number | null, agentName?: string): Conversation {
  return {
    id: genId(),
    title: '新对话',
    agentId,
    agentName,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
}

/* ─── Conversation Tabs Bar ─── */
export default function ConversationTabs({
  conversations,
  activeId,
  onSelect,
  onNew,
  onClose,
  onShowHistory,
}: {
  conversations: Conversation[]
  activeId: string
  onSelect: (id: string) => void
  onNew: () => void
  onClose: (id: string) => void
  onShowHistory: () => void
}) {
  return (
    <div className="conv-tabs-bar">
      <div className="conv-tabs-scroll">
        {conversations.map(conv => (
          <div
            key={conv.id}
            className={`conv-tab ${conv.id === activeId ? 'active' : ''}`}
            onClick={() => onSelect(conv.id)}
          >
            <span className="conv-tab-title">{conv.title || '新对话'}</span>
            {conversations.length > 1 && (
              <button
                className="conv-tab-close"
                onClick={e => { e.stopPropagation(); onClose(conv.id) }}
                title="关闭对话"
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="conv-tabs-actions">
        <Tooltip content="新建对话" mini position="bottom">
          <button className="conv-action-btn" onClick={onNew} title="新建对话">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </Tooltip>
        <Tooltip content="历史记录" mini position="bottom">
          <button className="conv-action-btn" onClick={onShowHistory} title="历史记录">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M7 1.5A5.5 5.5 0 1 1 1.5 7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              <path d="M7 4v3.5l2.5 1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M1.5 4.5V7H4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </Tooltip>
      </div>
    </div>
  )
}

/* ─── History Drawer ─── */
export function HistoryDrawer({
  visible,
  conversations,
  onSelect,
  onClose,
  onDelete,
}: {
  visible: boolean
  conversations: Conversation[]
  onSelect: (id: string) => void
  onClose: () => void
  onDelete: (id: string) => void
}) {
  if (!visible) return null

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  const formatTime = (ts: number) => {
    const d = new Date(ts)
    const now = new Date()
    const isToday = d.toDateString() === now.toDateString()
    if (isToday) return `今天 ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    if (d.toDateString() === yesterday.toDateString()) return `昨天 ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
    return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  }

  return (
    <>
      <div className="history-overlay" onClick={onClose} />
      <div className="history-drawer">
        <div className="history-drawer-header">
          <span className="history-drawer-title">对话历史</span>
          <button className="history-drawer-close" onClick={onClose}>×</button>
        </div>
        <div className="history-drawer-list">
          {sorted.length === 0 ? (
            <div className="history-empty">暂无历史对话</div>
          ) : (
            sorted.map(conv => (
              <div
                key={conv.id}
                className="history-item"
                onClick={() => { onSelect(conv.id); onClose() }}
              >
                <div className="history-item-top">
                  <span className="history-item-title">{conv.title || '新对话'}</span>
                  <span className="history-item-time">{formatTime(conv.updatedAt)}</span>
                </div>
                <div className="history-item-bottom">
                  <span className="history-item-agent">
                    {conv.agentName ? `🤖 ${conv.agentName}` : '无智能体'}
                  </span>
                  <span className="history-item-count">{conv.messages.length} 条消息</span>
                  <button
                    className="history-item-delete"
                    onClick={e => { e.stopPropagation(); onDelete(conv.id) }}
                    title="删除"
                  >
                    🗑
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  )
}
