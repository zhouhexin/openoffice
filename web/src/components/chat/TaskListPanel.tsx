/**
 * TaskListPanel — Background Task Management Panel
 *
 * Displays tasks created via the /tasks command or Task tools.
 * Fetches from AI Agent backend API.
 */
import React, { useState, useEffect, useCallback } from 'react'

const API_BASE = '/api/agent-proxy'

interface Task {
  id: number
  task_key: string
  agent_id: number
  type: string
  subject: string
  description?: string
  status: string
  progress?: number
  created_at: string
  updated_at: string
}

interface TaskListPanelProps {
  agentId: number | null
  visible: boolean
  onClose: () => void
}

const STATUS_MAP: Record<string, { label: string; color: string; bg: string }> = {
  pending: { label: '待处理', color: '#86909c', bg: '#f2f3f5' },
  in_progress: { label: '进行中', color: '#165dff', bg: '#e8f3ff' },
  completed: { label: '已完成', color: '#00b42a', bg: '#e8ffea' },
  failed: { label: '失败', color: '#f53f3f', bg: '#ffece8' },
  cancelled: { label: '已取消', color: '#c9cdd4', bg: '#f7f8fa' },
}

export default function TaskListPanel({ agentId, visible, onClose }: TaskListPanelProps) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(false)

  const fetchTasks = useCallback(async () => {
    if (!agentId) return
    setLoading(true)
    try {
      const token = localStorage.getItem('agent_jwt') || ''
      const res = await fetch(`${API_BASE}/tasks?agent_id=${agentId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) {
        const json = await res.json()
        const list = json.data?.list || json.data || json || []
        setTasks(Array.isArray(list) ? list : [])
      }
    } catch (err) {
      console.error('[TaskListPanel] fetch error:', err)
    } finally {
      setLoading(false)
    }
  }, [agentId])

  useEffect(() => {
    if (visible && agentId) fetchTasks()
  }, [visible, agentId, fetchTasks])

  if (!visible) return null

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: 380,
        zIndex: 1001,
        background: '#fff',
        boxShadow: '-4px 0 16px rgba(0,0,0,0.08)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Header */}
      <div style={{
        padding: '12px 16px',
        borderBottom: '1px solid #e5e6eb',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>📋 后台任务</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            onClick={fetchTasks}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#86909c', fontSize: 14 }}
            title="刷新"
          >🔄</button>
          <button
            onClick={onClose}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#86909c', fontSize: 16 }}
          >×</button>
        </div>
      </div>

      {/* Task List */}
      <div style={{ flex: 1, overflow: 'auto', padding: '8px 12px' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: 32, color: '#86909c', fontSize: 13 }}>加载中...</div>
        ) : tasks.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 32, color: '#c9cdd4', fontSize: 13 }}>
            <div style={{ fontSize: 32, marginBottom: 8 }}>📭</div>
            暂无任务
          </div>
        ) : (
          tasks.map(task => {
            const statusInfo = STATUS_MAP[task.status] || STATUS_MAP.pending
            return (
              <div
                key={task.id}
                style={{
                  padding: '10px 12px',
                  marginBottom: 6,
                  borderRadius: 8,
                  border: '1px solid #e5e6eb',
                  background: '#fff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                  <div style={{ fontWeight: 500, fontSize: 13, color: '#1d2129', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {task.subject}
                  </div>
                  <span style={{
                    fontSize: 11,
                    padding: '1px 6px',
                    borderRadius: 4,
                    background: statusInfo.bg,
                    color: statusInfo.color,
                    fontWeight: 500,
                    flexShrink: 0,
                    marginLeft: 8,
                  }}>
                    {statusInfo.label}
                  </span>
                </div>
                {task.description && (
                  <div style={{ fontSize: 12, color: '#86909c', marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {task.description}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: '#c9cdd4' }}>
                    {task.task_key} · {task.type}
                  </span>
                  <span style={{ fontSize: 11, color: '#c9cdd4' }}>
                    {new Date(task.created_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {task.progress != null && task.progress > 0 && task.status === 'in_progress' && (
                  <div style={{ marginTop: 6 }}>
                    <div style={{ height: 4, background: '#f2f3f5', borderRadius: 2, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${task.progress}%`, background: '#165dff', borderRadius: 2, transition: 'width 0.3s' }} />
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
