import { useState, useEffect, useCallback } from 'react'
import { getWikiTeams, getWikiNodes, getWikiNodeContent, type WikiNode } from '../lib/dingtalkApi'
import { getDingTalkStatus } from '../lib/dingtalkApi'
import DingTalkBind from '../components/DingTalkBind'
import { useNavigate } from 'react-router-dom'

type BreadcrumbItem = { parentNodeId: string; name: string }
type SelectedNode = { nodeId: string; name: string; url: string; type: string; docKey?: string }

export default function DingTalkWiki() {
  const navigate = useNavigate()
  const [bound, setBound] = useState<boolean | null>(null)
  const [teams, setTeams] = useState<any[]>([])
  const [selectedTeam, setSelectedTeam] = useState<string>('')
  const [selectedTeamName, setSelectedTeamName] = useState('')
  const [nodes, setNodes] = useState<WikiNode[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([])

  // Preview state
  const [selectedNode, setSelectedNode] = useState<SelectedNode | null>(null)
  const [docContent, setDocContent] = useState<any>(null)
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState('')

  useEffect(() => {
    checkStatus()
  }, [])

  const checkStatus = async () => {
    try {
      const s = await getDingTalkStatus()
      setBound(s.bound)
      if (s.bound) loadTeams()
    } catch { setBound(false) }
  }

  const loadTeams = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await getWikiTeams()
      const list = data.workspaces || data.workspace || data.items || data.teams || data.result || []
      setTeams(Array.isArray(list) ? list : [])
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const loadNodes = useCallback(async (parentNodeId: string) => {
    setLoading(true)
    setError('')
    try {
      const data: any = await getWikiNodes(parentNodeId)
      const list = data.nodes || data.items || data.result || []
      setNodes(Array.isArray(list) ? list : [])
    } catch (err: any) {
      setError(err.message)
      setNodes([])
    } finally {
      setLoading(false)
    }
  }, [])

  const handleSelectTeam = (team: any) => {
    const id = team.workspaceId || team.id || team.teamId
    const rootNodeId = team.rootNodeId
    const name = team.name || team.teamName || '知识库'
    setSelectedTeam(id)
    setSelectedTeamName(name)
    setBreadcrumbs([{ parentNodeId: rootNodeId, name }])
    loadNodes(rootNodeId)
  }

  const handleNodeClick = (node: WikiNode) => {
    if (node.hasChildren || node.type === 'folder' || node.type === 'FOLDER') {
      setBreadcrumbs(prev => [...prev, { parentNodeId: node.nodeId, name: node.name }])
      loadNodes(node.nodeId)
    } else {
      const url = node.url || `https://alidocs.dingtalk.com/i/nodes/${node.nodeId}`
      setSelectedNode({ nodeId: node.nodeId, name: node.name, url, type: node.type || '', docKey: (node as any).docKey })
      loadDocContent(node.nodeId, url, (node as any).docKey)
    }
  }

  // Convert DingTalk doc blocks to HTML
  const blocksToHtml = (blocks: any): string => {
    if (!blocks) return ''
    const blockList = Array.isArray(blocks) ? blocks : blocks.blocks || blocks.children || []
    if (!blockList.length) return typeof blocks === 'string' ? blocks : JSON.stringify(blocks, null, 2)

    return blockList.map((block: any) => {
      const type = block.type || block.blockType || ''
      const data = block[type] || block.paragraph || block.heading1 || block.heading2 || block.heading3 || block
      const elements = data?.elements || data?.children || []
      const text = elements.map((el: any) => {
        const run = el.textRun || el.text_run || el
        return run?.text || run?.content || ''
      }).join('')

      if (type.startsWith('heading') || type === 'HEADING') {
        const level = type.replace(/\D/g, '') || '2'
        return `<h${level}>${text}</h${level}>`
      }
      if (type === 'bulletList' || type === 'BULLET_LIST') return `<li>${text}</li>`
      if (type === 'orderedList' || type === 'ORDERED_LIST') return `<li>${text}</li>`
      if (type === 'codeBlock' || type === 'CODE_BLOCK') return `<pre><code>${text}</code></pre>`
      if (type === 'blockquote' || type === 'QUOTE') return `<blockquote>${text}</blockquote>`
      return `<p>${text || '&nbsp;'}</p>`
    }).join('\n')
  }

  const loadDocContent = async (nodeId: string, url: string, _docKey?: string) => {
    setContentLoading(true)
    setContentError('')
    setDocContent(null)

    try {
      const data = await getWikiNodeContent(nodeId)

      // Handle token expiry
      if (data?.tokenExpired) {
        setContentError('钉钉授权已过期，请重新扫码授权')
        setDocContent({ tokenExpired: true, noContent: true })
        setContentLoading(false)
        return
      }

      // Handle error
      if (data?.error && !data?.content) {
        setContentError(data.error)
        setDocContent({
          noContent: true,
          steps: data.steps || [],
          canEmbed: data.canEmbed,
          embedUrl: data.embedUrl || url,
        })
        setContentLoading(false)
        return
      }

      // Extract content
      if (data?.content) {
        const c = data.content
        const isMarkdown = c.contentType?.includes('markdown')
        const isHtml = c.contentType?.includes('html')
        setDocContent({
          text: c.text,
          html: isHtml ? c.text : null,
          isMarkdown,
          source: c.source || 'wiki-api',
          steps: data.steps || [],
          dentryUuid: data.dentryUuid,
        })
      } else {
        setDocContent({
          noContent: true,
          steps: data?.steps || [],
          canEmbed: data?.canEmbed,
          embedUrl: data?.embedUrl || url,
        })
      }
    } catch (e: any) {
      setContentError(e.message || '加载失败')
      setDocContent({ noContent: true })
    }
    setContentLoading(false)
  }

  const handleSendToAI = () => {
    if (!selectedNode) return
    let ctx = `[钉钉知识库文档] ${selectedNode.name}\n链接: ${selectedNode.url}\n类型: ${selectedNode.type}`
    if (docContent?.text) {
      const truncated = docContent.text.length > 5000 ? docContent.text.slice(0, 5000) + '\n...(截断)' : docContent.text
      ctx += `\n\n--- 文档内容 ---\n${truncated}`
    }
    // Navigate to AI chat with the content as initial message
    navigate('/chat', { state: { initialMessage: `请分析文件「${selectedNode.name}」的内容:\n\n${ctx}` } })
  }

  const handleBreadcrumbClick = (index: number) => {
    const crumb = breadcrumbs[index]
    setBreadcrumbs(breadcrumbs.slice(0, index + 1))
    loadNodes(crumb.parentNodeId)
  }

  const handleBackToTeams = () => {
    setSelectedTeam('')
    setSelectedTeamName('')
    setNodes([])
    setBreadcrumbs([])
    setSelectedNode(null)
    setDocContent(null)
  }

  // ─── 未绑定状态 ───
  if (bound === null) {
    return <div className="flex items-center justify-center h-64 text-gray-400">检查钉钉绑定状态...</div>
  }

  if (!bound) {
    return (
      <div className="max-w-md mx-auto mt-12">
        <DingTalkBind onStatusChange={(b) => { if (b) { setBound(true); loadTeams() } }} />
      </div>
    )
  }

  // ─── 知识库列表（未选择知识库） ───
  if (!selectedTeam) {
    return (
      <div className="-m-6 h-[calc(100%+48px)] p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-gray-900">📚 公共资料（钉钉知识库）</h2>
          <button onClick={loadTeams} className="text-sm text-blue-600 hover:underline" disabled={loading}>
            {loading ? '加载中...' : '刷新'}
          </button>
        </div>
        {error && <div className="mb-3 p-3 bg-red-50 text-red-600 text-sm rounded-lg">{error}</div>}
        {loading && teams.length === 0 ? (
          <div className="text-center text-gray-400 py-12">加载知识库列表...</div>
        ) : teams.length === 0 ? (
          <div className="text-center text-gray-400 py-12">暂无知识库</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {teams.map((team, i) => (
              <button
                key={team.workspaceId || team.id || team.teamId || i}
                onClick={() => handleSelectTeam(team)}
                className="text-left p-4 bg-white border border-gray-200 rounded-xl hover:border-blue-300 hover:shadow-sm transition group"
              >
                <div className="flex items-center gap-3 mb-2">
                  {(() => {
                    const iconVal = typeof team.icon === 'object' ? team.icon?.value : team.icon
                    const isUrl = typeof iconVal === 'string' && (iconVal.startsWith('http://') || iconVal.startsWith('https://'))
                    if (team.icon?.type === 'IMAGE' || isUrl) {
                      return <img src={isUrl ? iconVal : team.icon?.value} className="w-7 h-7 rounded object-cover" alt="" />
                    }
                    return <span className="text-2xl">{iconVal || '📖'}</span>
                  })()}
                  <span className="font-medium text-gray-900 group-hover:text-blue-600 truncate">
                    {team.name || team.teamName || '未命名知识库'}
                  </span>
                </div>
                {team.description && (
                  <p className="text-xs text-gray-500 line-clamp-2">{team.description}</p>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  // ─── 知识库节点列表 + 预览面板（双栏布局） ───
  const nodeIcon = (node: WikiNode) => {
    const isFolder = node.hasChildren || node.type === 'folder' || node.type === 'FOLDER'
    if (isFolder) return '📁'
    if (node.type === 'alidoc' || node.type === 'DOC') return '📝'
    if (node.type === 'sheet' || node.type === 'SHEET') return '📊'
    if (node.type === 'ppt' || node.type === 'PPT') return '📑'
    return '📄'
  }

  return (
    <div className="-m-6 flex h-[calc(100%+48px)]">
      {/* Left: File list */}
      <div className="w-80 shrink-0 border-r border-gray-200 flex flex-col bg-white overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-1 text-xs text-gray-500 flex-wrap">
            <button onClick={handleBackToTeams} className="text-blue-600 hover:underline shrink-0">全部知识库</button>
            {breadcrumbs.map((crumb, i) => (
              <span key={i} className="flex items-center gap-0.5">
                <span className="text-gray-300">/</span>
                {i < breadcrumbs.length - 1 ? (
                  <button onClick={() => handleBreadcrumbClick(i)} className="text-blue-600 hover:underline truncate max-w-[100px]">{crumb.name}</button>
                ) : (
                  <span className="text-gray-700 font-medium truncate max-w-[100px]">{crumb.name}</span>
                )}
              </span>
            ))}
          </div>
        </div>

        {error && <div className="mx-2 mt-2 p-2 bg-red-50 text-red-600 text-xs rounded">{error}</div>}

        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="text-center text-gray-400 py-8 text-sm">加载中...</div>
          ) : nodes.length === 0 ? (
            <div className="text-center text-gray-400 py-8 text-sm">暂无内容</div>
          ) : (
            <div className="py-1">
              {nodes.map((node, i) => {
                const isFolder = node.hasChildren || node.type === 'folder' || node.type === 'FOLDER'
                const isSelected = selectedNode?.nodeId === node.nodeId
                return (
                  <button
                    key={node.nodeId || i}
                    onClick={() => handleNodeClick(node)}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-sm transition
                      ${isSelected ? 'bg-blue-50 text-blue-700' : 'hover:bg-gray-50 text-gray-700'}`}
                  >
                    <span className="shrink-0">{nodeIcon(node)}</span>
                    <div className="flex-1 min-w-0">
                      <div className={`truncate ${isSelected ? 'font-medium' : ''}`}>{node.name}</div>
                      <div className="flex items-center gap-2 mt-0.5">
                        {node.creator?.name && <span className="text-[10px] text-gray-400">{node.creator.name}</span>}
                        {node.modifiedTime && <span className="text-[10px] text-gray-400">{new Date(node.modifiedTime).toLocaleDateString('zh-CN')}</span>}
                      </div>
                    </div>
                    {isFolder && <span className="text-gray-300 shrink-0 text-xs">›</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Preview panel */}
      <div className="flex-1 flex flex-col overflow-hidden bg-gray-50">
        {!selectedNode ? (
          <div className="flex items-center justify-center h-full text-gray-400">
            <div className="text-center">
              <div className="text-4xl mb-3">📖</div>
              <p className="text-sm">选择左侧文件查看内容</p>
              <p className="text-xs mt-1 text-gray-300">文档将在此处预览，支持发送到AI处理</p>
            </div>
          </div>
        ) : (
          <>
            {/* Header toolbar */}
            <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-lg">{nodeIcon({ ...selectedNode, hasChildren: false } as any)}</span>
                <span className="text-sm font-medium text-gray-800 truncate">{selectedNode.name}</span>
                <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded-full shrink-0">钉钉知识库</span>
                {docContent?.text && <span className="text-[10px] px-1.5 py-0.5 bg-green-100 text-green-700 rounded-full shrink-0">已提取内容</span>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleSendToAI}
                  className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
                >发送到AI</button>
                <a href={selectedNode.url} target="_blank" rel="noopener noreferrer"
                  className="px-2.5 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
                >在钉钉中打开</a>
              </div>
            </div>

            {/* Content status bar */}
            {contentLoading && (
              <div className="px-4 py-2 bg-blue-50 border-b border-blue-100 text-xs text-blue-600 flex items-center gap-2">
                <span className="inline-block w-3 h-3 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                正在通过API提取文档内容...
              </div>
            )}
            {docContent?.text && !contentLoading && (
              <div className="px-4 py-2 bg-green-50 border-b border-green-100 text-xs text-green-700 flex items-center justify-between">
                <span>✅ 已提取文档内容（来源: {docContent.source}）{docContent.isMarkdown ? ' · Markdown' : ''}，可点击"发送到AI"进行分析</span>
                {docContent.steps?.length > 0 && (
                  <details className="ml-2"><summary className="cursor-pointer text-green-600">步骤详情</summary>
                    <div className="mt-1 font-mono text-[10px]">{docContent.steps.map((s: string, i: number) => <div key={i}>{s}</div>)}</div>
                  </details>
                )}
              </div>
            )}
            {docContent?.tokenExpired && !contentLoading && (
              <div className="px-4 py-3 bg-red-50 border-b border-red-100 text-sm text-red-700 flex items-center gap-3">
                <span>🔑 钉钉授权已过期</span>
                <a href="/settings" className="px-3 py-1 bg-red-600 text-white text-xs rounded-lg hover:bg-red-700 transition">重新扫码授权</a>
              </div>
            )}
            {docContent?.noContent && !docContent?.tokenExpired && !contentLoading && (
              <div className="px-4 py-2 bg-amber-50 border-b border-amber-100 text-xs text-amber-700">
                ⚠️ 无法通过API直接提取文档内容。
                <a href={selectedNode.url} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline ml-1">在新窗口打开查看</a>
                {docContent.steps?.length > 0 && (
                  <details className="mt-1"><summary className="cursor-pointer text-amber-600">步骤详情</summary>
                    <div className="mt-1 font-mono text-[10px]">{docContent.steps.map((s: string, i: number) => <div key={i}>{s}</div>)}</div>
                  </details>
                )}
              </div>
            )}
            {contentError && !docContent?.tokenExpired && (
              <div className="px-4 py-2 bg-red-50 border-b border-red-100 text-xs text-red-600">{contentError}</div>
            )}

            {/* Rendered content */}
            <div className="flex-1 overflow-auto bg-white">
              {contentLoading ? (
                <div className="flex items-center justify-center h-full text-gray-400">
                  <div className="text-center">
                    <div className="text-3xl mb-2">📄</div>
                    <p className="text-sm">正在加载文档内容...</p>
                  </div>
                </div>
              ) : docContent?.html ? (
                <div className="max-w-4xl mx-auto px-8 py-6 prose prose-sm" dangerouslySetInnerHTML={{ __html: docContent.html }} />
              ) : docContent?.text ? (
                <div className="max-w-4xl mx-auto px-8 py-6">
                  <div className="prose prose-sm whitespace-pre-wrap text-gray-800 leading-relaxed" style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
                    {docContent.text}
                  </div>
                </div>
              ) : docContent?.tokenExpired ? (
                <div className="flex items-center justify-center h-full">
                  <div className="text-center max-w-sm px-6">
                    <div className="w-16 h-16 mx-auto mb-4 bg-red-50 rounded-2xl flex items-center justify-center text-3xl">🔑</div>
                    <p className="text-base font-semibold text-gray-800 mb-1">钉钉授权已过期</p>
                    <p className="text-xs text-gray-400 mb-4">请重新扫码授权后即可查看文档内容</p>
                    <a href="/settings" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition shadow-sm">前往设置页重新授权</a>
                  </div>
                </div>
              ) : docContent?.noContent ? (
                <div className="max-w-2xl mx-auto px-8 py-12 text-center">
                  <div className="text-5xl mb-4">📋</div>
                  <h2 className="text-lg font-bold text-gray-800 mb-2">{selectedNode.name}</h2>
                  <p className="text-sm text-gray-500 mb-6">该文档暂无法通过API提取内容，请直接打开查看</p>
                  <a href={selectedNode.url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition text-sm">
                    在钉钉中打开
                  </a>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
