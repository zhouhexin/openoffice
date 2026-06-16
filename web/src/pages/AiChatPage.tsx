import React, { useState, useEffect, useRef, useCallback, Component } from 'react'
import { Button, Input, Tag, Spin, Empty, Modal, Message as ArcoMessage, Typography, Space, Tooltip, ResizeBox } from '@arco-design/web-react'
import { IconUpload, IconFilter, IconSort, IconFolderAdd, IconClose, IconDownload, IconSend, IconDelete, IconStop, IconEdit } from '@arco-design/web-react/icon'
import { api, apiStream, apiUpload, BASE } from '../lib/api'
import OfficeFilePreview from '../components/OfficeFilePreview'
import { cosUpload, type CosUploadResult } from '../lib/cosUpload'
import { fetchAgents, fetchAgentDetail, chatWithAgentStream, abortAgentChat, fetchAgentConversations, fetchConversationDetail, type AgentInfo } from '../lib/agentApi'
import { getWikiTeams, getWikiNodes, createWikiDoc, getWikiNodeContent, scanForToken, getQrConfig, parseDingTalkLink } from '../lib/dingtalkApi'
import { searchKnowledge } from './wiki/wikiApi'
import AgentIcon from '../components/AgentIcon'
import { FILE_GENERATION_PROMPT } from '../lib/fileGenerationPrompt'
import { renderMarkdown } from '../lib/markdown'
import MessageRenderer, { StreamingIndicator, parseMessageBlocks, detectGenerationType, getAvailableFormats, type RichMessage, type MessageBlock, type SSEEvent } from '../components/chat/MessageRenderer'
import ConversationTabs, { HistoryDrawer, createConversation, type Conversation } from '../components/chat/ConversationManager'
import SlashCommandInput from '../components/chat/SlashCommandInput'
import CompactNotification, { type CompactEvent } from '../components/chat/CompactNotification'
import ChatToolbar from '../components/chat/ChatToolbar'
import CoordinationPanel from '../components/chat/CoordinationPanel'
import '../components/chat/CoordinationPanel.css'
import { useBridgeWebSocket } from '../lib/useBridgeWebSocket'
import { executeCommand } from '../lib/agentEnhancedApi'
import '../components/chat/chat-styles.css'

/* ─── Vision Model Check ─── */
function modelSupportsVision(modelName: string | null | undefined): boolean {
  if (!modelName) return true // unknown model – allow by default
  const m = modelName.toLowerCase()
  return (
    m.includes('gpt-4o') ||
    m.includes('gpt-4-vision') ||
    m.includes('gpt-4v') ||
    m.includes('claude-3') ||
    m.includes('gemini') ||
    m.includes('qwen-vl') ||
    m.includes('llava') ||
    m.includes('minicpm-v') ||
    m.includes('-vl') ||
    m.includes('vision')
  )
}

/* ─── Error Boundary ─── */
class ErrorBoundary extends Component<
  { children: React.ReactNode; fallbackLabel?: string },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode; fallbackLabel?: string }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message || '未知错误' }
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center h-full" style={{ background: 'var(--color-fill-2)' }}>
          <div className="text-center p-6">
            <div className="text-3xl mb-3">⚠️</div>
            <Typography.Text style={{ display: 'block', marginBottom: 4 }}>{this.props.fallbackLabel || '组件加载出错'}</Typography.Text>
            <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>{this.state.error}</Typography.Text>
            <Button type="primary" size="small" onClick={() => this.setState({ hasError: false, error: '' })}>重试</Button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/* ─── Types ─── */
type Message = { role: string; content: string; images?: string[]; fileData?: any; truncated?: boolean; interrupted?: boolean; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } }
type FileItem = { name: string; type: 'file' | 'directory'; size?: number; mimeType?: string; modifiedAt: string; cosUrl?: string }
type FileContent = { name: string; size: number; html: string; text: string; type: string }
type PluginMeta = { id: string; name: string; description: string; commands: { name: string; description: string }[] }

/* ─── File Type Icons (Office-style SVG) ─── */
const FILE_TYPE_MAP: Record<string, [string, string]> = {
  docx: ['#185ABD', 'W'], doc: ['#185ABD', 'W'],
  xlsx: ['#107C41', 'X'], xls: ['#107C41', 'X'],
  pptx: ['#C43E1C', 'P'], ppt: ['#C43E1C', 'P'],
  pdf: ['#E5252A', 'PDF'],
  png: ['#7C3AED', 'PNG'], jpg: ['#7C3AED', 'JPG'], jpeg: ['#7C3AED', 'JPG'],
  gif: ['#7C3AED', 'GIF'], webp: ['#7C3AED', 'IMG'], svg: ['#7C3AED', 'SVG'], bmp: ['#7C3AED', 'BMP'],
  html: ['#E44D26', 'HTML'], css: ['#264DE4', 'CSS'],
  js: ['#F0DB4F', 'JS'], ts: ['#3178C6', 'TS'],
  json: ['#0E7490', 'JSON'], csv: ['#059669', 'CSV'], xml: ['#0E7490', 'XML'],
  txt: ['#6B7280', 'TXT'], md: ['#6B7280', 'MD'], log: ['#6B7280', 'LOG'],
  yml: ['#CB171E', 'YML'], yaml: ['#CB171E', 'YML'],
}

function FileTypeIcon({ name, isDir, size }: { name: string; isDir?: boolean; size?: number }) {
  const s = size || 18
  const cls = `shrink-0`
  const style = { width: s, height: s }
  if (isDir) {
    return (
      <svg className={cls} style={style} viewBox="0 0 20 18" fill="none">
        <path d="M1 4.5A2.5 2.5 0 013.5 2H7l2 2h7.5A2.5 2.5 0 0119 6.5v8a2.5 2.5 0 01-2.5 2.5h-13A2.5 2.5 0 011 14.5V4.5z" fill="#FCD34D"/>
        <path d="M1 7h18v7.5a2.5 2.5 0 01-2.5 2.5h-13A2.5 2.5 0 011 14.5V7z" fill="#F59E0B"/>
      </svg>
    )
  }
  const ext = name.split('.').pop()?.toLowerCase() || ''
  const [color, label] = FILE_TYPE_MAP[ext] || ['#9CA3AF', ext.slice(0, 4).toUpperCase() || 'FILE']
  const fs = label.length > 3 ? 4.2 : label.length > 2 ? 5 : label.length > 1 ? 5.5 : 7
  return (
    <svg className={cls} style={style} viewBox="0 0 16 20" fill="none">
      <path d="M2 .5h8.38L16 6.12V18a2 2 0 01-2 2H2a2 2 0 01-2-2V2.5A2 2 0 012 .5z" fill="#F8FAFC" stroke="#E2E8F0" strokeWidth=".6"/>
      <path d="M10.38.5L16 6.12h-3.62a2 2 0 01-2-2V.5z" fill="#E2E8F0"/>
      <path d={`M0 13h16v5a2 2 0 01-2 2H2a2 2 0 01-2-2v-5z`} fill={color}/>
      <text x="8" y="18" textAnchor="middle" fontSize={fs} fill="white" fontWeight="700" fontFamily="Arial,system-ui,sans-serif">{label}</text>
    </svg>
  )
}

const _fileNameCounters = new Map<string, number>()

function extractTitleFromContent(text: string, ext: string): string {
  let title = 'AI生成内容'
  if (ext === 'html') {
    const tm = text.match(/<title>(.*?)<\/title>/i)
    if (tm) {
      title = tm[1].trim()
    } else {
      const h1 = text.match(/<h1[^>]*>(.*?)<\/h1>/i)
      if (h1) title = h1[1].replace(/<[^>]+>/g, '').trim()
    }
  } else if (ext === 'md') {
    const h = text.match(/^#\s+(.+)$/m)
    if (h) title = h[1].trim()
  } else {
    const first = text.split('\n')[0].trim()
    if (first) title = first.substring(0, 30)
  }
  return title.replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, '_').trim().substring(0, 50) || 'AI生成内容'
}

function buildFileName(title: string, ext: string): string {
  const clean = title.replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, '_').trim().substring(0, 50) || 'AI生成内容'
  const now = new Date()
  const dateStr = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}`
  const key = `${clean}_${dateStr}`
  const seq = (_fileNameCounters.get(key) ?? 0) + 1
  _fileNameCounters.set(key, seq)
  return `${clean}_${dateStr}_${String(seq).padStart(3, '0')}.${ext}`
}

const formatSize = (bytes?: number) => {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Drag Handle for resizable panels
   Uses direct DOM manipulation during drag to avoid React re-render conflicts
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function DragHandle({ targetRef, baseRef, min, max, direction, onDragEnd }: {
  targetRef: React.RefObject<HTMLDivElement | null>
  baseRef: React.MutableRefObject<number>
  min: number
  max: number
  direction: 'left' | 'right'
  onDragEnd: (width: number) => void
}) {
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = baseRef.current
    const onMove = (ev: MouseEvent) => {
      const delta = direction === 'left' ? ev.clientX - startX : startX - ev.clientX
      const w = Math.max(min, Math.min(max, startW + delta))
      if (targetRef.current) targetRef.current.style.width = `${w}px`
    }
    const onUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.classList.remove('select-none')
      const delta = direction === 'left' ? ev.clientX - startX : startX - ev.clientX
      const w = Math.max(min, Math.min(max, startW + delta))
      baseRef.current = w
      onDragEnd(w)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.classList.add('select-none')
  }
  return (
    <div
      onMouseDown={handleMouseDown}
      className="w-1 shrink-0 bg-gray-200 hover:bg-blue-400 cursor-col-resize transition-colors relative group"
      title="拖拽调整宽度"
    >
      <div className="absolute inset-y-0 -left-1 -right-1" />
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Left Panel: File Tree (VS Code / Windsurf style)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
type FilterType = 'all' | 'word' | 'excel' | 'ppt' | 'pdf' | 'image' | 'html'
type SortType = 'name' | 'type' | 'time'
type SortDir = 'asc' | 'desc'

const FILTER_MAP: Record<FilterType, string[]> = {
  all: [],
  word: ['docx', 'doc'],
  excel: ['xlsx', 'xls', 'csv'],
  ppt: ['pptx', 'ppt'],
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'],
  html: ['html', 'htm'],
}
const FILTER_LABELS: { key: FilterType; label: string; color: string }[] = [
  { key: 'all', label: '全部', color: 'bg-gray-100 text-gray-600' },
  { key: 'word', label: 'Word', color: 'bg-blue-50 text-blue-700' },
  { key: 'excel', label: 'Excel', color: 'bg-green-50 text-green-700' },
  { key: 'ppt', label: 'PPT', color: 'bg-orange-50 text-orange-700' },
  { key: 'pdf', label: 'PDF', color: 'bg-red-50 text-red-700' },
  { key: 'image', label: '图片', color: 'bg-purple-50 text-purple-700' },
  { key: 'html', label: 'HTML', color: 'bg-amber-50 text-amber-700' },
]

function sortItems(items: FileItem[], sortBy: SortType, sortDir: SortDir): FileItem[] {
  return [...items].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
    let cmp = 0
    if (sortBy === 'name') cmp = a.name.localeCompare(b.name)
    else if (sortBy === 'type') {
      const ea = a.name.split('.').pop()?.toLowerCase() || ''
      const eb = b.name.split('.').pop()?.toLowerCase() || ''
      cmp = ea.localeCompare(eb) || a.name.localeCompare(b.name)
    } else if (sortBy === 'time') cmp = (a.modifiedAt || '').localeCompare(b.modifiedAt || '')
    return sortDir === 'asc' ? cmp : -cmp
  })
}

function filterItems(items: FileItem[], filter: FilterType): FileItem[] {
  if (filter === 'all') return items
  const exts = FILTER_MAP[filter]
  return items.filter(item => item.type === 'directory' || exts.includes(item.name.split('.').pop()?.toLowerCase() || ''))
}

function TreeNode({ item, dirPath, depth, space, selectedPath, selectedCosUrl, filter, sortBy, sortDir, onSelect, onSendToChat, dragOverPath, onDragOverDir, onDragLeaveDir, onDropOnDir, onDragStart, onDragEnd, onDelete, onRename, expandedDirs, onToggleExpand, refreshKey, onUploadToDir, onCreateSubDir, checkedPaths, onToggleCheck }: {
  item: FileItem
  dirPath: string
  depth: number
  space: string
  selectedPath: string
  selectedCosUrl?: string
  filter: FilterType
  sortBy: SortType
  sortDir: SortDir
  onSelect: (path: string, space: string, cosUrl?: string) => void
  onSendToChat: (path: string, space: string, name: string) => void
  dragOverPath: string | null
  onDragOverDir: (e: React.DragEvent, fullPath: string) => void
  onDragLeaveDir: () => void
  onDropOnDir: (e: React.DragEvent, fullPath: string) => void
  onDragStart: (e: React.DragEvent, fullPath: string) => void
  onDragEnd: () => void
  onDelete: (fullPath: string) => void
  onRename: (oldPath: string, newName: string) => void
  expandedDirs: Set<string>
  onToggleExpand: (dirPath: string) => void
  refreshKey: number
  onUploadToDir: (dirPath: string) => void
  onCreateSubDir: (parentPath: string, name: string) => Promise<void>
  checkedPaths: Set<string>
  onToggleCheck: (path: string, cosUrl?: string) => void
}) {
  const [children, setChildren] = useState<FileItem[]>([])
  const [loadingChildren, setLoadingChildren] = useState(false)
  const [showNewSubDir, setShowNewSubDir] = useState(false)
  const [newSubDirName, setNewSubDirName] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [renameVal, setRenameVal] = useState('')
  const justDroppedRef = useRef(false)
  const subDirInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming && renameInputRef.current) {
      renameInputRef.current.focus()
      renameInputRef.current.select()
    }
  }, [renaming])

  const itemPath = dirPath ? `${dirPath}/${item.name}` : item.name
  const isDir = item.type === 'directory'
  const expanded = isDir && expandedDirs.has(itemPath)
  const isSelected = !isDir && (
    item.cosUrl && selectedCosUrl
      ? item.cosUrl === selectedCosUrl
      : `${space}:${itemPath}` === selectedPath
  )
  const isDragOver = dragOverPath === itemPath

  const loadChildren = useCallback(async () => {
    setLoadingChildren(true)
    try {
      const data = await api<{ items: FileItem[] }>(`/api/files/list?space=${space}&path=${encodeURIComponent(itemPath)}`)
      setChildren(data.items)
    } catch { setChildren([]) }
    finally { setLoadingChildren(false) }
  }, [space, itemPath])

  useEffect(() => {
    if (expanded && isDir) loadChildren()
  }, [expanded, isDir, loadChildren, refreshKey])

  useEffect(() => {
    if (showNewSubDir && subDirInputRef.current) subDirInputRef.current.focus()
  }, [showNewSubDir])

  const handleClick = () => {
    if (justDroppedRef.current) { justDroppedRef.current = false; return }
    if (isDir) onToggleExpand(itemPath)
    else onSelect(itemPath, space, item.cosUrl)
  }

  const handleRowDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = (e.dataTransfer.types.includes('Files')) ? 'copy' : 'move'
    if (isDir) onDragOverDir(e, itemPath)
    else onDragOverDir(e, dirPath || '__root__')
  }

  const handleRowDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    justDroppedRef.current = true
    if (isDir) onDropOnDir(e, itemPath)
    else onDropOnDir(e, dirPath || '')
  }

  const handleCreateSubDir = async () => {
    const name = newSubDirName.trim()
    if (!name) return
    await onCreateSubDir(itemPath, name)
    setNewSubDirName('')
    setShowNewSubDir(false)
    if (!expanded) onToggleExpand(itemPath)
  }

  const sorted = sortItems(filterItems(children, filter), sortBy, sortDir)
  const indent = depth * 16

  return (
    <>
      <div
        draggable
        onDragStart={e => { e.stopPropagation(); onDragStart(e, itemPath) }}
        onDragEnd={onDragEnd}
        onDragOver={handleRowDragOver}
        onDragLeave={e => { e.stopPropagation(); onDragLeaveDir() }}
        onDrop={handleRowDrop}
        onClick={handleClick}
        onDoubleClick={!isDir ? () => onSendToChat(itemPath, space, item.name) : undefined}
        className={`flex items-center gap-1 pr-1 py-[3px] cursor-pointer select-none text-[13px] leading-5 transition-colors group/node
          ${isSelected ? 'bg-blue-100/60 text-blue-700' : ''}
          ${isDragOver ? 'bg-blue-50 outline outline-1 outline-blue-400' : ''}
          ${!isSelected && !isDragOver ? 'hover:bg-gray-100/60 text-gray-700' : ''}`}
        style={{ paddingLeft: indent + 4 }}
        title={item.name}
      >
        {isDir ? (
          <span className="w-4 h-4 flex items-center justify-center shrink-0 text-gray-400">
            <svg className={`w-3 h-3 transition-transform ${expanded ? 'rotate-90' : ''}`} viewBox="0 0 16 16" fill="currentColor">
              <path d="M6 4l4 4-4 4V4z"/>
            </svg>
          </span>
        ) : (
          <span
            className={`w-4 h-4 shrink-0 flex items-center justify-center transition-opacity ${checkedPaths.has(itemPath) ? 'opacity-100' : 'opacity-0 group-hover/node:opacity-100'}`}
            onClick={e => { e.stopPropagation(); onToggleCheck(itemPath, item.cosUrl) }}
          >
            <input
              type="checkbox"
              checked={checkedPaths.has(itemPath)}
              onChange={() => {}}
              style={{ width: 12, height: 12, accentColor: '#165DFF', cursor: 'pointer' }}
            />
          </span>
        )}
        <span className="shrink-0">
          <FileTypeIcon name={item.name} isDir={isDir} size={16} />
        </span>
        {renaming ? (
          <input
            ref={renameInputRef}
            value={renameVal}
            onChange={e => setRenameVal(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') { const v = renameVal.trim(); if (v && v !== item.name) onRename(itemPath, v); setRenaming(false); }
              if (e.key === 'Escape') setRenaming(false);
            }}
            onBlur={() => { const v = renameVal.trim(); if (v && v !== item.name) onRename(itemPath, v); setRenaming(false); }}
            onClick={e => e.stopPropagation()}
            className="flex-1 px-1 py-0.5 text-[12px] border border-blue-400 rounded outline-none"
            style={{ minWidth: 0 }}
          />
        ) : (
          <span className={`truncate flex-1 ${isSelected ? 'font-medium' : ''}`}>{item.name}</span>
        )}
        {isDir && (
          <>
            <Tooltip content="新建子文件夹" mini>
              <Button
                type="text" size="mini" icon={<IconFolderAdd />}
                draggable={false}
                onMouseDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); setShowNewSubDir(s => !s); if (!expanded) onToggleExpand(itemPath) }}
                className="opacity-0 group-hover/node:opacity-100"
                style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}
              />
            </Tooltip>
            <Tooltip content="上传文件到此目录" mini>
              <Button
                type="text" size="mini" icon={<IconUpload />}
                draggable={false}
                onMouseDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); onUploadToDir(itemPath) }}
                className="opacity-0 group-hover/node:opacity-100"
                style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}
              />
            </Tooltip>
          </>
        )}
        <Tooltip content="重命名" mini>
          <Button
            type="text" size="mini" icon={<IconEdit />}
            draggable={false}
            onMouseDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); setRenameVal(item.name); setRenaming(true); }}
            className="opacity-0 group-hover/node:opacity-100"
            style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}
          />
        </Tooltip>
        <Tooltip content="删除" mini>
          <Button
            type="text" size="mini" icon={<IconDelete />}
            draggable={false}
            onMouseDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); onDelete(itemPath) }}
            className="opacity-0 group-hover/node:opacity-100"
            style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}
          />
        </Tooltip>
      </div>
      {isDir && expanded && (
        <div
          onDragOver={e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; onDragOverDir(e, itemPath) }}
          onDragLeave={e => { if (e.currentTarget === e.target) onDragLeaveDir() }}
          onDrop={e => { e.preventDefault(); e.stopPropagation(); onDropOnDir(e, itemPath) }}
        >
          {showNewSubDir && (
            <div style={{ paddingLeft: indent + 24 }} className="flex items-center gap-1 py-1 pr-2">
              <input
                ref={subDirInputRef}
                value={newSubDirName}
                onChange={e => setNewSubDirName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleCreateSubDir(); if (e.key === 'Escape') { setShowNewSubDir(false); setNewSubDirName('') } }}
                placeholder="子文件夹名称"
                className="flex-1 px-1.5 py-0.5 text-[11px] border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 outline-none"
              />
              <button onClick={handleCreateSubDir} className="px-1.5 py-0.5 text-[10px] bg-blue-600 text-white rounded hover:bg-blue-700">创建</button>
              <button onClick={() => { setShowNewSubDir(false); setNewSubDirName('') }} className="text-[10px] text-gray-400 hover:text-gray-600">✕</button>
            </div>
          )}
          {loadingChildren ? (
            <div style={{ paddingLeft: indent + 24 }} className="text-[11px] text-gray-400 py-1">加载中...</div>
          ) : sorted.length === 0 && !showNewSubDir ? (
            <div style={{ paddingLeft: indent + 24 }} className="text-[11px] text-gray-400 py-1">空文件夹</div>
          ) : sorted.map(child => (
            <TreeNode
              key={child.cosUrl || child.name}
              item={child}
              dirPath={itemPath}
              depth={depth + 1}
              space={space}
              selectedPath={selectedPath}
              selectedCosUrl={selectedCosUrl}
              filter={filter}
              sortBy={sortBy}
              sortDir={sortDir}
              onSelect={onSelect}
              onSendToChat={onSendToChat}
              dragOverPath={dragOverPath}
              onDragOverDir={onDragOverDir}
              onDragLeaveDir={onDragLeaveDir}
              onDropOnDir={onDropOnDir}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDelete={onDelete}
              onRename={onRename}
              expandedDirs={expandedDirs}
              onToggleExpand={onToggleExpand}
              refreshKey={refreshKey}
              onUploadToDir={onUploadToDir}
              onCreateSubDir={onCreateSubDir}
              checkedPaths={checkedPaths}
              onToggleCheck={onToggleCheck}
            />
          ))}
        </div>
      )}
    </>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Wiki File Tree (DingTalk knowledge base as file tree)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function WikiFileTree({ onSelect, selectedPath, refreshKey }: {
  onSelect: (path: string, space: string) => void
  selectedPath: string
  refreshKey: number
}) {
  const [workspaces, setWorkspaces] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [nodeCache, setNodeCache] = useState<Record<string, any[]>>({})
  const [loadingNodes, setLoadingNodes] = useState<Set<string>>(new Set())
  const [showNewDoc, setShowNewDoc] = useState(false)
  const [newDocName, setNewDocName] = useState('')
  const [creating, setCreating] = useState(false)
  const newDocRef = useRef<HTMLInputElement>(null)

  useEffect(() => { loadWorkspaces() }, [refreshKey])

  useEffect(() => {
    if (showNewDoc && newDocRef.current) newDocRef.current.focus()
  }, [showNewDoc])

  const handleCreateDoc = async () => {
    const name = newDocName.trim()
    if (!name || workspaces.length === 0) return
    setCreating(true)
    try {
      const ws = workspaces[0]
      const result = await createWikiDoc(ws.workspaceId, name, undefined, 'alidoc')
      setNewDocName('')
      setShowNewDoc(false)
      setNodeCache({})
      await loadWorkspaces()
      if (result?.nodeId && result?.url) {
        window.open(result.url, '_blank')
      }
    } catch (err: any) {
      alert('创建失败: ' + (err.message || '未知错误'))
    } finally { setCreating(false) }
  }

  const loadWorkspaces = async () => {
    setLoading(true)
    try {
      const data = await getWikiTeams()
      const list = data.workspaces || data.workspace || []
      setWorkspaces(Array.isArray(list) ? list : [])
    } catch { setWorkspaces([]) }
    finally { setLoading(false) }
  }

  const loadNodes = async (parentNodeId: string) => {
    if (nodeCache[parentNodeId] || !parentNodeId) return
    setLoadingNodes(prev => new Set(prev).add(parentNodeId))
    try {
      const data = await getWikiNodes(parentNodeId)
      const list = data.nodes || []
      setNodeCache(prev => ({ ...prev, [parentNodeId]: Array.isArray(list) ? list : [] }))
    } catch {
      setNodeCache(prev => ({ ...prev, [parentNodeId]: [] }))
    } finally {
      setLoadingNodes(prev => { const n = new Set(prev); n.delete(parentNodeId); return n })
    }
  }

  const toggleExpand = (id: string, parentNodeId: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else { next.add(id); loadNodes(parentNodeId) }
      return next
    })
  }

  const wikiNodeIcon = (node: any) => {
    const cat = (node.category || node.type || '').toUpperCase()
    if (node.hasChildren) return <FileTypeIcon name="folder" isDir size={16} />
    if (cat === 'ALIDOC' || cat === 'DOC') return <FileTypeIcon name="x.docx" size={16} />
    if (cat === 'SHEET') return <FileTypeIcon name="x.xlsx" size={16} />
    if (cat === 'IMAGE') return <FileTypeIcon name="x.png" size={16} />
    if (cat === 'VIDEO') return <FileTypeIcon name="x.mp4" size={16} />
    if (cat === 'ARCHIVE') return <FileTypeIcon name="x.zip" size={16} />
    return <FileTypeIcon name={node.name || 'file'} size={16} />
  }

  const renderNode = (node: any, depth: number): React.ReactNode => {
    const isDir = node.hasChildren
    const isExpanded = expandedIds.has(node.nodeId)
    const isNodeLoading = loadingNodes.has(node.nodeId)
    const children = nodeCache[node.nodeId] || []
    const url = node.url || `https://alidocs.dingtalk.com/i/nodes/${node.nodeId}`
    const nodeKey = `wiki:${node.nodeId}`
    const isSelected = selectedPath.startsWith(nodeKey)

    return (
      <div key={node.nodeId}>
        <div
          onClick={() => {
            if (isDir) toggleExpand(node.nodeId, node.nodeId)
            else onSelect(`${node.nodeId}\t${node.name}\t${url}`, 'wiki')
          }}
          className={`flex items-center gap-1 pr-1 py-[3px] cursor-pointer select-none text-[13px] leading-5 transition-colors
            ${isSelected ? 'bg-blue-100/60 text-blue-700' : 'hover:bg-gray-100/60 text-gray-700'}`}
          style={{ paddingLeft: depth * 16 + 4 }}
          title={node.name}
        >
          {isDir ? (
            <span className="w-4 h-4 flex items-center justify-center shrink-0 text-gray-400">
              <svg className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-90' : ''}`} viewBox="0 0 16 16" fill="currentColor">
                <path d="M6 4l4 4-4 4V4z"/>
              </svg>
            </span>
          ) : <span className="w-4 shrink-0" />}
          <span className="shrink-0">{wikiNodeIcon(node)}</span>
          <span className={`truncate flex-1 ${isSelected ? 'font-medium' : ''}`}>{node.name}</span>
          {!isDir && (
            <span className="shrink-0 text-gray-300 text-[10px]">↗</span>
          )}
        </div>
        {isDir && isExpanded && (
          <div>
            {isNodeLoading ? (
              <div style={{ paddingLeft: (depth + 1) * 16 + 4 }} className="text-[11px] text-gray-400 py-1">加载中...</div>
            ) : children.length === 0 ? (
              <div style={{ paddingLeft: (depth + 1) * 16 + 4 }} className="text-[11px] text-gray-400 py-1">空</div>
            ) : children.map(child => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <div className="px-2 py-1 border-b border-gray-100 shrink-0">
        <div className="flex items-center gap-1 min-h-[26px]">
          <button onClick={() => setShowNewDoc(!showNewDoc)} className="text-gray-400 hover:text-blue-600 transition p-0.5" title="新建文档">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
          </button>
          <button onClick={() => { setNodeCache({}); loadWorkspaces() }} className="text-gray-400 hover:text-blue-600 transition p-0.5" title="刷新">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" /></svg>
          </button>
        </div>
        {showNewDoc && (
          <div className="flex items-center gap-1 mt-1 pb-0.5">
            <input
              ref={newDocRef}
              value={newDocName}
              onChange={e => setNewDocName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleCreateDoc(); if (e.key === 'Escape') { setShowNewDoc(false); setNewDocName('') } }}
              placeholder="新文档名称"
              className="flex-1 text-xs px-2 py-1 border border-gray-200 rounded focus:outline-none focus:border-blue-400"
              disabled={creating}
            />
            <button onClick={handleCreateDoc} disabled={creating || !newDocName.trim()} className="text-xs px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition shrink-0">
              {creating ? '...' : '创建'}
            </button>
          </div>
        )}
      </div>
      {loading ? (
        <div className="text-center py-8 text-gray-400 text-xs">加载知识库...</div>
      ) : workspaces.length === 0 ? (
        <div className="text-center py-8 text-gray-400 text-xs">暂无公共文件</div>
      ) : (
      <div className="flex-1 overflow-auto py-1">
      {workspaces.map(ws => {
        const wsId = ws.workspaceId
        const isExpanded = expandedIds.has(wsId)
        const isNodeLoading = loadingNodes.has(ws.rootNodeId)
        const children = nodeCache[ws.rootNodeId] || []
        const iconEmoji = ws.icon?.type === 'EMOJI' ? ws.icon.value : (typeof ws.icon === 'string' ? ws.icon : null)

        return (
          <div key={wsId}>
            <div
              onClick={() => toggleExpand(wsId, ws.rootNodeId)}
              className="flex items-center gap-1 pr-1 py-[3px] cursor-pointer select-none text-[13px] leading-5 transition-colors hover:bg-gray-100/60 text-gray-700"
              style={{ paddingLeft: 4 }}
              title={ws.name}
            >
              <span className="w-4 h-4 flex items-center justify-center shrink-0 text-gray-400">
                <svg className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-90' : ''}`} viewBox="0 0 16 16" fill="currentColor">
                  <path d="M6 4l4 4-4 4V4z"/>
                </svg>
              </span>
              {ws.icon?.type === 'IMAGE' ? (
                <img src={ws.icon.value} className="w-4 h-4 rounded shrink-0" alt="" />
              ) : (
                <span className="shrink-0 text-sm">{iconEmoji || '📁'}</span>
              )}
              <span className="truncate flex-1 font-medium">{ws.name || '未命名知识库'}</span>
            </div>
            {isExpanded && (
              <div>
                {isNodeLoading ? (
                  <div style={{ paddingLeft: 24 }} className="text-[11px] text-gray-400 py-1">加载中...</div>
                ) : children.length === 0 ? (
                  <div style={{ paddingLeft: 24 }} className="text-[11px] text-gray-400 py-1">空</div>
                ) : children.map(child => renderNode(child, 1))}
              </div>
            )}
          </div>
        )
      })}
    </div>
      )}
    </div>
  )
}

function FileTree({ onSelect, onSendToChat, selectedPath, selectedCosUrl, refreshKey, onMultiSelect }: {
  onSelect: (path: string, space: string, cosUrl?: string) => void
  onSendToChat: (path: string, space: string, name: string) => void
  selectedPath: string
  selectedCosUrl?: string
  refreshKey: number
  onMultiSelect?: (files: { path: string; space: string; name: string; cosUrl?: string }[]) => void
}) {
  const [space, setSpace] = useState<'personal' | 'shared'>(() => {
    const saved = localStorage.getItem('filetree_space')
    return saved === 'shared' ? 'shared' : 'personal'
  })
  const [rootItems, setRootItems] = useState<FileItem[]>([])
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadCount, setUploadCount] = useState(0)
  const [filter, setFilter] = useState<FilterType>('all')
  const [sortBy, setSortBy] = useState<SortType>('name')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)
  const [dragItemPath, setDragItemPath] = useState<string | null>(null)
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set())
  const [checkedCosUrls, setCheckedCosUrls] = useState<Map<string, string | undefined>>(new Map())
  const newFolderRef = useRef<HTMLInputElement>(null)

  const handleToggleCheck = useCallback((path: string, cosUrl?: string) => {
    setCheckedPaths(prev => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
    setCheckedCosUrls(prev => {
      const next = new Map(prev)
      if (next.has(path)) next.delete(path)
      else next.set(path, cosUrl)
      return next
    })
  }, [])

  useEffect(() => { setCheckedPaths(new Set()); setCheckedCosUrls(new Map()) }, [space])

  useEffect(() => {
    if (!onMultiSelect) return
    const files = Array.from(checkedPaths).map(p => ({ path: p, space, name: p.split('/').pop() || p, cosUrl: checkedCosUrls.get(p) }))
    onMultiSelect(files)
  }, [checkedPaths, checkedCosUrls, space, onMultiSelect])

  const handleToggleExpand = useCallback((dirPath: string) => {
    setExpandedDirs(prev => {
      const next = new Set(prev)
      if (next.has(dirPath)) next.delete(dirPath)
      else next.add(dirPath)
      return next
    })
  }, [])

  const loadRoot = useCallback(async (sp: string) => {
    setLoading(true)
    try {
      const data = await api<{ items: FileItem[] }>(`/api/files/list?space=${sp}&path=`)
      setRootItems(data.items)
    } catch { setRootItems([]) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { loadRoot(space) }, [space, loadRoot, refreshKey])

  useEffect(() => {
    if (showNewFolder && newFolderRef.current) newFolderRef.current.focus()
  }, [showNewFolder])

  const sortedRoot = sortItems(filterItems(rootItems, filter), sortBy, sortDir)

  const triggerUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const files = Array.from(input.files)
      console.log(`[FileTree] Uploading ${files.length} files to space=${space}`)
      setUploading(true)
      setUploadCount(files.length)
      try {
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          console.log(`[FileTree] Uploading: ${files[i].name}`)
          const formData = new FormData()
          formData.append('file', files[i])
          const result = await apiUpload<{ name: string; format: string; url: string }>(`/api/files/upload?space=${space}&path=`, formData)
          console.log(`[FileTree] 已上传: ${result.name} (${result.format}) -> ${result.url}`)
        }
        loadRoot(space)
      } catch (err: any) {
        console.error('[FileTree] 上传失败:', err.message)
      }
      finally { setUploading(false); setUploadCount(0) }
    }
    input.click()
  }

  const handleCreateFolder = async () => {
    const name = newFolderName.trim()
    if (!name) return
    try {
      await api('/api/files/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '', name, space }),
      })
      setNewFolderName('')
      setShowNewFolder(false)
      loadRoot(space)
    } catch { /* ignore */ }
  }

  const handleDragStart = (e: React.DragEvent, fullPath: string) => {
    setDragItemPath(fullPath)
    e.dataTransfer.setData('text/plain', fullPath)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragOverDir = (e: React.DragEvent, fullPath: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'
    setDragOverPath(fullPath)
  }

  const handleDropOnDir = async (e: React.DragEvent, destDir: string) => {
    e.preventDefault()
    setDragOverPath(null)

    // 区分外部文件拖拽 vs 内部文件移动：内部拖拽时 dragItemPath 非空
    const isExternalDrop = !dragItemPath && e.dataTransfer.files && e.dataTransfer.files.length > 0

    if (isExternalDrop) {
      // 外部文件拖拽上传
      const files = Array.from(e.dataTransfer.files)
      console.log(`[FileTree] 拖拽上传 ${files.length} 文件到 ${destDir || '根目录'}`)
      setUploading(true)
      setUploadCount(files.length)
      try {
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          const formData = new FormData()
          formData.append('file', files[i])
          await apiUpload(`/api/files/upload?space=${space}&path=${encodeURIComponent(destDir)}`, formData)
        }
        loadRoot(space)
      } catch (err: any) {
        console.error('[FileTree] 拖拽上传失败:', err.message)
      }
      finally { setUploading(false); setUploadCount(0) }
      return
    }

    // 内部文件移动
    const src = e.dataTransfer.getData('text/plain') || dragItemPath
    if (!src) return
    if (src === destDir || src.startsWith(destDir + '/')) return
    try {
      await api('/api/files/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, src, dest: destDir }),
      })
      loadRoot(space)
    } catch { /* ignore */ }
    setDragItemPath(null)
  }

  const uploadToDir = (dirPath: string) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const files = Array.from(input.files)
      console.log(`[FileTree] 上传 ${files.length} 文件到 ${dirPath}`)
      setUploading(true)
      setUploadCount(files.length)
      try {
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          const formData = new FormData()
          formData.append('file', files[i])
          const result = await apiUpload<{ name: string; format: string; url: string }>(`/api/files/upload?space=${space}&path=${encodeURIComponent(dirPath)}`, formData)
          console.log(`[FileTree] 已上传: ${result.name} -> ${dirPath}`)
        }
        loadRoot(space)
      } catch (err: any) {
        console.error('[FileTree] 上传失败:', err.message)
      }
      finally { setUploading(false); setUploadCount(0) }
    }
    input.click()
  }

  const createSubDir = async (parentPath: string, name: string) => {
    try {
      await api('/api/files/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: parentPath, name, space }),
      })
      loadRoot(space)
    } catch (err: any) {
      console.error('[FileTree] 创建子文件夹失败:', err.message)
    }
  }

  const handleRename = async (fullPath: string, newName: string) => {
    try {
      await api('/api/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, path: fullPath, newName }),
      })
      loadRoot(space)
    } catch (err: any) {
      ArcoMessage.error(`重命名失败：${err.message || '未知错误'}`)
    }
  }

  const handleDelete = async (fullPath: string) => {
    const name = fullPath.split('/').pop() || fullPath
    Modal.confirm({
      title: '确认删除',
      content: `确定删除 "${name}" 吗？此操作不可撤销。`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await api(`/api/files/delete?space=${space}&path=${encodeURIComponent(fullPath)}`, { method: 'DELETE' })
          loadRoot(space)
          ArcoMessage.success(`已删除 "${name}"`)
        } catch (err: any) {
          console.error('[FileTree] 删除失败:', err)
          ArcoMessage.error(`删除失败：${err.message || '未知错误'}`)
        }
      },
    })
  }

  const handleAutoOrganize = async () => {
    const fileItems = rootItems.filter(i => i.type === 'file')
    const typeGroups: Record<string, string[]> = {}
    for (const item of fileItems) {
      const ext = item.name.split('.').pop()?.toLowerCase() || 'other'
      let folder = '其他'
      if (['docx', 'doc'].includes(ext)) folder = 'Word文档'
      else if (['xlsx', 'xls', 'csv'].includes(ext)) folder = 'Excel表格'
      else if (['pptx', 'ppt'].includes(ext)) folder = 'PPT演示'
      else if (['pdf'].includes(ext)) folder = 'PDF文件'
      else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) folder = '图片'
      else if (['html', 'htm'].includes(ext)) folder = 'HTML文件'
      if (!typeGroups[folder]) typeGroups[folder] = []
      typeGroups[folder].push(item.name)
    }
    for (const [folder, fileNames] of Object.entries(typeGroups)) {
      if (fileNames.length === 0) continue
      try {
        await api('/api/files/mkdir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: '', name: folder, space }),
        })
      } catch { /* folder may exist */ }
      for (const fn of fileNames) {
        try {
          await api('/api/files/move', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ space, src: fn, dest: folder }),
          })
        } catch { /* may conflict */ }
      }
    }
    loadRoot(space)
  }

  const cycleSortBy = () => {
    if (sortBy === 'name') { setSortBy('type'); setSortDir('asc') }
    else if (sortBy === 'type') { setSortBy('time'); setSortDir('desc') }
    else { setSortBy('name'); setSortDir('asc') }
  }

  const sortLabel = sortBy === 'name' ? '名称' : sortBy === 'type' ? '类型' : '时间'

  return (
    <div className="flex flex-col h-full">
      {/* Space tabs */}
      <div className="flex shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <Button
          type={space === 'personal' ? 'text' : 'text'}
          size="small"
          onClick={() => { setSpace('personal'); localStorage.setItem('filetree_space', 'personal') }}
          style={{ flex: 1, borderRadius: 0, borderBottom: space === 'personal' ? '2px solid rgb(var(--primary-6))' : '2px solid transparent', color: space === 'personal' ? 'rgb(var(--primary-6))' : undefined, fontWeight: space === 'personal' ? 500 : 400 }}
        >我的文件</Button>
        <Button
          type="text"
          size="small"
          onClick={() => { setSpace('shared'); localStorage.setItem('filetree_space', 'shared') }}
          style={{ flex: 1, borderRadius: 0, borderBottom: space === 'shared' ? '2px solid rgb(var(--primary-6))' : '2px solid transparent', color: space === 'shared' ? 'rgb(var(--primary-6))' : undefined, fontWeight: space === 'shared' ? 500 : 400 }}
        >公共文件</Button>
      </div>

      {/* Toolbar */}
      <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--color-border-1)', flexShrink: 0 }}>
        <div className="flex items-center gap-1" style={{ minHeight: 28 }}>
          <Typography.Text bold style={{ flex: 1, fontSize: 12 }} className="truncate">{space === 'shared' ? '公共文件' : '我的文件'}</Typography.Text>
          <Tooltip content="新建文件夹" mini>
            <Button type="text" size="mini" icon={<IconFolderAdd />} onClick={() => setShowNewFolder(!showNewFolder)} />
          </Tooltip>
          <Tooltip content="上传文件" mini>
            <Button type="text" size="mini" icon={<IconUpload />} onClick={triggerUpload} disabled={uploading} loading={uploading} />
          </Tooltip>
          <Tooltip content="筛选与排序" mini>
            <Button type={showFilterBar ? 'primary' : 'text'} size="mini" icon={<IconFilter />} onClick={() => setShowFilterBar(!showFilterBar)} />
          </Tooltip>
          <Tooltip content="自动整理（按类型分文件夹）" mini>
            <Button type="text" size="mini" icon={<IconSort />} onClick={handleAutoOrganize} />
          </Tooltip>
        </div>
        {showFilterBar && (
          <div style={{ marginTop: 4, paddingBottom: 2 }}>
            <Space wrap size={4} style={{ marginBottom: 4 }}>
              {FILTER_LABELS.map(f => (
                <Tag
                  key={f.key}
                  checkable
                  checked={filter === f.key}
                  onCheck={() => setFilter(f.key)}
                  size="small"
                  style={{ cursor: 'pointer', fontSize: 10 }}
                >{f.label}</Tag>
              ))}
            </Space>
            <Space size={4}>
              <Button size="mini" onClick={cycleSortBy} style={{ fontSize: 10 }}>
                排序: {sortLabel}
              </Button>
              <Button size="mini" onClick={() => setSortDir(d => d === 'asc' ? 'desc' : 'asc')} style={{ fontSize: 10 }}>
                {sortDir === 'asc' ? '↑' : '↓'}
              </Button>
            </Space>
          </div>
        )}
        {showNewFolder && (
          <div className="flex items-center gap-1" style={{ marginTop: 4 }}>
            <Input
              ref={newFolderRef as any}
              value={newFolderName}
              onChange={v => setNewFolderName(v)}
              onPressEnter={handleCreateFolder}
              onKeyDown={(e: any) => { if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName('') } }}
              placeholder="文件夹名称"
              size="mini"
              style={{ flex: 1 }}
            />
            <Button type="primary" size="mini" onClick={handleCreateFolder}>创建</Button>
            <Button type="text" size="mini" icon={<IconClose />} onClick={() => { setShowNewFolder(false); setNewFolderName('') }} />
          </div>
        )}
      </div>

      {/* Upload progress overlay */}
      {uploading && (
        <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--color-primary-light-3)', background: 'var(--color-primary-light-1)', flexShrink: 0 }}>
          <Space size={8} align="center">
            <Spin size={14} />
            <Typography.Text style={{ fontSize: 11, color: 'rgb(var(--primary-6))' }}>正在上传文件...（剩余 {uploadCount} 个）</Typography.Text>
          </Space>
        </div>
      )}

      {/* Tree list */}
      <div
        className="flex-1 overflow-auto py-1"
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; setDragOverPath('__root__') }}
        onDragLeave={e => { if (e.currentTarget === e.target) setDragOverPath(null) }}
        onDrop={async e => {
          e.preventDefault()
          setDragOverPath(null)
          // 外部文件拖拽上传到根目录（dragItemPath为空表示外部拖拽）
          if (!dragItemPath && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            const files = Array.from(e.dataTransfer.files)
            console.log(`[FileTree] 拖拽上传 ${files.length} 文件到根目录`)
            setUploading(true)
            setUploadCount(files.length)
            try {
              for (let i = 0; i < files.length; i++) {
                setUploadCount(files.length - i)
                const formData = new FormData()
                formData.append('file', files[i])
                await apiUpload(`/api/files/upload?space=${space}&path=`, formData)
              }
              loadRoot(space)
            } catch (err: any) { console.error('[FileTree] 拖拽上传失败:', err.message) }
            finally { setUploading(false); setUploadCount(0) }
            return
          }
          // 内部文件移动到根目录
          const src = e.dataTransfer.getData('text/plain') || dragItemPath
          if (!src || !src.includes('/')) return
          try {
            await api('/api/files/move', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ space, src, dest: '' }),
            })
            loadRoot(space)
          } catch { /* ignore */ }
          setDragItemPath(null)
        }}
      >
        {dragOverPath === '__root__' && (
          <div className="mx-2 mb-1 py-1.5 text-center text-[11px] text-blue-500 bg-blue-50 border border-dashed border-blue-300 rounded">
            {dragItemPath ? '拖放到此处移至根目录' : '拖放文件到此处上传'}
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-8"><Spin size={20} tip="加载中..." /></div>
        ) : sortedRoot.length === 0 ? (
          <div className="py-8">
            <Empty description="暂无文件" />
            <div className="text-center" style={{ marginTop: 8 }}>
              <Button type="primary" size="small" icon={<IconUpload />} onClick={triggerUpload}>上传文件</Button>
            </div>
          </div>
        ) : sortedRoot.map(item => (
          <TreeNode
            key={item.cosUrl || item.name}
            item={item}
            dirPath=""
            depth={0}
            space={space}
            selectedPath={selectedPath}
            selectedCosUrl={selectedCosUrl}
            filter={filter}
            sortBy={sortBy}
            sortDir={sortDir}
            onSelect={onSelect}
            onSendToChat={onSendToChat}
            dragOverPath={dragOverPath}
            onDragOverDir={handleDragOverDir}
            onDragLeaveDir={() => setDragOverPath(null)}
            onDropOnDir={handleDropOnDir}
            onDragStart={handleDragStart}
            onDragEnd={() => { setDragItemPath(null); setDragOverPath(null) }}
            onDelete={handleDelete}
            onRename={handleRename}
            expandedDirs={expandedDirs}
            onToggleExpand={handleToggleExpand}
            refreshKey={refreshKey}
            onUploadToDir={uploadToDir}
            onCreateSubDir={createSubDir}
            checkedPaths={checkedPaths}
            onToggleCheck={handleToggleCheck}
          />
        ))}
      </div>
      {checkedPaths.size > 0 && (
        <div style={{ padding: '6px 8px', borderTop: '1px solid var(--color-border-1)', background: 'var(--color-fill-2)', flexShrink: 0 }}>
          <div className="flex items-center gap-2">
            <span style={{ fontSize: 12, color: 'rgb(var(--primary-6))', flex: 1, fontWeight: 500 }}>已选 {checkedPaths.size} 个文件，发消息时AI将参考这些文件</span>
            <button
              onClick={() => setCheckedPaths(new Set())}
              style={{ fontSize: 11, color: 'var(--color-text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px' }}
            >清除</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Middle Panel: File Preview
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const OFFICE_EXTS = ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'csv']
const VIDEO_EXTS = ['mp4', 'webm', 'ogg', 'mov', 'avi', 'mkv']
const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a', 'wma']

function isOfficeFile(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return OFFICE_EXTS.includes(ext)
}

function isVideoFile(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return VIDEO_EXTS.includes(ext)
}

function isAudioFile(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return AUDIO_EXTS.includes(ext)
}

function WikiPreview({ filePath, onAnalyze }: {
  filePath: string
  onAnalyze: (name: string, text: string) => void
}) {
  const parts = filePath.split('\t')
  const wikiNodeId = parts[0] || ''
  const wikiName = parts[1] || '未命名文档'
  const wikiUrl = parts[2] || ''

  const [contentResult, setContentResult] = useState<any>(null)
  const [wikiLoading, setWikiLoading] = useState(false)
  const [wikiError, setWikiError] = useState('')

  // Convert DingTalk doc blocks to HTML
  const blocksToHtml = (blocks: any): string => {
    if (!blocks) return ''
    const list = Array.isArray(blocks) ? blocks : blocks.blocks || blocks.children || []
    if (!list.length) return typeof blocks === 'string' ? blocks : ''
    return list.map((b: any) => {
      const type = b.type || b.blockType || ''
      const data = b[type] || b.paragraph || b
      const els = data?.elements || data?.children || []
      const text = els.map((el: any) => (el.textRun || el.text_run || el)?.text || '').join('')
      if (type.startsWith('heading')) { const lvl = type.replace(/\D/g, '') || '2'; return `<h${lvl}>${text}</h${lvl}>` }
      if (type.includes('code') || type === 'CODE_BLOCK') return `<pre><code>${text}</code></pre>`
      if (type.includes('quote') || type === 'QUOTE') return `<blockquote>${text}</blockquote>`
      return `<p>${text || '&nbsp;'}</p>`
    }).join('\n')
  }

  const loadContent = useCallback(async () => {
    if (!wikiNodeId) return
    setWikiLoading(true)
    setWikiError('')
    setContentResult(null)

    try {
      const data = await getWikiNodeContent(wikiNodeId)

      // Handle token expiry
      if (data?.tokenExpired) {
        setWikiError('token_expired')
        setContentResult({ tokenExpired: true, noContent: true })
        setWikiLoading(false)
        return
      }

      // Handle error
      if (data?.error && !data?.content) {
        setWikiError(data.error)
        setContentResult({
          noContent: true,
          steps: data.steps || [],
          canEmbed: data.canEmbed,
          embedUrl: data.embedUrl,
          dentryUuid: data.dentryUuid,
        })
        setWikiLoading(false)
        return
      }

      // Extract content
      if (data?.content) {
        const c = data.content
        const isMarkdown = c.contentType?.includes('markdown')
        const isHtml = c.contentType?.includes('html')
        setContentResult({
          text: c.text,
          html: isHtml ? c.text : null,
          isMarkdown,
          source: c.source || 'wiki-api',
          steps: data.steps || [],
          dentryUuid: data.dentryUuid,
          node: data.node,
        })
      } else {
        setContentResult({
          noContent: true,
          steps: data?.steps || [],
          canEmbed: data?.canEmbed,
          embedUrl: data?.embedUrl || wikiUrl,
        })
      }
    } catch (e: any) {
      setWikiError(e.message || '加载失败')
      setContentResult({ noContent: true })
    }
    setWikiLoading(false)
  }, [wikiNodeId, wikiUrl])

  useEffect(() => { loadContent() }, [loadContent])

  const hasText = !!contentResult?.text
  const buildContextText = () => {
    let ctx = `[钉钉知识库文档] ${wikiName}\n文档ID: ${wikiNodeId}\n链接: ${wikiUrl}`
    if (hasText) {
      ctx += `\n\n--- 文档内容 ---\n${contentResult.text.slice(0, 5000)}`
    }
    return ctx
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileTypeIcon name={wikiName} />
          <span className="text-sm font-medium text-gray-800 truncate">{wikiName}</span>
          <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded-full">钉钉知识库</span>
          {hasText && <span className="text-[10px] px-1.5 py-0.5 bg-green-100 text-green-700 rounded-full">已提取</span>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => onAnalyze(wikiName, buildContextText())}
            className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition"
          >发送到AI</button>
          {wikiUrl && (
            <a href={wikiUrl} target="_blank" rel="noopener noreferrer"
              className="px-2.5 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
            >在钉钉中打开</a>
          )}
        </div>
      </div>

      {/* Status bar */}
      {!wikiLoading && hasText && (
        <div className="px-4 py-1.5 bg-green-50 border-b border-green-100 text-xs text-green-700 flex items-center justify-between">
          <span>✅ 已提取文档内容（{contentResult.source}）{contentResult.isMarkdown ? ' · Markdown' : ''}</span>
          {contentResult.steps?.length > 0 && (
            <details className="ml-2"><summary className="cursor-pointer text-green-600">步骤详情</summary>
              <div className="mt-1 font-mono text-[10px]">{contentResult.steps.map((s: string, i: number) => <div key={i}>{s}</div>)}</div>
            </details>
          )}
        </div>
      )}
      {!wikiLoading && contentResult?.tokenExpired && (
        <div className="px-4 py-3 bg-red-50 border-b border-red-100 text-sm text-red-700 flex items-center gap-3">
          <span>🔑 钉钉授权已过期</span>
          <a href="/settings" className="px-3 py-1 bg-red-600 text-white text-xs rounded-lg hover:bg-red-700 transition">重新扫码授权</a>
        </div>
      )}
      {!wikiLoading && contentResult?.noContent && !contentResult?.tokenExpired && (
        <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-100 text-xs text-amber-700">
          ⚠️ 无法通过API提取内容 <a href={wikiUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline ml-1">在新窗口打开</a>
          {contentResult.steps?.length > 0 && (
            <details className="mt-1"><summary className="cursor-pointer text-amber-600">步骤详情</summary>
              <div className="mt-1 font-mono text-[10px]">{contentResult.steps.map((s: string, i: number) => <div key={i}>{s}</div>)}</div>
            </details>
          )}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {wikiLoading ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center text-gray-400">
              <span className="inline-block w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin mb-2" />
              <p className="text-sm">正在通过API提取文档内容...</p>
            </div>
          </div>
        ) : contentResult?.html ? (
          <div className="max-w-4xl mx-auto px-6 py-4 prose prose-sm" dangerouslySetInnerHTML={{ __html: contentResult.html }} />
        ) : hasText ? (
          <div className="p-4">
            <div className="text-sm text-gray-700 whitespace-pre-wrap break-words leading-relaxed bg-white rounded-lg border border-gray-100 p-4" style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
              {contentResult.text}
            </div>
          </div>
        ) : contentResult?.tokenExpired ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-sm px-6">
              <div className="w-16 h-16 mx-auto mb-4 bg-red-50 rounded-2xl flex items-center justify-center text-3xl">🔑</div>
              <p className="text-base font-semibold text-gray-800 mb-1">钉钉授权已过期</p>
              <p className="text-xs text-gray-400 mb-4">请重新扫码授权后即可查看文档内容</p>
              <a href="/settings" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition shadow-sm">前往设置页重新授权</a>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-sm px-6">
              <div className="w-16 h-16 mx-auto mb-4 bg-blue-50 rounded-2xl flex items-center justify-center">
                <FileTypeIcon name={wikiName} size={32} />
              </div>
              <p className="text-base font-semibold text-gray-800 mb-1">{wikiName}</p>
              {wikiError ? (
                <p className="text-xs text-red-400 mb-3">读取内容失败: {wikiError}</p>
              ) : (
                <p className="text-xs text-gray-400 mb-3">暂无法通过API提取此文档内容</p>
              )}
              <div className="flex flex-col gap-2">
                {wikiUrl && (
                  <a href={wikiUrl} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition shadow-sm"
                  >在钉钉中查看和编辑</a>
                )}
                <button
                  onClick={() => onAnalyze(wikiName, buildContextText())}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700 transition shadow-sm"
                >与AI讨论此文档</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function DingTalkLinkPreview({ url, onAnalyze }: { url: string; onAnalyze: (name: string, text: string) => void }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!url) return
    setLoading(true)
    setError('')
    parseDingTalkLink(url)
      .then(d => setData(d))
      .catch(e => setError(e.message || '解析失败'))
      .finally(() => setLoading(false))
  }, [url])

  const buildContextText = () => {
    if (!data) return ''
    let ctx = `[钉钉文档] ${data.name || '未知文档'}\n链接: ${url}`
    if (data.creator) ctx += `\n作者: ${data.creator}`
    if (data.fileSize) ctx += `\n大小: ${(data.fileSize / 1024).toFixed(1)}KB`
    if (data.contentType) ctx += `\n类型: ${data.contentType}`
    if (data.hasContent && data.content) {
      const txt = typeof data.content === 'string' ? data.content : (data.content.text || JSON.stringify(data.content, null, 2))
      ctx += `\n\n--- 文档内容 ---\n${txt.slice(0, 5000)}`
    }
    return ctx
  }

  if (loading) return <div className="flex items-center justify-center h-full text-gray-400"><div className="text-center"><div className="animate-spin text-2xl mb-2">⏳</div><p className="text-sm">正在解析钉钉文档链接...</p></div></div>
  if (error) return <div className="flex items-center justify-center h-full text-red-400"><div className="text-center"><div className="text-2xl mb-2">⚠️</div><p className="text-sm">{error}</p></div></div>

  const previewUrl = data?.previewUrl || data?.embedUrl || url

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-lg">📄</span>
          <span className="text-sm font-medium text-gray-800 truncate">{data?.name || '钉钉文档'}</span>
          <span className="text-[10px] px-1.5 py-0.5 bg-orange-100 text-orange-700 rounded-full">钉钉公开链接</span>
          {data?.hasContent && <span className="text-[10px] px-1.5 py-0.5 bg-green-100 text-green-700 rounded-full">已提取内容</span>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button onClick={() => onAnalyze(data?.name || '钉钉文档', buildContextText())} className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition">发送到AI</button>
          <a href={url} target="_blank" rel="noopener noreferrer" className="px-2.5 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition">在钉钉中打开</a>
        </div>
      </div>

      {data?.hasContent && (
        <div className="px-4 py-2 bg-green-50 border-b border-green-100 text-xs text-green-700">
          ✅ 已通过API提取文档内容，可直接发送到AI进行处理
        </div>
      )}

      {!data?.hasContent && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-100 text-xs text-amber-700">
          ⚠️ 文档使用钉钉私有格式，无法直接提取文本。可通过iframe预览，或手动复制内容后发送到AI
          {data?.attempts?.length > 0 && (
            <details className="mt-1"><summary className="cursor-pointer text-amber-600">API尝试详情</summary>
              <div className="mt-1 font-mono text-[10px]">{data.attempts.map((a: string, i: number) => <div key={i}>{a}</div>)}</div>
            </details>
          )}
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        <iframe src={previewUrl} className="w-full h-full border-0" allow="fullscreen" sandbox="allow-same-origin allow-scripts allow-popups allow-forms allow-top-navigation" />
      </div>

      {data && (
        <div className="px-4 py-2 border-t border-gray-100 bg-gray-50/50 text-[10px] text-gray-400 flex items-center gap-3 shrink-0">
          {data.creator && <span>作者: {data.creator}</span>}
          {data.fileSize > 0 && <span>{(data.fileSize / 1024).toFixed(0)}KB</span>}
          {data.contentType && <span>{data.contentType}</span>}
          {data.docKey && <span>docKey: {data.docKey}</span>}
        </div>
      )}
    </div>
  )
}

function FilePreview({ filePath, space, cosUrl, onAnalyze, editorKey, onClose }: {
  filePath: string
  space: string
  cosUrl?: string
  onAnalyze: (name: string, text: string) => void
  editorKey?: number
  onClose?: () => void
}) {
  const [content, setContent] = useState<FileContent | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const token = localStorage.getItem('token') || ''

  const isWiki = space === 'wiki'
  const fileName = isWiki ? '' : (filePath.split('/').pop() || '')
  const fileExt = fileName.split('.').pop()?.toLowerCase() || ''
  const useOnlyOffice = !isWiki && isOfficeFile(fileName)
  const isHtml = !isWiki && ['html', 'htm'].includes(fileExt)
  const isVideo = !isWiki && isVideoFile(fileName)
  const isAudio = !isWiki && isAudioFile(fileName)

  useEffect(() => {
    if (!filePath || isWiki || useOnlyOffice || isHtml || isVideo || isAudio) { setContent(null); return }
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        if (cosUrl) {
          const token = localStorage.getItem('token') || ''
          const proxyUrl = `${BASE}/api/files/cos-proxy?url=${encodeURIComponent(cosUrl)}&token=${token}`
          const res = await fetch(proxyUrl)
          if (!res.ok) throw new Error('文件加载失败')
          const text = await res.text()
          if (!cancelled) setContent({ name: fileName, size: text.length, html: '', text, type: fileExt })
        } else {
          const data = await api<FileContent>(`/api/files/content?space=${space}&path=${encodeURIComponent(filePath)}`)
          if (!cancelled) setContent(data)
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [filePath, space, cosUrl, useOnlyOffice, isWiki])

  // Wiki file preview — dynamic content loading
  if (isWiki && filePath) {
    return <WikiPreview filePath={filePath} onAnalyze={onAnalyze} />
  }

  // DingTalk public link preview
  if (space === 'dingtalk-link' && filePath) {
    return <DingTalkLinkPreview url={filePath} onAnalyze={onAnalyze} />
  }

  if (!filePath) {
    return (
      <div className="flex items-center justify-center h-full">
        <Empty
          icon={<span style={{ fontSize: 40 }}>📂</span>}
          description={
            <div>
              <div>选择左侧文件查看内容</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>支持在线编辑 Word、Excel、PPT</Typography.Text>
            </div>
          }
        />
      </div>
    )
  }

  if (useOnlyOffice) {
    const isExternal = BASE !== ''
    const isWordFile = ['doc', 'docx'].includes(fileExt)
    const downloadHref = cosUrl
      ? `${BASE}/api/files/cos-proxy?url=${encodeURIComponent(cosUrl)}&token=${token}`
      : `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeIcon name={fileName} />
            <span className="text-sm font-medium text-gray-800 truncate">{fileName}</span>
            {isExternal ? (
              <span className="text-[10px] px-1.5 py-0.5 bg-orange-100 text-orange-700 rounded-full">文档预览</span>
            ) : (
              <span className="text-[10px] px-1.5 py-0.5 bg-green-100 text-green-700 rounded-full">在线编辑</span>
            )}
          </div>
          <a href={downloadHref} className="px-2.5 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition" download={filePath.split('/').pop()}>下载</a>
        </div>
        <div className="flex-1 overflow-hidden">
          <OfficeFilePreview key={`oo-${editorKey}`} filePath={filePath} space={space} cosUrl={cosUrl} />
        </div>
      </div>
    )
  }

  if (isHtml) {
    const htmlPreviewUrl = `${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeIcon name={fileName} />
            <span className="text-sm font-medium text-gray-800 truncate">{fileName}</span>
            <span className="text-[10px] px-1.5 py-0.5 bg-orange-100 text-orange-700 rounded-full">浏览器预览</span>
          </div>
          <a
            href={cosUrl || `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`}
            className="px-2.5 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition"
          >下载</a>
        </div>
        <div className="flex-1 overflow-hidden">
          <iframe
            src={htmlPreviewUrl}
            className="w-full h-full border-0"
            title={fileName}
            sandbox="allow-scripts allow-same-origin"
          />
        </div>
      </div>
    )
  }

  if (isVideo) {
    const videoUrl = `${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeIcon name={fileName} />
            <span className="text-sm font-medium text-gray-800 truncate">{fileName}</span>
            <span className="text-[10px] px-1.5 py-0.5 bg-purple-100 text-purple-700 rounded-full">视频播放</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={cosUrl || `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`}
              className="px-2.5 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition"
            >下载</a>
            {onClose && <button onClick={onClose} className="px-2 py-1 text-xs text-gray-500 hover:text-red-500 transition" title="关闭">✕</button>}
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center bg-black">
          <video controls autoPlay className="max-w-full max-h-full" src={videoUrl}>
            您的浏览器不支持视频播放
          </video>
        </div>
      </div>
    )
  }

  if (isAudio) {
    const audioUrl = `${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeIcon name={fileName} />
            <span className="text-sm font-medium text-gray-800 truncate">{fileName}</span>
            <span className="text-[10px] px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded-full">音频播放</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={cosUrl || `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`}
              className="px-2.5 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition"
            >下载</a>
            {onClose && <button onClick={onClose} className="px-2 py-1 text-xs text-gray-500 hover:text-red-500 transition" title="关闭">✕</button>}
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="text-6xl mb-6">🎵</div>
            <p className="text-sm text-gray-600 mb-4">{fileName}</p>
            <audio controls autoPlay src={audioUrl} className="w-80">
              您的浏览器不支持音频播放
            </audio>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Spin size={24} tip="正在解析文件..." />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full">
        <Empty icon={<span style={{ fontSize: 32 }}>❌</span>} description={<Typography.Text type="error">{error}</Typography.Text>} />
      </div>
    )
  }

  if (!content) return null

  const isImage = content.type === 'image'
  const isPdf = content.type === 'pdf'
  const previewUrl = `${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`

  return (
    <div className="flex flex-col h-full">
      {/* Preview header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 bg-gray-50/50 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileTypeIcon name={content.name} />
          <span className="text-sm font-medium text-gray-800 truncate">{content.name}</span>
          <span className="text-xs text-gray-400">{formatSize(content.size)}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {content.text && (
            <button
              onClick={() => onAnalyze(content.name, content.text)}
              className="px-2.5 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
            >AI 分析</button>
          )}
          <a
            href={cosUrl || `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`}
            className="px-2.5 py-1 text-xs bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition"
          >下载</a>
        </div>
      </div>

      {/* Preview body */}
      <div className="flex-1 overflow-auto">
        {isPdf ? (
          <iframe
            src={previewUrl}
            className="w-full h-full border-0"
            title={content.name}
          />
        ) : isImage ? (
          <div className="flex items-center justify-center h-full p-4">
            <img src={previewUrl} alt={content.name} className="max-w-full max-h-full object-contain rounded-lg" />
          </div>
        ) : (
          <div
            className="p-4 prose prose-sm max-w-none [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-gray-200 [&_td]:px-2 [&_td]:py-1 [&_td]:text-xs [&_th]:border [&_th]:border-gray-300 [&_th]:bg-gray-50 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-left markdown-body"
            dangerouslySetInnerHTML={{ __html: content.html || (fileExt === 'md' ? renderMarkdown(content.text) : `<pre style="white-space:pre-wrap;word-break:break-word">${content.text}</pre>`) }}
          />
        )}
      </div>
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Right Panel: AI Chat
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
type SheetInfo = { name: string; rows: number; text: string }
type SlideInfo = { number: number; text: string }
type FileContext = {
  name: string; type: string; path: string; space: string; cosUrl?: string; content?: string
  sheets?: SheetInfo[]; slides?: SlideInfo[]; activeView?: string
}

function parseEditBlocks(text: string): { displayText: string; editBlocks: any[]; generateBlocks: any[] } {
  const editBlocks: any[] = []
  const generateBlocks: any[] = []
  let displayText = text.replace(/```file-edit\n([\s\S]*?)```/g, (_match, json) => {
    try {
      const parsed = JSON.parse(json.trim())
      editBlocks.push(parsed)
      return `[📝 编辑指令: ${parsed.operations?.length || 0} 项操作]`
    } catch { return '[⚠️ 编辑指令解析失败]' }
  })
  displayText = displayText.replace(/```file-generate\n([\s\S]*?)```/g, (_match, json) => {
    try {
      const parsed = JSON.parse(json.trim())
      generateBlocks.push(parsed)
      return `[📄 生成文件: ${parsed.fileName || '未命名'}]`
    } catch { return '[⚠️ 文件生成指令解析失败]' }
  })
  return { displayText, editBlocks, generateBlocks }
}

function EditCommandBlock({ block, fileCtx, onApplied }: {
  block: any; fileCtx: FileContext | null; onApplied: () => void
}) {
  const [status, setStatus] = useState<'idle' | 'applying' | 'done' | 'error' | 'reverting' | 'reverted'>('idle')
  const [result, setResult] = useState('')
  const [backupId, setBackupId] = useState('')

  const handleApply = async () => {
    if (!fileCtx) { setResult('没有打开的文件'); setStatus('error'); return }
    setStatus('applying')
    try {
      const res = await api<{ ok: boolean; applied: number; errors: string[]; backupId?: string }>('/api/files/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space: fileCtx.space, path: fileCtx.path, operations: block.operations }),
      })
      if (res.ok) {
        setResult(`已应用 ${res.applied} 项修改`)
        setStatus('done')
        if (res.backupId) setBackupId(res.backupId)
        onApplied()
      } else {
        setResult(res.errors?.join('; ') || '操作失败')
        setStatus('error')
      }
    } catch (err: any) {
      setResult(err.message)
      setStatus('error')
    }
  }

  const handleRevert = async () => {
    if (!fileCtx || !backupId) return
    setStatus('reverting')
    try {
      const res = await api<{ ok: boolean }>('/api/files/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space: fileCtx.space, path: fileCtx.path, backupId }),
      })
      if (res.ok) {
        setStatus('reverted')
        onApplied()
      } else { setResult('撤回失败'); setStatus('error') }
    } catch (err: any) { setResult(err.message); setStatus('error') }
  }

  const ops = block.operations || []
  return (
    <div className="my-1.5 p-2 bg-amber-50 border border-amber-200 rounded-lg text-xs">
      <div className="font-medium text-amber-800 mb-1">📝 编辑指令 ({ops.length} 项操作)</div>
      <div className="space-y-0.5 mb-2 text-amber-700">
        {ops.slice(0, 5).map((op: any, j: number) => (
          <div key={j} className="truncate">
            • {op.action}: {op.find ? `"${op.find}" → "${op.replace}"` : op.cell ? `${op.cell} = ${op.value || op.formula}` : op.sheetName || op.slide ? `slide ${op.slide}` : '...'}
          </div>
        ))}
        {ops.length > 5 && <div className="text-amber-500">...还有 {ops.length - 5} 项</div>}
      </div>
      {status === 'idle' && (
        <button onClick={handleApply} className="px-3 py-1 bg-amber-600 text-white rounded-md hover:bg-amber-700 transition text-xs font-medium">
          ✅ 应用修改
        </button>
      )}
      {status === 'applying' && <span className="text-amber-600">正在应用...</span>}
      {status === 'done' && (
        <div className="flex items-center gap-2">
          <span className="text-green-600">✅ {result}</span>
          {backupId && (
            <button onClick={handleRevert} className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded hover:bg-red-50 hover:text-red-600 transition text-xs border border-gray-200">
              ↩ 撤回
            </button>
          )}
        </div>
      )}
      {status === 'reverting' && <span className="text-amber-600">正在撤回...</span>}
      {status === 'reverted' && <span className="text-gray-500">↩ 已撤回修改</span>}
      {status === 'error' && <span className="text-red-500">❌ {result}</span>}
    </div>
  )
}

function GenerateFileBlock({ block, onGenerated }: { block: any; onGenerated: () => void }) {
  const [status, setStatus] = useState<'idle' | 'generating' | 'done' | 'error'>('idle')
  const [result, setResult] = useState('')

  const handleGenerate = async () => {
    setStatus('generating')
    try {
      const ext = block.type === 'docx' ? 'docx' : block.type === 'xlsx' ? 'xlsx' : (block.type || 'bin')
      const baseTitle = (block.fileName || '').replace(/\.[^.]+$/, '').trim() || 'AI生成文件'
      const newFileName = buildFileName(baseTitle, ext)
      const res = await api<{ ok: boolean; fileName?: string; error?: string }>('/api/files/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...block, fileName: newFileName }),
      })
      if (res.ok) {
        setResult(`已生成: ${res.fileName}`)
        setStatus('done')
        onGenerated()
      } else {
        setResult(res.error || '生成失败')
        setStatus('error')
      }
    } catch (err: any) { setResult(err.message); setStatus('error') }
  }

  const ext = block.type === 'docx' ? 'W' : block.type === 'xlsx' ? 'X' : '?'
  const color = block.type === 'docx' ? 'blue' : 'green'

  return (
    <div className="my-1.5 p-2 bg-indigo-50 border border-indigo-200 rounded-lg text-xs">
      <div className="font-medium text-indigo-800 mb-1 flex items-center gap-1.5">
        <span className={`inline-flex items-center justify-center w-5 h-5 rounded text-white text-[10px] font-bold ${color === 'blue' ? 'bg-blue-600' : 'bg-green-600'}`}>{ext}</span>
        📄 生成文件: {block.fileName || '未命名'}
      </div>
      <div className="text-indigo-600 mb-2 truncate">
        {block.type === 'docx' && block.docxContent?.sections && `${block.docxContent.sections.length} 个内容块`}
        {block.type === 'xlsx' && block.xlsxContent?.sheets && `${block.xlsxContent.sheets.length} 个工作表`}
      </div>
      {status === 'idle' && (
        <button onClick={handleGenerate} className="px-3 py-1 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 transition text-xs font-medium">
          📄 生成文件
        </button>
      )}
      {status === 'generating' && <span className="text-indigo-600">正在生成...</span>}
      {status === 'done' && <span className="text-green-600">✅ {result}</span>}
      {status === 'error' && <span className="text-red-500">❌ {result}</span>}
    </div>
  )
}

function mergeAudioBuffers(buffers: Float32Array[]): Float32Array {
  const total = buffers.reduce((s, b) => s + b.length, 0)
  const out = new Float32Array(total)
  let offset = 0
  for (const b of buffers) { out.set(b, offset); offset += b.length }
  return out
}

function encodeWAV(samples: Float32Array, sampleRate: number): string {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buf)
  const ws = (off: number, str: string) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)) }
  ws(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); ws(8, 'WAVE')
  ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  ws(36, 'data'); view.setUint32(40, samples.length * 2, true)
  let off = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true); off += 2
  }
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

/* ─── Conversation storage helpers ─── */
function getConversationStorageKey(): string {
  try {
    const user = JSON.parse(localStorage.getItem('user') || '{}')
    const uid = user.uid || user.id || user.username || 'anonymous'
    return `oo_conversations:${uid}`
  } catch {
    return 'oo_conversations:anonymous'
  }
}

function loadConversations(): Conversation[] {
  try { return JSON.parse(localStorage.getItem(getConversationStorageKey()) || '[]') } catch { return [] }
}
function saveConversations(convs: Conversation[]) {
  localStorage.setItem(getConversationStorageKey(), JSON.stringify(convs))
}

function AiChat({ initialMessage, fileContext, onFileGenerated, onFileEdited, onActiveViewChange, onDingTalkLink, multiFileContexts, windowState, onWindowStateChange }: {
  initialMessage: string
  fileContext: FileContext | null
  onFileGenerated: () => void
  onFileEdited: () => void
  onActiveViewChange: (view: string) => void
  onDingTalkLink?: (url: string) => void
  multiFileContexts?: FileContext[]
  windowState?: 'sidebar' | 'fullscreen' | 'floating'
  onWindowStateChange?: (state: 'sidebar' | 'fullscreen' | 'floating') => void
}) {
  /* ─── Conversation management ─── */
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const saved = loadConversations()
    if (saved.length > 0) return saved
    return [createConversation(null)]
  })
  const [activeConvId, setActiveConvId] = useState<string>(() => {
    const saved = loadConversations()
    return saved.length > 0 ? saved[0].id : createConversation(null).id
  })
  const [showHistory, setShowHistory] = useState(false)

  /* ─── Messages for active conversation ─── */
  const [messages, setMessages] = useState<RichMessage[]>(() => {
    const saved = loadConversations()
    return saved.length > 0 ? (saved[0].messages as RichMessage[]) : []
  })

  /* ─── Streaming block accumulation ─── */
  const streamBlocksRef = useRef<MessageBlock[]>([]) // blocks accumulated so far
  const thinkingStartRef = useRef<number>(0)
  const thinkingContentRef = useRef<string>('')
  const activeThinkingRef = useRef<boolean>(false)
  const toolCallStartRef = useRef<number>(0)
  const activeToolNameRef = useRef<string>('') 
  const sseEventsRef = useRef<SSEEvent[]>([])

  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [plugins, setPlugins] = useState<PluginMeta[]>([])
  const [activePlugin, setActivePlugin] = useState('')
  const [showPluginPicker, setShowPluginPicker] = useState(false)
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [activeAgentId, setActiveAgentId] = useState<number | null>(() => {
    const saved = localStorage.getItem('oo_active_agent_id')
    return saved ? Number(saved) : null
  })
  const [showAgentPicker, setShowAgentPicker] = useState(false)
  const [agentConvId, setAgentConvId] = useState<number | undefined>()
  const [historyLoading, setHistoryLoading] = useState(false)
  const [saving, setSaving] = useState<number | null>(null)
  const [pdfConverting, setPdfConverting] = useState<number | null>(null)
  const [images, setImages] = useState<{ file: File; preview: string }[]>([])
  const [activeAgentModel, setActiveAgentModel] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<{ name: string; format: string; url: string; mimeType: string; uploading?: boolean }[]>([])
  const [requestStartTime, setRequestStartTime] = useState<number | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<'ok' | 'slow' | 'timeout'>('ok')
  const [streamingSeconds, setStreamingSeconds] = useState(0)
  const [streamingStatus, setStreamingStatus] = useState('')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [recording, setRecording] = useState(false)
  const [asrLoading, setAsrLoading] = useState(false)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null)
  const audioChunksRef = useRef<Float32Array[]>([])
  const streamBuf = useRef('')
  const displayBuf = useRef('')
  const typewriterTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const processedInit = useRef('')
  const abortRef = useRef<AbortController | null>(null)
  const composingRef = useRef(false)
  const isInitialLoad = useRef(true)
  const timeoutIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const agentRequestIdRef = useRef<string | null>(null)

  /* ─── Wiki Knowledge Enhancement ─── */
  const [wikiEnhanced, setWikiEnhanced] = useState(false)

  /* ─── Phase 10: Enhanced UI state ─── */
  const [compactEvent, setCompactEvent] = useState<CompactEvent | null>(null)
  const [slashVisible, setSlashVisible] = useState(false)

  /* ─── Phase 11: Bridge WebSocket for multi-agent coordination ─── */
  const { coordSession, clearCoordSession } = useBridgeWebSocket({
    wsUrl: 'ws://localhost:5715/ws',
    channels: ['global'],
    enabled: !!activeAgentId,
  })

  const handleSlashCommand = useCallback(async (text: string) => {
    if (!text.startsWith('/')) return false
    const cmd = text.trim()
    if (!cmd.includes(' ') && cmd.length < 3) return false
    try {
      const result = await executeCommand(cmd, activeAgentId || undefined, agentConvId)
      if (result.injectAsSystem) {
        setMessages(prev => [...prev, { role: 'assistant', content: result.content } as RichMessage])
      } else {
        setMessages(prev => [...prev, { role: 'assistant', content: result.content } as RichMessage])
      }
      if (cmd.startsWith('/compact') && result.success && result.data) {
        setCompactEvent({
          id: Date.now().toString(),
          summarizedMessageCount: result.data.summarizedMessageCount || 0,
          keptMessageCount: result.data.keptMessageCount || 0,
          preCompactTokens: result.data.preCompactTokens || 0,
          postCompactTokens: result.data.postCompactTokens || 0,
          summary: result.data.summary,
          timestamp: Date.now(),
        })
      }
      return true
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `❌ 命令执行失败: ${err.message}` } as RichMessage])
      return true
    }
  }, [activeAgentId, agentConvId])

  const addImages = (files: FileList | File[]) => {
    if (!modelSupportsVision(activeAgentModel)) {
      ArcoMessage.warning('当前模型不支持图片处理')
      return
    }
    const newImgs = Array.from(files)
      .filter(f => f.type.startsWith('image/'))
      .slice(0, 5 - images.length)
      .map(f => ({ file: f, preview: URL.createObjectURL(f) }))
    if (newImgs.length) setImages(prev => [...prev, ...newImgs].slice(0, 5))
  }

  const removeImage = (idx: number) => {
    setImages(prev => { URL.revokeObjectURL(prev[idx].preview); return prev.filter((_, i) => i !== idx) })
  }

  const removeAttachment = (idx: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== idx))
  }

  const triggerChatUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const arr = Array.from(input.files)
      console.log(`[AiChat] Uploading ${arr.length} files to COS`)

      // 图片文件仍走 addImages（用于AI视觉识别）
      const imageFiles = arr.filter(f => f.type.startsWith('image/'))
      if (imageFiles.length > 0) addImages(imageFiles)

      // 所有文件都上传到 COS
      for (const file of arr) {
        const ext = file.name.split('.').pop()?.toLowerCase() || ''
        const placeholder = { name: file.name, format: ext, url: '', mimeType: file.type, uploading: true }
        setAttachments(prev => [...prev, placeholder])
        try {
          const result = await cosUpload(file, { space: 'personal' })
          console.log(`[AiChat] 已上传: ${result.name} -> ${result.url}`)
          setAttachments(prev => prev.map(a =>
            a.name === file.name && a.uploading
              ? { name: result.name, format: ext, url: result.url, mimeType: result.mimeType, uploading: false }
              : a
          ))
        } catch (err: any) {
          console.error('[AiChat] COS上传失败:', err.message)
          setAttachments(prev => prev.filter(a => !(a.name === file.name && a.uploading)))
        }
      }
    }
    input.click()
  }

  /* ─── Conversation management helpers ─── */
  const switchConversation = useCallback((id: string) => {
    // Save current messages to active conversation
    setConversations(prev => {
      const updated = prev.map(c => c.id === activeConvId ? { ...c, messages, updatedAt: Date.now() } : c)
      saveConversations(updated)
      return updated
    })
    setActiveConvId(id)
    const target = conversations.find(c => c.id === id)
    setMessages((target?.messages || []) as RichMessage[])
    setAgentConvId(undefined)
    requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'instant' }))
  }, [activeConvId, conversations, messages])

  const newConversation = useCallback(() => {
    // Save current messages first
    setConversations(prev => {
      const updated = prev.map(c => c.id === activeConvId ? { ...c, messages, updatedAt: Date.now() } : c)
      const agentName = agents.find(a => a.id === activeAgentId)?.name
      const newConv = createConversation(activeAgentId, agentName)
      const withNew = [...updated, newConv]
      saveConversations(withNew)
      return withNew
    })
    setConversations(prev => {
      const last = prev[prev.length - 1]
      setActiveConvId(last.id)
      setMessages([])
      setAgentConvId(undefined)
      return prev
    })
  }, [activeConvId, messages, agents, activeAgentId])

  const closeConversation = useCallback((id: string) => {
    setConversations(prev => {
      if (prev.length <= 1) return prev
      const updated = prev.filter(c => c.id !== id)
      saveConversations(updated)
      if (id === activeConvId) {
        const newActive = updated[updated.length - 1]
        setActiveConvId(newActive.id)
        setMessages((newActive.messages || []) as RichMessage[])
        setAgentConvId(undefined)
      }
      return updated
    })
  }, [activeConvId])

  const deleteHistoryConversation = useCallback((id: string) => {
    setConversations(prev => {
      const updated = prev.filter(c => c.id !== id)
      if (updated.length === 0) {
        const fresh = createConversation(null)
        saveConversations([fresh])
        setActiveConvId(fresh.id)
        setMessages([])
        return [fresh]
      }
      saveConversations(updated)
      if (id === activeConvId) {
        const newActive = updated[updated.length - 1]
        setActiveConvId(newActive.id)
        setMessages((newActive.messages || []) as RichMessage[])
      }
      return updated
    })
  }, [activeConvId])

  // Auto-save messages to current conversation when they change
  useEffect(() => {
    if (isInitialLoad.current) return
    setConversations(prev => {
      const updated = prev.map(c => {
        if (c.id !== activeConvId) return c
        // Auto-set title from first user message
        const firstUser = messages.find(m => m.role === 'user')
        const title = firstUser ? firstUser.content.slice(0, 20) || '新对话' : c.title
        return { ...c, messages, title, updatedAt: Date.now() }
      })
      saveConversations(updated)
      return updated
    })
  }, [messages])

  useEffect(() => {
    api<{ plugins: PluginMeta[] }>('/api/plugins').then(d => setPlugins(d.plugins)).catch(() => {})
    // Load agents from Agent API
    fetchAgents().then(list => {
        setAgents(list)
        // 恢复保存的智能体选择，验证该智能体仍然存在
        const savedId = localStorage.getItem('oo_active_agent_id')
        if (savedId) {
          const id = Number(savedId)
          if (list.find(a => a.id === id)) {
            setActiveAgentId(id)
          } else {
            localStorage.removeItem('oo_active_agent_id')
            setActiveAgentId(null)
          }
        }
        isInitialLoad.current = false
      }).catch(() => { isInitialLoad.current = false })
    return () => { if (typewriterTimer.current) clearInterval(typewriterTimer.current) }
  }, [])

  // streaming 等待首个 token 时，每秒计数，驱动动态进度文字
  useEffect(() => {
    if (!streaming) { setStreamingSeconds(0); return }
    const id = setInterval(() => setStreamingSeconds(s => s + 1), 1000)
    return () => clearInterval(id)
  }, [streaming])

  // 从AI Agent平台加载指定智能体的最近对话历史
  const loadAgentHistory = async (agentId: number) => {
    setHistoryLoading(true)
    try {
      const data = await fetchAgentConversations(agentId, 1)
      if (data.records && data.records.length > 0) {
        const latestConv = data.records[0]
        const detail = await fetchConversationDetail(latestConv.id)
        if (detail?.messages?.length) {
          // 将AI Agent平台的历史消息转换为本地消息格式
          const historyMsgs: RichMessage[] = detail.messages
            .filter((m: any) => m.role !== 'system')
            .map((m: any) => {
              let content = m.content
              if (m.role === 'user' && typeof content === 'string' && content.includes('\n\n---\n\n')) {
                content = content.split('\n\n---\n\n').slice(-1)[0]
              }
              return { role: m.role, content }
            })
          if (historyMsgs.length > 0) {
            setMessages(historyMsgs)
            setAgentConvId(latestConv.id)
            requestAnimationFrame(() => {
              messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
            })
          }
        }
      }
    } catch (err) {
      console.warn('[Agent History] 加载历史对话失败:', err)
    } finally {
      setHistoryLoading(false)
    }
  }

  // 切换智能体时检测模型是否支持视觉
  useEffect(() => {
    if (!activeAgentId) {
      setActiveAgentModel(null)
      return
    }
    fetchAgentDetail(activeAgentId).then((detail: any) => {
      let modelName: string | null = null
      if (detail?.ai_config) {
        try { modelName = JSON.parse(detail.ai_config)?.model || null } catch {}
      }
      if (!modelName && detail?.aiConfig) {
        try { modelName = JSON.parse(detail.aiConfig)?.model || null } catch {}
      }
      if (!modelName) modelName = detail?.model || null
      setActiveAgentModel(modelName)
    }).catch(() => setActiveAgentModel(null))
  }, [activeAgentId])

  // 智能体选择变更时保存到localStorage和后台
  useEffect(() => {
    if (activeAgentId) {
      localStorage.setItem('oo_active_agent_id', String(activeAgentId))
      api('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'preference', key: 'selected_agent_id', value: String(activeAgentId) }),
      }).catch(() => {})
    } else {
      localStorage.removeItem('oo_active_agent_id')
    }
  }, [activeAgentId])

  useEffect(() => {
    if (isInitialLoad.current) return
    messagesEndRef.current?.scrollIntoView({ behavior: streaming ? 'instant' : 'smooth' })
  }, [messages, streaming])

  useEffect(() => {
    if (initialMessage && initialMessage !== processedInit.current) {
      processedInit.current = initialMessage
      doSend(initialMessage)
    }
  }, [initialMessage])

  const doSend = useCallback(async (text: string, options?: { appendToLastAssistant?: boolean }) => {
    if ((!text.trim() && images.length === 0 && attachments.length === 0) || streaming) return
    // 等待附件上传完成
    if (attachments.some(a => a.uploading)) return

    // Slash command interception
    if (text.trim().startsWith('/') && images.length === 0 && attachments.length === 0) {
      setMessages(prev => [...prev, { role: 'user', content: text } as RichMessage])
      setInput('')
      const handled = await handleSlashCommand(text)
      if (handled) return
    }

    // 检查是否选择了智能体
    if (!activeAgentId) {
      setMessages(prev => [...prev, 
        { role: 'user', content: text }, 
        { role: 'assistant', content: '⚠️ 请先选择一个智能体才能开始对话。\n\n点击右上角的「🤖 智能体选择」按钮选择一个智能体。' }
      ])
      setInput('')
      setImages([])
      setAttachments([])
      return
    }

    // Detect DingTalk document links
    const dtLinkMatch = text.match(/https?:\/\/alidocs\.dingtalk\.com\/[^\s]+/)
    if (dtLinkMatch && onDingTalkLink) {
      onDingTalkLink(dtLinkMatch[0])
      if (text.trim() === dtLinkMatch[0]) {
        setInput('')
        setMessages(prev => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '📄 已在左侧面板打开钉钉文档预览。\n\n点击预览面板顶部的「发送到AI」按钮可将文档信息发送到对话中进行AI处理。' }])
        return
      }
    }

    setInput('')
    const currentImages = [...images]
    const currentAttachments = [...attachments]
    setImages([])
    setAttachments([])

    // 将附件信息拼接到消息文本
    let fullText = text
    if (currentAttachments.length > 0) {
      const fileList = currentAttachments
        .filter(a => a.url)
        .map(a => `📎 ${a.name} (${a.format}) ${a.url}`)
        .join('\n')
      if (fileList) fullText = fullText ? `${fullText}\n\n附件:\n${fileList}` : `附件:\n${fileList}`
    }

    const appendToLastAssistant = !!options?.appendToLastAssistant
    const baseAssistantContent = appendToLastAssistant && messages[messages.length - 1]?.role === 'assistant'
      ? messages[messages.length - 1].content
      : ''
    const imgPreviews = currentImages.map(img => img.preview)
    if (!appendToLastAssistant) {
      setMessages(prev => [...prev, { role: 'user', content: fullText, images: imgPreviews }])
    }
    setStreaming(true)
    streamBuf.current = ''
    if (appendToLastAssistant) {
      setMessages(prev => {
        const u = [...prev]
        const idx = u.length - 1
        if (u[idx]?.role === 'assistant') {
          u[idx] = { ...u[idx], truncated: false, interrupted: false, usage: undefined }
        } else {
          u.push({ role: 'assistant', content: '' } as RichMessage)
        }
        return u
      })
    } else {
      setMessages(prev => [...prev, { role: 'assistant', content: '' }])
    }

    // Convert images to base64
    let imageData: { type: string; data: string }[] = []
    if (currentImages.length > 0) {
      imageData = await Promise.all(currentImages.map(async (img) => {
        const buf = await img.file.arrayBuffer()
        const base64 = btoa(new Uint8Array(buf).reduce((s, b) => s + String.fromCharCode(b), ''))
        return { type: img.file.type, data: base64 }
      }))
    }

    const fc = fileContext ? {
      name: fileContext.name, type: fileContext.type, content: fileContext.content,
      sheets: fileContext.sheets, slides: fileContext.slides, activeView: fileContext.activeView,
      cosUrl: fileContext.cosUrl, path: fileContext.path, space: fileContext.space,
    } : undefined

    const controller = new AbortController()
    abortRef.current = controller
    setRequestStartTime(Date.now())
    setConnectionStatus('ok')
    const finishReasonRef = { current: '' }
    const usageRef = { current: undefined as RichMessage['usage'] | undefined }
    // Reset streaming block accumulators
    streamBlocksRef.current = []
    activeThinkingRef.current = false
    thinkingContentRef.current = ''
    thinkingStartRef.current = 0
    activeToolNameRef.current = ''
    toolCallStartRef.current = 0
    
    // 超时检测（延长到60秒，文件生成需要更长时间）
    const startTime = Date.now()
    if (timeoutIntervalRef.current) {
      clearInterval(timeoutIntervalRef.current)
    }
    timeoutIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startTime
      if (elapsed > 10000 && elapsed < 60000) {
        setConnectionStatus('slow')  // 10秒后显示"连接较慢"
      } else if (elapsed >= 60000) {
        setConnectionStatus('timeout')  // 60秒后显示"连接超时"
      }
    }, 1000)

    // Typewriter effect: buffer incoming chunks, render char-by-char (also updates blocks)
    const updateLastMessage = (cur: string) => {
      setMessages(prev => {
        const u = [...prev]
        const preBlocks = streamBlocksRef.current
        const textBlock: MessageBlock = { type: 'text', content: cur }
        const idx = u.length - 1
        const mergedContent = appendToLastAssistant ? `${baseAssistantContent}${cur}` : cur
        u[u.length - 1] = {
          ...u[u.length - 1],
          content: mergedContent,
          blocks: preBlocks.length > 0 ? [...preBlocks, textBlock] : undefined,
        }
        return u
      })
    }
    const startTypewriter = () => {
      if (typewriterTimer.current) clearInterval(typewriterTimer.current)
      typewriterTimer.current = setInterval(() => {
        const full = streamBuf.current
        const shown = displayBuf.current
        if (shown.length < full.length) {
          const lag = full.length - shown.length
          const step = Math.min(Math.max(3, Math.floor(lag / 5)), 120)
          displayBuf.current = full.slice(0, shown.length + step)
          updateLastMessage(displayBuf.current)
        }
      }, 16)
    }
    const stopTypewriter = () => {
      if (typewriterTimer.current) { clearInterval(typewriterTimer.current); typewriterTimer.current = null }
      displayBuf.current = streamBuf.current
      updateLastMessage(streamBuf.current)
    }
    displayBuf.current = ''
    startTypewriter()

    // Use Agent API for chat (streaming)
    try {
      // 清空上次的requestId
      agentRequestIdRef.current = null
      
      // 获取当前时间并格式化
      const now = new Date()
      const year = now.getFullYear()
      const month = now.getMonth() + 1
      const day = now.getDate()
      const currentDate = `${year}年${month}月${day}日`
      
      // 如果文件内容未加载（后端之前可能宕机），按需重试
      if (fc && !fc.content && (fc.cosUrl || fc.path)) {
        try {
          const isOffice = ['doc','docx','xls','xlsx','ppt','pptx','pdf'].includes(fc.type)
          const q = fc.cosUrl
            ? `?cosUrl=${encodeURIComponent(fc.cosUrl)}`
            : `?space=${fc.space || 'personal'}&path=${encodeURIComponent(fc.path)}`
          const endpoint = isOffice ? `/api/files/structured-content${q}` : `/api/files/content${q}`
          const d = await api<{ text?: string }>(endpoint)
          if (d?.text) fc.content = d.text
        } catch { /* silent: if backend still down, proceed without content */ }
      }

      // 传递文件生成系统提示词和当前时间给智能体
      let systemPromptWithTime = `${FILE_GENERATION_PROMPT}\n\n【重要】当前真实日期：${currentDate}（${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}）\n请在生成公文时使用这个日期作为发文日期和印章日期，不要使用你训练数据中的日期。`
      // 将文件内容注入 systemPrompt，避免暴露在用户消息气泡中
      if (multiFileContexts && multiFileContexts.length > 1) {
        systemPromptWithTime += `\n\n---\n【多文件参考模式：共 ${multiFileContexts.length} 个文件】`
        for (const mfc of multiFileContexts) {
          if (mfc.content) {
            const preview = mfc.content.length > 3000 ? mfc.content.slice(0, 3000) + '\n...（截断）' : mfc.content
            systemPromptWithTime += `\n\n【文件：${mfc.name}】\n${preview}`
          } else {
            systemPromptWithTime += `\n\n【文件：${mfc.name}】（内容未加载）`
          }
        }
        systemPromptWithTime += `\n---`
      } else if (fc?.content) {
        const preview = fc.content.length > 6000 ? fc.content.slice(0, 6000) + '\n...（内容过长已截断）' : fc.content
        systemPromptWithTime += `\n\n---\n【当前参考文件：${fc.name}】\n${preview}\n---`
      }
      
      // Wiki knowledge base enhancement: search wiki pages and inject context
      if (wikiEnhanced) {
        try {
          const wikiSearches = await Promise.allSettled([
            searchKnowledge(text.trim(), 'user', 5),
            searchKnowledge(text.trim(), 'project', 5),
          ])
          const wikiResults = wikiSearches.flatMap((result, index) => {
            if (result.status !== 'fulfilled') return []
            const scopeLabel = index === 0 ? '个人知识库' : '项目知识库'
            return (result.value.results || []).map(item => ({ ...item, scopeLabel }))
          })
          const uniqueResults = Array.from(
            new Map(wikiResults.map(item => [`${item.scopeLabel}:${item.path}`, item])).values(),
          ).sort((a, b) => b.score - a.score).slice(0, 5)
          if (uniqueResults.length > 0) {
            systemPromptWithTime += `

---
【知识库增强参考（共 ${uniqueResults.length} 条匹配，来自个人/项目知识库）】`
            for (const r of uniqueResults) {
              const snippet = (r.snippet || '').slice(0, 800)
              systemPromptWithTime += `

📄 [${r.scopeLabel}] ${r.title || r.path}
${snippet}`
            }
            systemPromptWithTime += `
---`
          }
        } catch { /* silent: wiki search failure should not block chat */ }
      }

      const fileOpts = fc ? { fileExt: fc.type, fileName: fc.name } : undefined
      const response = await chatWithAgentStream(
        activeAgentId, 
        fullText, 
        agentConvId, 
        controller.signal,
        systemPromptWithTime,
        fileOpts
      )
      if (!response.ok) {
        const errData = await response.text()
        throw new Error(`智能体调用失败 (${response.status}): ${errData}`)
      }
      // Parse conversationId from x-conversation-id header if available
      const convHeader = response.headers.get('x-conversation-id')
      if (convHeader) setAgentConvId(Number(convHeader))

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n')
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const payload = line.slice(6)
              if (payload === '[DONE]') continue
              try {
                const json = JSON.parse(payload)
                // 提取requestId
                if (json.requestId && !agentRequestIdRef.current) {
                  agentRequestIdRef.current = json.requestId
                  console.log('[Agent Chat] 接收到requestId:', json.requestId)
                }
                // ── AI Agent 自定义格式（优先处理）──
                if (json.type === 'content' && json.content) {
                  // 流式文本内容 – finalize any active thinking/tool-call block first
                  if (activeThinkingRef.current) {
                    activeThinkingRef.current = false
                    const dur = Math.round((Date.now() - thinkingStartRef.current) / 1000)
                    const thinkBlock: MessageBlock = { type: 'thinking', content: thinkingContentRef.current, duration: dur }
                    streamBlocksRef.current = [...streamBlocksRef.current, thinkBlock]
                    thinkingContentRef.current = ''
                  }
                  if (activeToolNameRef.current) {
                    const dur = parseFloat(((Date.now() - toolCallStartRef.current) / 1000).toFixed(1))
                    streamBlocksRef.current = streamBlocksRef.current.map((b, idx) =>
                      idx === streamBlocksRef.current.length - 1 && b.type === 'tool_call' && b.status === 'running'
                        ? { ...b, status: 'done' as const, duration: dur }
                        : b
                    )
                    activeToolNameRef.current = ''
                  }
                  streamBuf.current += json.content
                  if (displayBuf.current.length === 0) startTypewriter()
                  setStreamingStatus('')
                } else if (json.type === 'progress' && json.text) {
                  const progressText = json.text
                  setStreamingStatus(progressText)
                  if (progressText.startsWith('🧠') || progressText.includes('推理')) {
                    // Thinking block
                    if (!activeThinkingRef.current) {
                      activeThinkingRef.current = true
                      thinkingStartRef.current = Date.now()
                      thinkingContentRef.current = progressText.replace(/^🧠\s*/, '').replace('推理中...', '')
                    } else {
                      thinkingContentRef.current += progressText
                    }
                  } else if (progressText.startsWith('🔧')) {
                    // Finalize any active thinking block
                    if (activeThinkingRef.current) {
                      activeThinkingRef.current = false
                      const dur = Math.round((Date.now() - thinkingStartRef.current) / 1000)
                      const thinkBlock: MessageBlock = { type: 'thinking', content: thinkingContentRef.current, duration: dur }
                      streamBlocksRef.current = [...streamBlocksRef.current, thinkBlock]
                      thinkingContentRef.current = ''
                    }
                    // Finalize previous tool call if still running
                    if (activeToolNameRef.current) {
                      const dur = parseFloat(((Date.now() - toolCallStartRef.current) / 1000).toFixed(1))
                      streamBlocksRef.current = streamBlocksRef.current.map((b, idx) =>
                        idx === streamBlocksRef.current.length - 1 && b.type === 'tool_call' && b.status === 'running'
                          ? { ...b, status: 'done' as const, duration: dur }
                          : b
                      )
                    }
                    // Add new running tool call block
                    const toolName = progressText.replace(/^🔧\s*/, '').replace('正在调用：', '').replace(/\s*(开始执行|执行中|调用中|正在执行)[.。…]*$/i, '').trim() || '工具'
                    activeToolNameRef.current = toolName
                    toolCallStartRef.current = Date.now()
                    const toolBlock: MessageBlock = { type: 'tool_call', name: toolName, status: 'running' }
                    streamBlocksRef.current = [...streamBlocksRef.current, toolBlock]
                    // Immediately update message blocks (tools show before text)
                    setMessages(prev => {
                      const u = [...prev]
                      u[u.length - 1] = { ...u[u.length - 1], blocks: [...streamBlocksRef.current] }
                      return u
                    })
                  }
                } else if (json.type === 'error' && json.error) {
                  // AI Agent 返回错误
                  const errMsg = typeof json.error === 'string' ? json.error : JSON.stringify(json.error)
                  console.error('[Agent Chat] Agent error event:', errMsg)
                  streamBuf.current = `⚠️ ${errMsg}`
                  startTypewriter()
                } else if (json.type === 'conversationId' && json.conversationId && !agentConvId) {
                  // 会话 ID（备用，通常已从 header 获取）
                  setAgentConvId(json.conversationId)
                } else if (json.type === 'done') {
                  // 结束事件 — 仄做日志，实际结束由 reader done 触发
                  console.log('[Agent Chat] Stream done, conversationId:', json.conversationId)
                  if (json.finish_reason) finishReasonRef.current = json.finish_reason
                  if (json.usage) usageRef.current = json.usage
                } else if (json.type === 'voice_text') {
                  // 语音文本事件 - 忽略
                } else {
                  // ── OpenAI 兼容格式（fallback）──
                  const delta = json.choices?.[0]?.delta?.content
                  const toolCalls = json.choices?.[0]?.delta?.tool_calls
                  const reasoning = json.choices?.[0]?.delta?.reasoning_content
                  const fr = json.choices?.[0]?.finish_reason
                  if (fr) finishReasonRef.current = fr
                  if (json.usage) usageRef.current = json.usage
                  if (delta) {
                    streamBuf.current += delta
                    if (displayBuf.current.length === 0) startTypewriter()
                  } else if (reasoning) {
                    setStreamingStatus('🧠 推理中...')
                    if (!activeThinkingRef.current) {
                      activeThinkingRef.current = true
                      thinkingStartRef.current = Date.now()
                      thinkingContentRef.current = reasoning
                    } else {
                      thinkingContentRef.current += reasoning
                    }
                  } else if (toolCalls) {
                    const toolName = toolCalls[0]?.function?.name || toolCalls[0]?.name || '工具'
                    if (toolName) {
                      setStreamingStatus(`🔧 正在调用：${toolName}`)
                      if (activeThinkingRef.current) {
                        activeThinkingRef.current = false
                        const dur = Math.round((Date.now() - thinkingStartRef.current) / 1000)
                        const thinkBlock: MessageBlock = { type: 'thinking', content: thinkingContentRef.current, duration: dur }
                        streamBlocksRef.current = [...streamBlocksRef.current, thinkBlock]
                        thinkingContentRef.current = ''
                      }
                      if (activeToolNameRef.current) {
                        const dur = parseFloat(((Date.now() - toolCallStartRef.current) / 1000).toFixed(1))
                        streamBlocksRef.current = streamBlocksRef.current.map((b, idx) =>
                          idx === streamBlocksRef.current.length - 1 && b.type === 'tool_call' && b.status === 'running'
                            ? { ...b, status: 'done' as const, duration: dur }
                            : b
                        )
                      }
                      activeToolNameRef.current = toolName
                      toolCallStartRef.current = Date.now()
                      const toolBlock: MessageBlock = { type: 'tool_call', name: toolName, status: 'running' }
                      streamBlocksRef.current = [...streamBlocksRef.current, toolBlock]
                      setMessages(prev => {
                        const u = [...prev]
                        u[u.length - 1] = { ...u[u.length - 1], blocks: [...streamBlocksRef.current] }
                        return u
                      })
                    }
                  } else if (!json.choices && (json.error || json.message || json.msg)) {
                    const errMsg = json.error?.message || json.error || json.message || json.msg || '未知错误'
                    console.error('[Agent Chat] SSE 错误事件:', errMsg)
                    streamBuf.current = `⚠️ 大模型调用失败：${errMsg}`
                    startTypewriter()
                  }
                }
              } catch {
                // not JSON, raw text
                streamBuf.current += payload
                if (displayBuf.current.length === 0) startTypewriter()
              }
            }
          }
        }
      }
      stopTypewriter()
      // 若流结束但未收到任何内容，显示兜底错误提示
      if (!streamBuf.current) {
        setMessages(prev => {
          const u = [...prev]
          if (u[u.length - 1]?.role === 'assistant') {
            u[u.length - 1] = { role: 'assistant', content: '⚠️ 大模型连接失败：未收到响应内容，请检查智能体 API 配置或稍后重试。' }
          }
          return u
        })
      }
      // Finalize any hanging thinking/tool-call blocks
      if (activeThinkingRef.current) {
        activeThinkingRef.current = false
        const dur = Math.round((Date.now() - thinkingStartRef.current) / 1000)
        const thinkBlock: MessageBlock = { type: 'thinking', content: thinkingContentRef.current, duration: dur }
        streamBlocksRef.current = [...streamBlocksRef.current, thinkBlock]
        thinkingContentRef.current = ''
      }
      if (activeToolNameRef.current || streamBlocksRef.current.some(b => b.type === 'tool_call' && b.status === 'running')) {
        const dur = parseFloat(((Date.now() - toolCallStartRef.current) / 1000).toFixed(1))
        streamBlocksRef.current = streamBlocksRef.current.map(b =>
          b.type === 'tool_call' && b.status === 'running'
            ? { ...b, status: 'done' as const, duration: dur }
            : b
        )
        activeToolNameRef.current = ''
      }
      const finalRawContent = appendToLastAssistant ? `${baseAssistantContent}${streamBuf.current}` : streamBuf.current
      const textBlocks = finalRawContent ? parseMessageBlocks(finalRawContent, []) : []
      const preBlocks = streamBlocksRef.current
      const allBlocks = preBlocks.length > 0 || textBlocks.some(b => b.type === 'file')
        ? [...preBlocks, ...textBlocks]
        : undefined
      if (allBlocks || finalRawContent) {
        setMessages(prev => {
          const u = [...prev]
          if (u[u.length - 1]?.role === 'assistant') {
            u[u.length - 1] = { ...u[u.length - 1], content: finalRawContent || u[u.length - 1].content, blocks: allBlocks }
          }
          return u
        })
      }
      // 检测输出截断
      // 方式1: finish_reason=length 表示达到max_tokens上限
      // 方式2: 内容中有 FILE_CONTENT_START 但没有 FILE_CONTENT_END（内容级截断检测）
      const contentTruncated = (() => {
        if (finishReasonRef.current === 'length') return true
        const buf = finalRawContent
        if (!buf) return false
        const hasStart = /<!--\s*FILE_CONTENT_START\s*-->/i.test(buf) || /\[FILE_CONTENT_START\]/i.test(buf)
        const hasEnd = /<!--\s*FILE_CONTENT_END\s*-->/i.test(buf) || /\[FILE_CONTENT_END\]/i.test(buf)
        if (hasStart && !hasEnd) return true
        const hasHtmlOpen = /<html[\s>]/i.test(buf)
        const hasHtmlClose = /<\/html>/i.test(buf)
        if (hasHtmlOpen && !hasHtmlClose) return true
        return false
      })()
      if (contentTruncated) {
        setMessages(prev => {
          const u = [...prev]
          if (u[u.length - 1]?.role === 'assistant') {
            u[u.length - 1] = { ...u[u.length - 1], truncated: true, usage: usageRef.current }
          }
          return u
        })
      }
      setStreaming(false)
      setStreamingStatus('')
      abortRef.current = null
      setRequestStartTime(null)
      setConnectionStatus('ok')
      // 同步Agent消息到OpenOffice chat_history（保持两边数据一致）
      const finalContent = finalRawContent
      if (text && finalContent && !appendToLastAssistant) {
        api('/api/chat/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userMessage: text, assistantMessage: finalContent, plugin: `agent:${activeAgentId}` }),
        }).catch(() => {})
      }
      // 重置对话ID，使下一条消息创建新的对话记录（每个请求独立显示在调用记录中）
      setAgentConvId(undefined)
      // 清理超时检测定时器
      if (timeoutIntervalRef.current) {
        clearInterval(timeoutIntervalRef.current)
        timeoutIntervalRef.current = null
      }
    } catch (err: any) {
      stopTypewriter()
      // 清理超时检测定时器
      if (timeoutIntervalRef.current) {
        clearInterval(timeoutIntervalRef.current)
        timeoutIntervalRef.current = null
      }
      if (err.name === 'AbortError') {
        const partialContent = streamBuf.current || displayBuf.current
        const mergedPartialContent = appendToLastAssistant ? `${baseAssistantContent}${partialContent}` : partialContent
        setMessages(prev => {
          const u = [...prev]
          if (u[u.length - 1]?.role === 'assistant') {
            u[u.length - 1] = {
              ...u[u.length - 1],
              content: mergedPartialContent || u[u.length - 1].content || '_(已停止生成)_',
              interrupted: true,
              truncated: true,
            }
          }
          return u
        })
      } else {
        const partialContent = streamBuf.current || displayBuf.current
        const mergedPartialContent = appendToLastAssistant ? `${baseAssistantContent}${partialContent}` : partialContent
        setMessages(prev => {
          const u = [...prev]
          if (mergedPartialContent && u[u.length - 1]?.role === 'assistant') {
            u[u.length - 1] = {
              ...u[u.length - 1],
              content: mergedPartialContent,
              interrupted: true,
              truncated: true,
            }
          } else {
            u[u.length - 1] = { role: 'assistant', content: `⚠️ 智能体调用失败: ${err.message}\n\n请检查网络连接或稍后重试。` }
          }
          return u
        })
      }
      abortRef.current = null
      setStreaming(false)
      setRequestStartTime(null)
      setConnectionStatus('ok')
    }
  }, [streaming, activePlugin, activeAgentId, agentConvId, messages, fileContext, multiFileContexts, wikiEnhanced])

  // 文件生成处理函数
  const handleFileGeneration = async (userPrompt: string, fileType: 'word' | 'excel' | 'pdf' | 'html', aiResponse: string) => {
    try {
      // 添加状态消息
      const fileTypeName = fileType === 'word' ? 'Word文档' : fileType === 'excel' ? 'Excel表格' : fileType === 'html' ? 'HTML网页' : 'PDF文件'
      setMessages(prev => [
        ...prev,
        { role: 'assistant', content: `⚙️ **正在生成${fileTypeName}...**\n\n这可能需要几秒钟，请稍候...` }
      ])

      // 构建上下文
      const context = messages.slice(-3).map(m => `${m.role === 'user' ? '用户' : 'AI'}: ${m.content}`).join('\n\n')
      
      const response = await fetch(`${BASE}/api/ai/generate-file`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`,
        },
        body: JSON.stringify({
          prompt: userPrompt,
          fileType,
          context: context || undefined,
        }),
      })

      if (!response.ok) {
        const err = await response.json()
        throw new Error(err.error || '文件生成失败')
      }

      const result = await response.json()
      
      if (!result.success || !result.fileBase64) {
        throw new Error('文件生成失败')
      }

      // 更新消息：生成成功
      setMessages(prev => {
        const u = [...prev]
        u[u.length - 1] = {
          role: 'assistant',
          content: `✅ **文件生成完成！**\n\n📄 文件名：${result.fileName}\n📦 大小：${(result.size / 1024).toFixed(2)} KB\n\n点击下方按钮保存文件：`,
          fileData: result  // 附加文件数据
        }
        return u
      })

      // 自动触发下载
      setTimeout(() => {
        downloadFile(result.fileBase64, result.fileName, fileType)
      }, 500)

    } catch (err: any) {
      console.error('[File Generation] Error:', err)
      setMessages(prev => [
        ...prev.slice(0, -1),
        { role: 'assistant', content: `❌ **文件生成失败**\n\n错误信息：${err.message}\n\n请检查网络连接或稍后重试。` }
      ])
    }
  }

  // 下载文件函数
  const downloadFile = useCallback((base64: string, fileName: string, fileType: string) => {
    try {
      console.log('[Download] 开始下载:', { fileName, fileType, base64Length: base64?.length })
      
      if (!base64 || !fileName) {
        throw new Error('缺少必要参数：base64或fileName')
      }

      const mimeTypes: Record<string, string> = {
        word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        excel: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        pdf: 'application/pdf',
        html: 'text/html',
      }

      const byteCharacters = atob(base64)
      const byteNumbers = new Array(byteCharacters.length)
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i)
      }
      const byteArray = new Uint8Array(byteNumbers)
      const blob = new Blob([byteArray], { type: mimeTypes[fileType] || 'application/octet-stream' })
      
      console.log('[Download] Blob创建成功:', blob.size, 'bytes')
      
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
      
      console.log('[Download] 下载完成')
    } catch (err: any) {
      console.error('[Download] Error:', err)
      alert(`文件下载失败: ${err.message}\n\n请检查控制台查看详细错误信息`)
    }
  }, [])

  // 将HTML内容转换为PDF并下载
  const downloadAsPdf = useCallback(async (msgIndex: number, content: string) => {
    setPdfConverting(msgIndex)
    try {
      // 提取HTML内容
      const extractFileContent = (text: string): string => {
        const htmlStartMarker = /<!--\s*FILE_CONTENT_START\s*-->/i
        const htmlEndMarker = /<!--\s*FILE_CONTENT_END\s*-->/i
        const htmlStartMatch = text.match(htmlStartMarker)
        const htmlEndMatch = text.match(htmlEndMarker)
        if (htmlStartMatch && htmlEndMatch) {
          const startIndex = htmlStartMatch.index! + htmlStartMatch[0].length
          const endIndex = htmlEndMatch.index!
          if (startIndex < endIndex) return text.substring(startIndex, endIndex).trim()
        }
        const genericStart = /\[FILE_CONTENT_START\]/i
        const genericEnd = /\[FILE_CONTENT_END\]/i
        const gStartMatch = text.match(genericStart)
        const gEndMatch = text.match(genericEnd)
        if (gStartMatch && gEndMatch) {
          const startIndex = gStartMatch.index! + gStartMatch[0].length
          const endIndex = gEndMatch.index!
          if (startIndex < endIndex) return text.substring(startIndex, endIndex).trim()
        }
        // 尝试从响应文本中提取完整 HTML 文档（过滤 LLM 口头前缀/后缀）
        const doctypeMatch = text.match(/<!DOCTYPE[^>]*>[\s\S]*?<\/html>/i)
        if (doctypeMatch) return doctypeMatch[0].trim()
        const htmlTagMatch = text.match(/<html[\s\S]*?<\/html>/i)
        if (htmlTagMatch) return htmlTagMatch[0].trim()
        let cleaned = text
        cleaned = cleaned.replace(/^```\w*\n?/m, '')
        cleaned = cleaned.replace(/\n?```$/m, '')
        return cleaned.trim()
      }

      const htmlContent = extractFileContent(content)
      
      // 从HTML中提取文件名
      let pdfName = 'document.pdf'
      const titleMatch = htmlContent.match(/<title>(.*?)<\/title>/i)
      if (titleMatch) {
        pdfName = titleMatch[1].replace(/[<>:"/\\|?*]/g, '').trim() + '.pdf'
      } else {
        const h1Match = htmlContent.match(/<h1[^>]*>(.*?)<\/h1>/i)
        if (h1Match) {
          pdfName = h1Match[1].replace(/<[^>]+>/g, '').replace(/[<>:"/\\|?*]/g, '').trim() + '.pdf'
        }
      }

      // 调用后端PDF转换接口
      const token = localStorage.getItem('token')
      const res = await fetch(`${BASE}/api/pdf/from-html`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ html: htmlContent, filename: pdfName }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || `PDF转换失败 (${res.status})`)
      }

      // 下载PDF
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = pdfName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      console.error('[PDF] 转换失败:', err)
      alert(`PDF转换失败: ${err.message}`)
    } finally {
      setPdfConverting(null)
    }
  }, [])

  const handleMicClick = async () => {
    if (asrLoading) return
    if (recording) {
      setRecording(false)
      scriptProcessorRef.current?.disconnect()
      audioContextRef.current?.close()
      mediaStreamRef.current?.getTracks().forEach(t => t.stop())
      const pcm = mergeAudioBuffers(audioChunksRef.current)
      audioChunksRef.current = []
      if (pcm.length === 0) return
      setAsrLoading(true)
      try {
        const wavBase64 = encodeWAV(pcm, 16000)
        const res = await api<{ data: { text: string; hint?: string } }>('/api/agent-proxy/speech/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: wavBase64, format: 'wav', sampleRate: 16000 }),
        })
        const text = res.data?.text
        if (text) {
          setInput(prev => prev ? prev + ' ' + text : text)
          setTimeout(() => inputRef.current?.focus(), 50)
        } else {
          ArcoMessage.info(res.data?.hint || '未识别到语音内容')
        }
      } catch (err: any) {
        ArcoMessage.error('语音识别失败: ' + (err.message || '请检查ASR功能是否已在智能体平台开启'))
      } finally {
        setAsrLoading(false)
      }
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true, noiseSuppression: true } })
        mediaStreamRef.current = stream
        const ctx = new AudioContext({ sampleRate: 16000 })
        audioContextRef.current = ctx
        audioChunksRef.current = []
        const source = ctx.createMediaStreamSource(stream)
        const processor = ctx.createScriptProcessor(4096, 1, 1)
        scriptProcessorRef.current = processor
        processor.onaudioprocess = (e) => {
          audioChunksRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0)))
        }
        source.connect(processor)
        processor.connect(ctx.destination)
        setRecording(true)
      } catch (err: any) {
        ArcoMessage.error('无法访问麦克风: ' + (err.message || '请在浏览器设置中允许麦克风权限'))
      }
    }
  }

  const handleSend = () => doSend(input)

  const handleStop = async () => {
    if (abortRef.current) {
      // 如果是智能体请求，调用中止接口
      if (activeAgentId && agentRequestIdRef.current) {
        try {
          console.log('[Stop] 调用智能体管理平台中止接口:', agentRequestIdRef.current)
          await abortAgentChat(agentRequestIdRef.current)
          console.log('[Stop] 智能体请求已中止')
        } catch (err) {
          console.error('[Stop] 中止接口调用失败:', err)
        }
        agentRequestIdRef.current = null
      }
      
      // 中止前端fetch请求
      abortRef.current.abort()
      setConnectionStatus('ok')
      setRequestStartTime(null)
      // 清理超时检测定时器
      if (timeoutIntervalRef.current) {
        clearInterval(timeoutIntervalRef.current)
        timeoutIntervalRef.current = null
      }
    }
  }

  const saveAsFile = async (msgIndex: number, content: string) => {
    /**
     * 提取文件内容边界标记之间的内容
     * 支持的标记格式：
     * - <!-- FILE_CONTENT_START --> ... <!-- FILE_CONTENT_END --> (HTML)
     * - [FILE_CONTENT_START] ... [FILE_CONTENT_END] (通用格式)
     */
    const extractFileContent = (text: string): string => {
      // HTML注释格式: <!-- FILE_CONTENT_START --> ... <!-- FILE_CONTENT_END -->
      const htmlStartMarker = /<!--\s*FILE_CONTENT_START\s*-->/i
      const htmlEndMarker = /<!--\s*FILE_CONTENT_END\s*-->/i
      
      const htmlStartMatch = text.match(htmlStartMarker)
      const htmlEndMatch = text.match(htmlEndMarker)
      
      if (htmlStartMatch && htmlEndMatch) {
        const startIndex = htmlStartMatch.index! + htmlStartMatch[0].length
        const endIndex = htmlEndMatch.index!
        
        if (startIndex < endIndex) {
          console.log('[保存文件] 成功提取HTML边界标记之间的内容')
          return text.substring(startIndex, endIndex).trim()
        }
      }
      
      // 通用格式: [FILE_CONTENT_START] ... [FILE_CONTENT_END]
      const genericStartMarker = /\[FILE_CONTENT_START\]/i
      const genericEndMarker = /\[FILE_CONTENT_END\]/i
      
      const genericStartMatch = text.match(genericStartMarker)
      const genericEndMatch = text.match(genericEndMarker)
      
      if (genericStartMatch && genericEndMatch) {
        const startIndex = genericStartMatch.index! + genericStartMatch[0].length
        const endIndex = genericEndMatch.index!
        
        if (startIndex < endIndex) {
          console.log('[保存文件] 成功提取通用边界标记之间的内容')
          return text.substring(startIndex, endIndex).trim()
        }
      }
      
      // 移除常见的对话前缀（如果没有找到边界标记）
      let cleaned = text
      // 移除类似 "来为您撰写..."、"已加载Skill:"、"```html" 等前缀
      cleaned = cleaned.replace(/^.*?已加载Skill:.*?\n/im, '')
      cleaned = cleaned.replace(/^.*?来为您.*?\n/im, '')
      cleaned = cleaned.replace(/^```\w*\n?/m, '')
      cleaned = cleaned.replace(/\n?```$/m, '')
      
      console.log('[保存文件] 未找到边界标记，使用清理后的内容')
      return cleaned.trim()
    }
    
    // 提取实际文件内容
    const cleanedContent = extractFileContent(content)
    
    // 智能生成文件名和后缀
    const generateFileName = (text: string): string => {
      let extension = 'txt'
      if (text.trim().startsWith('<!DOCTYPE html') || text.includes('<html')) extension = 'html'
      else if (text.includes('```') || (text.includes('|') && text.includes('---'))) extension = 'md'
      const title = extractTitleFromContent(text, extension)
      return buildFileName(title, extension)
    }
    
    const name = generateFileName(cleanedContent)
    setSaving(msgIndex)
    try {
      await api('/api/files/save-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, content: cleanedContent }),  // 保存清理后的内容
      })
      onFileGenerated()
    } catch { /* ignore */ }
    finally { setSaving(null) }
  }

  // 提取HTML内容的通用函数
  const extractHtmlContent = (text: string): string => {
    const htmlStartMarker = /<!--\s*FILE_CONTENT_START\s*-->/i
    const htmlEndMarker = /<!--\s*FILE_CONTENT_END\s*-->/i
    const htmlStartMatch = text.match(htmlStartMarker)
    const htmlEndMatch = text.match(htmlEndMarker)
    if (htmlStartMatch && htmlEndMatch) {
      const s = htmlStartMatch.index! + htmlStartMatch[0].length
      const e = htmlEndMatch.index!
      if (s < e) return text.substring(s, e).trim()
    }
    const genericStart = /\[FILE_CONTENT_START\]/i
    const genericEnd = /\[FILE_CONTENT_END\]/i
    const gs = text.match(genericStart)
    const ge = text.match(genericEnd)
    if (gs && ge) {
      const s = gs.index! + gs[0].length
      const e = ge.index!
      if (s < e) return text.substring(s, e).trim()
    }
    // 尝试从响应文本中提取完整 HTML 文档（过滤 LLM 口头前缀/后缀）
    const doctypeMatch = text.match(/<!DOCTYPE[^>]*>[\s\S]*?<\/html>/i)
    if (doctypeMatch) return doctypeMatch[0].trim()
    const htmlTagMatch = text.match(/<html[\s\S]*?<\/html>/i)
    if (htmlTagMatch) return htmlTagMatch[0].trim()
    let cleaned = text
    cleaned = cleaned.replace(/^```\w*\n?/m, '')
    cleaned = cleaned.replace(/\n?```$/m, '')
    return cleaned.trim()
  }

  // 从消息中提取所有 FILE_CONTENT 块（支持多文件生成场景）
  const extractMultipleFileBlocks = (text: string): { name: string; content: string }[] => {
    const blocks: { name: string; content: string }[] = []
    // HTML 注释标记格式
    const htmlPat = /<!--\s*FILE_CONTENT_START\s*-->([\s\S]*?)<!--\s*FILE_CONTENT_END\s*-->/gi
    let m
    while ((m = htmlPat.exec(text)) !== null) blocks.push({ name: '', content: m[1].trim() })
    // 通用方括号标记格式
    if (blocks.length === 0) {
      const genericPat = /\[FILE_CONTENT_START\]([\s\S]*?)\[FILE_CONTENT_END\]/gi
      while ((m = genericPat.exec(text)) !== null) blocks.push({ name: '', content: m[1].trim() })
    }
    // fallback: 提取 ```html ... ``` 代码块中的完整 HTML 文档（AI未使用标记时）
    if (blocks.length === 0) {
      const codeBlockPat = /```html\s*([\s\S]*?)```/gi
      while ((m = codeBlockPat.exec(text)) !== null) {
        const content = m[1].trim()
        if (content.includes('<!DOCTYPE') || content.includes('<html')) {
          blocks.push({ name: '', content })
        }
      }
    }
    // 为每个块尝试提取标题
    return blocks.map((block, i) => {
      const tm = block.content.match(/<title>(.*?)<\/title>/i)
               || block.content.match(/<h1[^>]*>(.*?)<\/h1>/i)
               || block.content.match(/^#\s+(.+)$/m)
      const name = tm ? tm[1].replace(/<[^>]+>/g, '').trim().slice(0, 30) : `文件${i + 1}`
      return { name, content: block.content }
    })
  }

  // 检测内容是否被截断（HTML不完整）
  const isContentTruncated = (text: string): boolean => {
    const hasStart = /<!--\s*FILE_CONTENT_START\s*-->/i.test(text) || /\[FILE_CONTENT_START\]/i.test(text)
    const hasEnd = /<!--\s*FILE_CONTENT_END\s*-->/i.test(text) || /\[FILE_CONTENT_END\]/i.test(text)
    if (hasStart && !hasEnd) return true
    const hasHtmlOpen = /<html[\s>]/i.test(text)
    const hasHtmlClose = /<\/html>/i.test(text)
    if (hasHtmlOpen && !hasHtmlClose) return true
    return false
  }

  // 转换HTML并保存到服务端文件目录
  const convertAndSave = async (msgIndex: number, content: string, format: 'pdf' | 'word' | 'excel' | 'html') => {
    const formatLabel = { pdf: 'PDF', word: 'Word', excel: 'Excel', html: 'HTML' }[format]

    // 检测截断内容，提前提示用户
    if (isContentTruncated(content)) {
      ArcoMessage.warning(`⚠️ 内容不完整（模型输出被截断），保存的${formatLabel}可能缺少部分内容。建议点击"继续输出"获取完整内容后再保存。`)
    }

    setSaving(msgIndex)
    try {
      const html = extractHtmlContent(content)
      const extMap: Record<string, string> = { html: 'html', word: 'doc', pdf: 'pdf', excel: 'xlsx' }
      const title = extractTitleFromContent(html, 'html')
      const fileName = buildFileName(title, extMap[format] || format)
      const res = await api<{ ok: boolean; fileName: string; size: number; error?: string }>('/api/files/convert-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html, format, fileName }),
      })
      if (res.ok) {
        ArcoMessage.success(`${formatLabel}已保存到文件列表：${res.fileName}`)
        onFileGenerated()
      } else {
        ArcoMessage.error(res.error || `${formatLabel}转换失败`)
      }
    } catch (err: any) {
      const errMsg = err.message || '未知错误'
      if (errMsg.includes('502') || errMsg.includes('504')) {
        ArcoMessage.error(`${formatLabel}转换失败：内容过大或格式异常（可能由模型输出截断导致），请尝试点击"继续输出"获取完整内容后重试`)
      } else {
        ArcoMessage.error(`${formatLabel}转换失败：${errMsg}`)
      }
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Conversation Tabs */}
      <ConversationTabs
        conversations={conversations}
        activeId={activeConvId}
        onSelect={switchConversation}
        onNew={newConversation}
        onClose={closeConversation}
        onShowHistory={() => setShowHistory(true)}
      />

      {/* Chat header */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Button
              type="outline"
              size="mini"
              onClick={() => setShowAgentPicker(!showAgentPicker)}
            >🤖 {agents.find(a => a.id === activeAgentId)?.name || '选择智能体'}</Button>
            {showAgentPicker && (
              <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-gray-200 rounded-lg shadow-xl z-20 max-h-56 overflow-auto">
                {agents.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-center">
                    <Typography.Text type="secondary">暂无可用智能体</Typography.Text>
                  </div>
                ) : (
                  agents.map(a => (
                    <button
                      key={a.id}
                      onClick={() => { setActiveAgentId(a.id); setActivePlugin(''); setAgentConvId(undefined); setShowAgentPicker(false) }}
                      className={`w-full px-3 py-1.5 text-left text-xs hover:bg-gray-50 border-b border-gray-100 ${activeAgentId === a.id ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700'}`}
                    >
                      🤖 {a.name}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
        <Button
          size="mini"
          onClick={() => {
            Modal.confirm({
              title: '清空对话',
              content: '确定清空当前对话记录吗？',
              onOk: () => { setMessages([]) },
            })
          }}
        >清空</Button>
      </div>

      {activePlugin && !activeAgentId && (
        <div className="px-3 py-1 bg-blue-50 border-b border-blue-100 flex items-center gap-1 text-xs text-blue-600 shrink-0">
          🔌 {plugins.find(p => p.id === activePlugin)?.name}
          <button onClick={() => setActivePlugin('')} className="ml-auto hover:text-red-500">✕</button>
        </div>
      )}

      {multiFileContexts && multiFileContexts.length > 1 ? (
        <div className="px-3 py-1.5 bg-blue-50 border-b border-blue-100 shrink-0">
          <div className="flex items-center gap-1 mb-1">
            <span className="text-[11px] text-blue-600 font-medium">📎 已选 {multiFileContexts.length} 个文件参考</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {multiFileContexts.map((mfc, i) => (
              <span key={i} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-white border border-blue-200 rounded text-[11px] text-blue-700 max-w-[140px]">
                <FileTypeIcon name={mfc.name} size={10} />
                <span className="truncate">{mfc.name}</span>
                {mfc.content ? <span className="text-green-500 shrink-0">✓</span> : <span className="text-gray-400 shrink-0">…</span>}
              </span>
            ))}
          </div>
        </div>
      ) : fileContext ? (
        <div className="px-3 py-1 bg-green-50 border-b border-green-100 flex items-center gap-1 text-xs text-green-700 shrink-0">
          <FileTypeIcon name={fileContext.name} />
          <span className="truncate">{fileContext.name}</span>
          {fileContext.sheets && fileContext.sheets.length > 0 && (
            <select
              value={fileContext.activeView || fileContext.sheets[0]?.name}
              onChange={e => onActiveViewChange(e.target.value)}
              className="ml-auto px-1.5 py-0.5 text-[11px] bg-white border border-green-200 rounded text-green-800 outline-none cursor-pointer"
            >
              {fileContext.sheets.map(s => (
                <option key={s.name} value={s.name}>{s.name} ({s.rows}行)</option>
              ))}
            </select>
          )}
          {fileContext.slides && fileContext.slides.length > 0 && (
            <select
              value={fileContext.activeView || `第${fileContext.slides[0]?.number}页`}
              onChange={e => onActiveViewChange(e.target.value)}
              className="ml-auto px-1.5 py-0.5 text-[11px] bg-white border border-green-200 rounded text-green-800 outline-none cursor-pointer"
            >
              {fileContext.slides.map(s => (
                <option key={s.number} value={`第${s.number}页`}>第{s.number}页</option>
              ))}
            </select>
          )}
          {!fileContext.sheets && !fileContext.slides && (
            <span className="text-green-500 ml-auto">可编辑</span>
          )}
        </div>
      ) : null}

      {/* Messages */}
      <div className="flex-1 overflow-auto px-3 py-2 space-y-2 select-text">
        {messages.length === 0 && (
          <div className="text-center py-6 text-gray-400 text-xs">
            {multiFileContexts && multiFileContexts.length > 1 ? (
              <>
                <p>已选中 {multiFileContexts.length} 个文件：</p>
                <p className="mt-1 leading-5">{multiFileContexts.map(f => `「${f.name}」`).join('、')}</p>
                <p className="mt-1">发送消息时 AI 将同时参考这些文件内容</p>
              </>
            ) : fileContext ? (
              <>
                <p>已加载文件「{fileContext.name}」</p>
                <p className="mt-1">可以要求 AI 修改文件内容，如"修改错别字"、"替换所有2024为2025"</p>
              </>
            ) : (
              <>
                <p>点击文件旁的 ➤ 发送到对话</p>
                <p className="mt-1">或直接在下方输入问题</p>
              </>
            )}
          </div>
        )}
        {messages.map((msg, i) => {
          const isAssistant = msg.role === 'assistant'
          const isLastMsg = i === messages.length - 1
          const isMsgStreaming = streaming && isLastMsg && isAssistant
          const { editBlocks, generateBlocks } = isAssistant && !isMsgStreaming
            ? parseEditBlocks(msg.content)
            : { editBlocks: [], generateBlocks: [] }

          return (
            <div key={i} className="space-y-1">
              <MessageRenderer
                message={msg}
                isStreaming={isMsgStreaming}
                streamingStatus={streamingStatus}
                streamingSeconds={streamingSeconds}
                onSaveFile={(content, format) => convertAndSave(i, content, format as 'html' | 'pdf' | 'word' | 'excel')}
              />
              {editBlocks.map((block: any, bi: number) => (
                <EditCommandBlock key={bi} block={block} fileCtx={fileContext} onApplied={onFileEdited} />
              ))}
              {generateBlocks.map((block: any, gi: number) => (
                <GenerateFileBlock key={`gen-${gi}`} block={block} onGenerated={onFileGenerated} />
              ))}
              {isAssistant && (msg.truncated || msg.interrupted) && (
                <div className="flex items-center gap-2 flex-wrap px-1">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-orange-50 border border-orange-200 rounded-full text-[10px] text-orange-700">
                    ⚠️ {msg.interrupted ? '生成已中断' : '输出已截断'}
                    {msg.usage?.completion_tokens && (
                      <span className="ml-1 text-orange-500">· {msg.usage.completion_tokens.toLocaleString()} tokens</span>
                    )}
                  </span>
                  <button
                    onClick={() => doSend(`你刚才的回答因为中断/长度限制没有完成。以下是已经生成的最后内容，请严格从中断处继续，不要重复已有内容，只输出后续缺失部分：\n\n${msg.content.slice(-3000)}`, { appendToLastAssistant: true })}
                    className="px-2.5 py-0.5 text-[10px] bg-blue-600 text-white rounded-full hover:bg-blue-700 transition"
                  >▶ 接着生成</button>
                </div>
              )}
              {isAssistant && !isMsgStreaming && !msg.blocks && msg.content.length > 50 && editBlocks.length === 0 && generateBlocks.length === 0 && !msg.fileData && (() => {
                const hasFileContent = msg.content.includes('<html') || msg.content.includes('<!DOCTYPE') || msg.content.includes('FILE_CONTENT_START')
                if (!hasFileContent) {
                  return (
                    <div className="flex flex-wrap gap-1 px-1">
                      <Button size="mini" type="text" disabled={saving === i} onClick={() => saveAsFile(i, msg.content)}
                        style={{ fontSize: 10, color: 'var(--color-text-3)', padding: '0 6px' }}
                      >{saving === i ? '保存中...' : '💾 保存为文件'}</Button>
                    </div>
                  )
                }
                const genType = detectGenerationType(msg.content)
                const availFmts = getAvailableFormats(genType)
                const fileBlocksLocal = extractMultipleFileBlocks(msg.content)
                if (fileBlocksLocal.length > 1) {
                  return (
                    <div className="flex flex-col gap-1.5 px-1">
                      {fileBlocksLocal.map((block: any, bi: number) => (
                        <div key={bi} className="flex flex-wrap items-center gap-1 border-l-2 border-blue-200 pl-2">
                          <span className="text-[10px] text-blue-600 font-medium mr-1">📄 {block.name}</span>
                          {availFmts.map(f => (
                            <Button key={f.format} size="mini" type="text" disabled={saving === i}
                              onClick={() => convertAndSave(i, block.content, f.format as 'html' | 'pdf' | 'word' | 'excel')}
                              style={{ fontSize: 10, color: 'var(--color-text-3)', padding: '0 6px' }}
                            >{saving === i ? '...' : `${f.icon} ${f.label}`}</Button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )
                }
                return (
                  <div className="flex flex-wrap gap-1 px-1">
                    {availFmts.map(f => (
                      <Button key={f.format} size="mini" type="text" disabled={saving === i}
                        onClick={() => convertAndSave(i, msg.content, f.format as 'html' | 'pdf' | 'word' | 'excel')}
                        style={{ fontSize: 10, color: 'var(--color-text-3)', padding: '0 6px' }}
                      >{saving === i ? '...' : `${f.icon} ${f.label}`}</Button>
                    ))}
                  </div>
                )
              })()}
              {isAssistant && msg.fileData && (
                <button
                  onClick={() => downloadFile(msg.fileData.fileBase64, msg.fileData.fileName, msg.fileData.fileType)}
                  className="ml-1 px-2 py-1 text-[10px] bg-blue-50 text-blue-600 hover:bg-blue-100 rounded transition"
                >📥 重新下载文件</button>
              )}
            </div>
          )
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-3 py-2 shrink-0" style={{ borderTop: '1px solid var(--color-border)' }}>
        {/* 附件预览 */}
        {attachments.length > 0 && (
          <div className="flex gap-1.5 mb-1.5 flex-wrap">
            {attachments.map((att, idx) => (
              <Tag
                key={idx}
                closable
                onClose={() => removeAttachment(idx)}
                size="small"
                style={{ maxWidth: 180 }}
              >
                {att.uploading ? (
                  <span style={{ color: 'var(--color-text-3)' }}>⏳ {att.name}</span>
                ) : (
                  <span className="truncate">📎 {att.name} <span style={{ color: 'var(--color-text-4)', fontSize: 10 }}>{att.format}</span></span>
                )}
              </Tag>
            ))}
          </div>
        )}
        {images.length > 0 && (
          <div className="flex gap-1.5 mb-1.5 flex-wrap">
            {images.map((img, idx) => (
              <div key={idx} className="relative group">
                <img src={img.preview} alt="" className="w-14 h-14 rounded object-cover border border-gray-200" />
                <button
                  onClick={() => removeImage(idx)}
                  className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white rounded-full text-[10px] leading-none flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                >×</button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <div className="relative">
            <SlashCommandInput
              inputValue={input}
              onSelectCommand={(cmd) => setInput(cmd)}
              visible={slashVisible}
              onVisibilityChange={setSlashVisible}
            />
            <textarea
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onCompositionStart={() => { composingRef.current = true }}
              onCompositionEnd={() => { setTimeout(() => { composingRef.current = false }, 0) }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !composingRef.current && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend() }}}
              onPaste={e => {
                const items = Array.from(e.clipboardData.items)
                const imgFiles = items.filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean) as File[]
                if (imgFiles.length > 0) { addImages(imgFiles) }
              }}
              onDrop={e => { e.preventDefault(); if (e.dataTransfer.files.length) {
                const hasImages = Array.from(e.dataTransfer.files).some(f => f.type.startsWith('image/'))
                if (hasImages && !modelSupportsVision(activeAgentModel)) {
                  ArcoMessage.warning('当前模型不支持图片处理')
                } else {
                  addImages(e.dataTransfer.files)
                }
              }}}
              onDragOver={e => e.preventDefault()}
              placeholder={fileContext ? `对「${fileContext.name}」提问或下达编辑指令...` : '输入问题，可粘贴或拖入图片...'}
              className="w-full pl-3 pr-9 py-2 leading-relaxed outline-none"
              style={{ minHeight: '68px', maxHeight: '200px', resize: 'vertical', border: '1px solid var(--color-border-2)', borderRadius: 8, fontSize: 13 }}
              rows={3}
              disabled={streaming}
            />
            <Tooltip content={recording ? '点击停止录音并识别' : asrLoading ? '识别中...' : '语音输入'} mini>
              <button
                disabled={streaming}
                onClick={handleMicClick}
                style={{ color: recording ? '#f53f3f' : asrLoading ? '#165dff' : 'var(--color-text-3)' }}
                className="absolute bottom-2 right-2 w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 transition disabled:opacity-40"
              >
                {asrLoading
                  ? <svg width="14" height="14" viewBox="0 0 14 14" style={{ animation: 'spin 1s linear infinite' }}><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="20 10" /></svg>
                  : <svg width="14" height="14" viewBox="0 0 24 24" fill={recording ? '#f53f3f' : 'currentColor'}>
                      {recording
                        ? <><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="10" fill="none" stroke="#f53f3f" strokeWidth="2" opacity="0.5"><animate attributeName="r" from="8" to="12" dur="1s" repeatCount="indefinite" /><animate attributeName="opacity" from="0.8" to="0" dur="1s" repeatCount="indefinite" /></circle></>
                        : <path d="M12 1a4 4 0 0 1 4 4v6a4 4 0 0 1-8 0V5a4 4 0 0 1 4-4zm-1 16.93A8 8 0 0 1 4.07 12H2a10 10 0 0 0 9 9.93V24h2v-2.07A10 10 0 0 0 22 12h-2.07A8 8 0 0 1 13 17.93V18h-2v-.07z" />}
                    </svg>
                }
              </button>
            </Tooltip>
          </div>
          <div className="flex justify-between items-center gap-2">
            <div className="flex items-center gap-2">
              <ChatToolbar
                onCompact={() => doSend('/compact')}
                windowState={windowState}
                onWindowStateChange={onWindowStateChange}
                streaming={streaming}
              />
              <Tooltip
                content={(
                  <div style={{ maxWidth: 260, lineHeight: 1.6 }}>
                    <div>{wikiEnhanced ? '知识库增强已开启' : '开启知识库增强'}</div>
                    <div style={{ opacity: 0.85 }}>发送问题时自动检索个人知识库和项目知识库，取最相关的 5 条内容注入智能体上下文，用于回答和生成文件。</div>
                  </div>
                )}
              >
                <button
                  onClick={() => setWikiEnhanced(v => !v)}
                  className={`px-1.5 py-0.5 text-[10px] rounded border transition-colors ${wikiEnhanced ? 'bg-blue-100 text-blue-700 border-blue-300' : 'bg-gray-50 text-gray-400 border-gray-200 hover:text-gray-600'}`}
                >📚 {wikiEnhanced ? '知识库增强开' : '知识库增强'}</button>
              </Tooltip>
              {wikiEnhanced && (
                <span className="hidden xl:inline text-[10px] text-blue-600 bg-blue-50 border border-blue-100 rounded px-1.5 py-0.5">
                  将自动检索个人/项目知识库Top5并作为回答参考
                </span>
              )}
            </div>
            {streaming ? (
              <Space size={4} align="center">
                {connectionStatus === 'slow' && (
                  <Typography.Text style={{ fontSize: 10 }} type="warning">⏳ 连接较慢...</Typography.Text>
                )}
                {connectionStatus === 'timeout' && (
                  <Typography.Text style={{ fontSize: 10 }} type="error">⚠️ 连接超时</Typography.Text>
                )}
                <Button type="primary" status="danger" size="small" icon={<IconStop />} onClick={handleStop}>停止</Button>
              </Space>
            ) : (
              <Button
                type="primary"
                size="small"
                icon={<IconSend />}
                onClick={handleSend}
                disabled={!input.trim() && images.length === 0 && attachments.length === 0}
              >发送</Button>
            )}
          </div>
        </div>
      </div>

      {/* History Drawer */}
      <HistoryDrawer
        visible={showHistory}
        conversations={conversations}
        onSelect={switchConversation}
        onClose={() => setShowHistory(false)}
        onDelete={deleteHistoryConversation}
      />

      {/* Phase 10: Compact Notification (auto-triggered by AI Agent backend) */}
      <CompactNotification event={compactEvent} onDismiss={() => setCompactEvent(null)} />

      {/* Phase 11: Multi-Agent Coordination Panel */}
      {coordSession && (
        <div style={{ position: 'fixed', bottom: 120, right: 24, width: 360, zIndex: 1000 }}>
          <CoordinationPanel session={coordSession} onDismiss={clearCoordSession} />
        </div>
      )}
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Main Page: Three-Panel Resizable Layout
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
export default function AiChatPage() {
  const [selectedFile, setSelectedFile] = useState<{ path: string; space: string; cosUrl?: string }>({ path: '', space: 'personal' })
  const [analyzeMessage, setAnalyzeMessage] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [editorKey, setEditorKey] = useState(0)
  const [fileCtx, setFileCtx] = useState<FileContext | null>(null)
  const [multiFileCtxs, setMultiFileCtxs] = useState<FileContext[]>([])
  const [chatWindowState, setChatWindowState] = useState<'sidebar' | 'fullscreen' | 'floating'>('sidebar')
  const [paneSizes, setPaneSizes] = useState<string[]>(() => {
    const saved = localStorage.getItem('layout_paneSizes')
    if (saved) { try { return JSON.parse(saved) } catch { /* ignore */ } }
    return ['240px', '1fr', '340px']
  })

  const loadFileContext = useCallback((filePath: string, space: string, cosUrl?: string) => {
    if (space === 'wiki') {
      const parts = filePath.split('\t')
      const wikiName = parts[1] || '钉钉文档'
      setFileCtx({ name: wikiName, type: 'wiki', path: filePath, space })
      return
    }
    const name = filePath.split('/').pop() || filePath
    const ext = name.split('.').pop()?.toLowerCase() || ''
    const contentQ = cosUrl
      ? `?cosUrl=${encodeURIComponent(cosUrl)}`
      : `?space=${space}&path=${encodeURIComponent(filePath)}`
    if (isOfficeFile(name)) {
      setFileCtx({ name, type: ext, path: filePath, space, cosUrl })
      api<{ type: string; sheets?: SheetInfo[]; slides?: SlideInfo[]; text?: string }>(
        `/api/files/structured-content${contentQ}`
      ).then(sc => {
        const defaultView = sc.sheets?.[0]?.name || (sc.slides?.[0] ? `第${sc.slides[0].number}页` : undefined)
        setFileCtx(prev => prev && prev.path === filePath ? { ...prev, content: sc.text, sheets: sc.sheets, slides: sc.slides, activeView: defaultView } : prev)
      }).catch(() => {
        api<FileContent>(`/api/files/content${contentQ}`)
          .then(d => { if (d.text) setFileCtx(prev => prev && prev.path === filePath ? { ...prev, content: d.text } : prev) })
          .catch(() => {})
      })
    } else if (['txt', 'md', 'csv', 'json', 'xml', 'html', 'css', 'js', 'ts'].includes(ext)) {
      api<FileContent>(`/api/files/content${contentQ}`)
        .then(d => setFileCtx(prev => (!prev || prev.path !== filePath) ? { name, type: ext, path: filePath, space, cosUrl, content: d.text } : { ...prev, content: d.text }))
        .catch(() => setFileCtx({ name, type: ext, path: filePath, space, cosUrl }))
    } else {
      setFileCtx(filePath ? { name, type: ext, path: filePath, space, cosUrl } : null)
    }
  }, [])

  // Clear any stale file reference from localStorage on mount
  useEffect(() => {
    localStorage.removeItem('layout_selectedFile')
  }, [])

  const handleFileSelect = (filePath: string, space: string, cosUrl?: string) => {
    // Skip if same file already selected — avoid unnecessary re-renders
    if (selectedFile.path === filePath && selectedFile.space === space) return
    setSelectedFile({ path: filePath, space, cosUrl })
    localStorage.setItem('layout_selectedFile', JSON.stringify({ path: filePath, space }))
    loadFileContext(filePath, space, cosUrl)
  }

  const handleAnalyze = (name: string, text: string) => {
    const truncated = text.length > 4000 ? text.slice(0, 4000) + '\n\n...(内容已截断)' : text
    setAnalyzeMessage(`请分析文件「${name}」的内容:\n\n${truncated}`)
  }

  const handleSendToChat = (filePath: string, space: string, _name: string) => {
    handleFileSelect(filePath, space)
  }

  const READABLE_EXTS = ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'csv', 'pdf', 'txt', 'md', 'html', 'htm', 'json', 'xml', 'css', 'js', 'ts']
  const handleMultiSelect = useCallback(async (files: { path: string; space: string; name: string; cosUrl?: string }[]) => {
    if (files.length === 0) { setMultiFileCtxs([]); return }
    const contexts: FileContext[] = []
    for (const f of files) {
      const name = f.name
      const ext = name.split('.').pop()?.toLowerCase() || ''
      const ctx: FileContext = { name, type: ext, path: f.path, space: f.space }
      if (READABLE_EXTS.includes(ext)) {
        try {
          const cosParam = f.cosUrl ? `&cosUrl=${encodeURIComponent(f.cosUrl)}` : ''
          const sc = await api<any>(`/api/files/structured-content?space=${f.space}&path=${encodeURIComponent(f.path)}${cosParam}`)
          ctx.content = sc.text
        } catch (e) {
          console.warn('[multiSelect] content load failed for', name, e)
          ctx.content = `[文件「${name}」内容提取失败，请确认文件格式是否支持]`
        }
      }
      contexts.push(ctx)
    }
    setMultiFileCtxs(contexts)
  }, [])

  const handleFileGenerated = () => setRefreshKey(k => k + 1)

  const handleFileEdited = () => {
    setEditorKey(k => k + 1)
    setRefreshKey(k => k + 1)
  }

  const handleActiveViewChange = (view: string) => {
    setFileCtx(prev => prev ? { ...prev, activeView: view } : null)
  }

  const selectedKey = selectedFile.path ? `${selectedFile.space}:${selectedFile.path}` : ''

  const chatElement = (
    <AiChat
      initialMessage={analyzeMessage}
      fileContext={fileCtx}
      onFileGenerated={handleFileGenerated}
      onFileEdited={handleFileEdited}
      onActiveViewChange={handleActiveViewChange}
      multiFileContexts={multiFileCtxs}
      windowState={chatWindowState}
      onWindowStateChange={setChatWindowState}
      onDingTalkLink={(url) => {
        setSelectedFile({ path: url, space: 'dingtalk-link' })
        localStorage.setItem('layout_selectedFile', JSON.stringify({ path: url, space: 'dingtalk-link' }))
      }}
    />
  )

  /* ─── Fullscreen mode: chat takes the entire page ─── */
  if (chatWindowState === 'fullscreen') {
    return (
      <div className="h-full bg-gray-50/50 overflow-hidden">
        {chatElement}
      </div>
    )
  }

  /* ─── Floating mode: file panels full width + chat as floating overlay ─── */
  if (chatWindowState === 'floating') {
    return (
      <div className="h-full relative">
        <ResizeBox.SplitGroup
          direction="horizontal"
          className="h-full"
          panes={[
            {
              size: paneSizes[0] || '240px',
              min: '160px',
              max: '500px',
              content: (
                <div className="h-full bg-white overflow-hidden">
                  <FileTree
                    onSelect={handleFileSelect}
                    onSendToChat={handleSendToChat}
                    selectedPath={selectedKey}
                    selectedCosUrl={selectedFile.cosUrl}
                    refreshKey={refreshKey}
                    onMultiSelect={handleMultiSelect}
                  />
                </div>
              ),
            },
            {
              content: (
                <div className="h-full bg-white overflow-hidden">
                  <ErrorBoundary fallbackLabel="文件预览加载出错" key={`eb-${selectedFile.path}`}>
                    <FilePreview
                      filePath={selectedFile.path}
                      space={selectedFile.space}
                      cosUrl={selectedFile.cosUrl}
                      onAnalyze={handleAnalyze}
                      editorKey={editorKey}
                      onClose={() => { setSelectedFile({ path: '', space: 'personal' }); localStorage.removeItem('layout_selectedFile') }}
                    />
                  </ErrorBoundary>
                </div>
              ),
            },
          ]}
        />
        {/* Floating chat overlay */}
        <div style={{
          position: 'fixed', bottom: 24, right: 24, width: 420, height: '70vh',
          zIndex: 999, borderRadius: 12, overflow: 'hidden',
          boxShadow: '0 8px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.08)',
          border: '1px solid #e5e6eb', background: '#f7f8fa',
        }}>
          {chatElement}
        </div>
      </div>
    )
  }

  /* ─── Sidebar mode (default): three-panel layout ─── */
  return (
    <ResizeBox.SplitGroup
      direction="horizontal"
      className="h-full"
      onMovingEnd={() => {
        const container = document.querySelector('.arco-resizebox-split-group') as HTMLElement
        if (container) {
          const panes = container.querySelectorAll(':scope > .arco-resizebox-split-group-pane')
          const sizes = Array.from(panes).map((p: Element) => `${(p as HTMLElement).offsetWidth}px`)
          if (sizes.length === 3) {
            setPaneSizes(sizes)
            localStorage.setItem('layout_paneSizes', JSON.stringify(sizes))
          }
        }
      }}
      panes={[
        {
          size: paneSizes[0] || '240px',
          min: '160px',
          max: '500px',
          content: (
            <div className="h-full bg-white overflow-hidden">
              <FileTree
                onSelect={handleFileSelect}
                onSendToChat={handleSendToChat}
                selectedPath={selectedKey}
                selectedCosUrl={selectedFile.cosUrl}
                refreshKey={refreshKey}
                onMultiSelect={handleMultiSelect}
              />
            </div>
          ),
        },
        {
          content: (
            <div className="h-full bg-white overflow-hidden">
              <ErrorBoundary fallbackLabel="文件预览加载出错" key={`eb-${selectedFile.path}`}>
                <FilePreview
                  filePath={selectedFile.path}
                  space={selectedFile.space}
                  cosUrl={selectedFile.cosUrl}
                  onAnalyze={handleAnalyze}
                  editorKey={editorKey}
                  onClose={() => { setSelectedFile({ path: '', space: 'personal' }); localStorage.removeItem('layout_selectedFile') }}
                />
              </ErrorBoundary>
            </div>
          ),
        },
        {
          size: paneSizes[2] || '380px',
          min: '240px',
          content: (
            <div className="h-full bg-gray-50/50 overflow-hidden">
              {chatElement}
            </div>
          ),
        },
      ]}
    />
  )
}
