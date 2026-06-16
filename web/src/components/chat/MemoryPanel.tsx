import React, { useState, useEffect, useCallback } from 'react'
import { fetchMemoryStats, searchMemories, type MemoryEntry } from '../../lib/agentEnhancedApi'

interface MemoryPanelProps {
  agentId?: number | null
  visible: boolean
  onClose: () => void
}

export default function MemoryPanel({ agentId, visible, onClose }: MemoryPanelProps) {
  const [stats, setStats] = useState<{ total: number; byCategory: any[] }>({ total: 0, byCategory: [] })
  const [searchResults, setSearchResults] = useState<MemoryEntry[]>([])
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'stats' | 'search'>('stats')

  const loadStats = useCallback(async () => {
    try {
      const data = await fetchMemoryStats(agentId || undefined)
      setStats(data)
    } catch { /* ignore */ }
  }, [agentId])

  useEffect(() => {
    if (visible) loadStats()
  }, [visible, loadStats])

  const handleSearch = async () => {
    if (!keyword.trim()) return
    setLoading(true)
    try {
      const results = await searchMemories(keyword, agentId || undefined)
      setSearchResults(results)
      setTab('search')
    } catch { setSearchResults([]) }
    finally { setLoading(false) }
  }

  if (!visible) return null

  return (
    <>
      <div className="fixed inset-0 bg-black/20 z-40" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 w-80 bg-white shadow-xl z-50 flex flex-col">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between shrink-0">
          <span className="font-medium text-sm">📝 记忆管理</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-lg">×</button>
        </div>

        <div className="px-3 py-2 border-b border-gray-100 shrink-0">
          <div className="flex gap-1">
            <input
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
              placeholder="搜索记忆..."
              className="flex-1 px-2.5 py-1.5 text-xs border border-gray-200 rounded-md focus:outline-none focus:border-blue-400"
            />
            <button
              onClick={handleSearch}
              disabled={loading || !keyword.trim()}
              className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 transition shrink-0"
            >
              {loading ? '...' : '搜索'}
            </button>
          </div>
          <div className="flex gap-2 mt-2">
            <button
              onClick={() => setTab('stats')}
              className={`text-[11px] px-2 py-0.5 rounded ${tab === 'stats' ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              统计
            </button>
            <button
              onClick={() => setTab('search')}
              className={`text-[11px] px-2 py-0.5 rounded ${tab === 'search' ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              搜索结果 ({searchResults.length})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-3">
          {tab === 'stats' ? (
            <div>
              <div className="text-center py-4">
                <div className="text-3xl font-bold text-blue-600">{stats.total}</div>
                <div className="text-xs text-gray-400 mt-1">总记忆条数</div>
              </div>
              {stats.byCategory.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {stats.byCategory.map((cat: any, i: number) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2 bg-gray-50 rounded-md">
                      <span className="text-xs text-gray-600">{cat.category || '未分类'}</span>
                      <span className="text-xs font-medium text-gray-800">{cat._count} 条</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {searchResults.length === 0 ? (
                <div className="text-center py-8 text-gray-400 text-xs">
                  {keyword ? '未找到匹配记忆' : '输入关键词搜索'}
                </div>
              ) : searchResults.map((mem) => (
                <div key={mem.id} className="p-2.5 bg-gray-50 rounded-md border border-gray-100">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded">{mem.category}</span>
                    <span className="text-[10px] text-gray-400">重要度: {mem.importance}</span>
                  </div>
                  <div className="text-xs font-medium text-gray-700">{mem.title}</div>
                  {mem.content && (
                    <div className="text-[11px] text-gray-500 mt-1 line-clamp-2">{mem.content}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
