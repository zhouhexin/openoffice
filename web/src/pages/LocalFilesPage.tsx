import React, { useState, useEffect, useRef, useCallback, Component } from 'react'
import { Button, Input, Tag, Spin, Empty, Modal, Message, Typography, Descriptions, Space, Tooltip, Progress, ResizeBox } from '@arco-design/web-react'
import { IconPlus, IconUpload, IconFilter, IconSort, IconDelete, IconFolderAdd, IconClose, IconDownload, IconLeft, IconEdit } from '@arco-design/web-react/icon'
import { api, apiUpload, BASE } from '../lib/api'
import { renderMarkdown } from '../lib/markdown'
import OfficeFilePreview from '../components/OfficeFilePreview'

const { Text, Title } = Typography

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
            <Text style={{ display: 'block', marginBottom: 4 }}>{this.props.fallbackLabel || '组件加载出错'}</Text>
            <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>{this.state.error}</Text>
            <Button type="primary" size="small" onClick={() => this.setState({ hasError: false, error: '' })}>重试</Button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/* ─── Types ─── */
type FileItem = { name: string; type: 'file' | 'directory'; size?: number; mimeType?: string; modifiedAt: string; cosUrl?: string }

type FilterType = 'all' | 'word' | 'excel' | 'ppt' | 'pdf' | 'image' | 'html' | 'md'
type SortType = 'name' | 'type' | 'time'
type SortDir = 'asc' | 'desc'

/* ─── File Type Icons (same as AiChatPage) ─── */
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
  mp4: ['#DC2626', 'MP4'], mp3: ['#8B5CF6', 'MP3'], wav: ['#8B5CF6', 'WAV'],
  zip: ['#78716C', 'ZIP'], rar: ['#78716C', 'RAR'],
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

/* ─── Helpers ─── */
const FILTER_MAP: Record<FilterType, string[]> = {
  all: [],
  word: ['docx', 'doc'],
  excel: ['xlsx', 'xls', 'csv'],
  md: ['md'],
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
  { key: 'md', label: 'Markdown', color: 'bg-purple-50 text-purple-700' },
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

const formatSize = (bytes?: number) => {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Drag Handle for resizable panels
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function DragHandle({ targetRef, baseRef, min, max, direction, onDragEnd }: {
  targetRef: React.RefObject<HTMLDivElement | null>
  baseRef: React.MutableRefObject<number>
  min: number; max: number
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
   Tree Node (same pattern as AiChatPage)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function TreeNode({ item, dirPath, depth, space, selectedPath, filter, sortBy, sortDir, onSelect, dragOverPath, onDragOverDir, onDragLeaveDir, onDropOnDir, onDragStart, onDragEnd, onDelete, onRename, expandedDirs, onToggleExpand, refreshKey, onUploadToDir, onCreateSubDir, onCopy, onPaste, copiedPath, selectedItems, onToggleSelect, onSelectDir, onShiftSelect }: {
  item: FileItem
  dirPath: string
  depth: number
  space: string
  selectedPath: string
  filter: FilterType
  sortBy: SortType
  sortDir: SortDir
  onSelect: (path: string, space: string, cosUrl?: string) => void
  dragOverPath: string | null
  onDragOverDir: (e: React.DragEvent, fullPath: string) => void
  onDragLeaveDir: () => void
  onDropOnDir: (e: React.DragEvent, fullPath: string) => void
  onDragStart: (e: React.DragEvent, fullPath: string, isMultiSelected?: boolean) => void
  onDragEnd: () => void
  onDelete: (fullPath: string) => void
  onRename: (oldPath: string, newName: string) => void
  expandedDirs: Set<string>
  onToggleExpand: (dirPath: string) => void
  refreshKey: number
  onUploadToDir: (dirPath: string) => void
  onCreateSubDir: (parentPath: string, name: string) => Promise<void>
  onCopy?: (fullPath: string) => void
  onPaste?: (destDir: string) => void
  copiedPath?: string | null
  selectedItems?: Set<string>
  onToggleSelect?: (fullPath: string, e: React.MouseEvent) => void
  onSelectDir?: (dirPath: string) => void
  onShiftSelect?: (fullPath: string) => void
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
  const isFileSelected = !isDir && `${space}:${itemPath}` === selectedPath
  const isMultiSelected = selectedItems?.has(itemPath) || false
  const isSelected = isFileSelected || isMultiSelected
  const isDragOver = dragOverPath === itemPath

  const loadChildren = useCallback(async () => {
    setLoadingChildren(true)
    try {
      const data = await api<{ items: FileItem[] }>(`/api/files/list?space=${space}&path=${encodeURIComponent(itemPath)}`)
      setChildren(data.items ?? [])
    } catch { setChildren([]) }
    finally { setLoadingChildren(false) }
  }, [space, itemPath])

  useEffect(() => {
    if (expanded && isDir) loadChildren()
  }, [expanded, isDir, loadChildren, refreshKey])

  useEffect(() => {
    if (showNewSubDir && subDirInputRef.current) subDirInputRef.current.focus()
  }, [showNewSubDir])

  const handleClick = (e: React.MouseEvent) => {
    if (justDroppedRef.current) { justDroppedRef.current = false; return }
    if (isDir) {
      onToggleExpand(itemPath)
      onSelectDir?.(itemPath)
    } else if (e.shiftKey) {
      onShiftSelect?.(itemPath)
    } else if (e.metaKey || e.ctrlKey) {
      onToggleSelect?.(itemPath, e)
    } else {
      onSelect(itemPath, space, item.cosUrl)
    }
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
        onDragStart={e => { e.stopPropagation(); onDragStart(e, itemPath, isMultiSelected) }}
        onDragEnd={onDragEnd}
        onDragOver={handleRowDragOver}
        onDragLeave={e => { e.stopPropagation(); onDragLeaveDir() }}
        onDrop={handleRowDrop}
        onClick={handleClick}
        className={`flex items-center gap-1 pr-1 py-[3px] cursor-pointer select-none text-[13px] leading-5 transition-colors group/node
          ${isFileSelected ? 'bg-blue-100/60 text-blue-700' : ''}
          ${isMultiSelected && !isFileSelected ? 'bg-indigo-50/80 text-indigo-700' : ''}
          ${isDragOver ? 'bg-blue-50 outline outline-1 outline-blue-400' : ''}
          ${!isSelected && !isDragOver ? 'hover:bg-gray-100/60 text-gray-700' : ''}`}
        style={{ paddingLeft: indent + 4 }}
        data-filepath={itemPath}
        data-isdir={isDir ? 'true' : undefined}
        title={item.name}
      >
        {isDir ? (
          <span className="w-4 h-4 flex items-center justify-center shrink-0 text-gray-400">
            <svg className={`w-3 h-3 transition-transform ${expanded ? 'rotate-90' : ''}`} viewBox="0 0 16 16" fill="currentColor">
              <path d="M6 4l4 4-4 4V4z"/>
            </svg>
          </span>
        ) : (
          <span className="w-4 shrink-0" />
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
        <Tooltip content="复制" mini>
          <Button
            type="text" size="mini"
            draggable={false}
            onMouseDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); onCopy?.(itemPath) }}
            className="opacity-0 group-hover/node:opacity-100"
            style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}
          >
            <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75"/></svg>
          </Button>
        </Tooltip>
        {isDir && copiedPath && (
          <Tooltip content="粘贴到此目录" mini>
            <Button
              type="text" size="mini"
              draggable={false}
              onMouseDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); onPaste?.(itemPath) }}
              className="opacity-0 group-hover/node:opacity-100"
              style={{ padding: '0 2px', height: 20, width: 20, color: 'rgb(var(--primary-6))' }}
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m3.75 9v6m3-3H9m1.5-12H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"/></svg>
            </Button>
          </Tooltip>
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
              key={child.name}
              item={child}
              dirPath={itemPath}
              depth={depth + 1}
              space={space}
              selectedPath={selectedPath}
              filter={filter}
              sortBy={sortBy}
              sortDir={sortDir}
              onSelect={onSelect}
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
              onCopy={onCopy}
              onPaste={onPaste}
              copiedPath={copiedPath}
              selectedItems={selectedItems}
              onToggleSelect={onToggleSelect}
              onSelectDir={onSelectDir}
              onShiftSelect={onShiftSelect}
            />
          ))}
        </div>
      )}
    </>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   File Preview (supports images, video, audio, pdf, docx, text)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const OFFICE_EXTS = ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'csv']
const VIDEO_EXTS_P = ['mp4', 'webm', 'ogg', 'mov', 'avi', 'mkv']
const AUDIO_EXTS_P = ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a', 'wma']
const IMAGE_EXTS_P = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']
const TEXT_EXTS = ['txt', 'json', 'js', 'ts', 'css', 'xml', 'csv', 'log', 'yml', 'yaml', 'toml', 'ini', 'sh', 'bat', 'py', 'java', 'c', 'cpp', 'h', 'go', 'rs', 'rb', 'php', 'sql']
const HTML_EXTS = ['html', 'htm']

function FilePreview({ filePath, space, cosUrl, onClose, editorKey }: {
  filePath: string
  space: string
  cosUrl?: string
  onClose: () => void
  editorKey?: number
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [textContent, setTextContent] = useState('')

  const token = localStorage.getItem('token') || ''
  const fileName = filePath.split('/').pop() || filePath
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  const isVideo = VIDEO_EXTS_P.includes(ext)
  const isAudio = AUDIO_EXTS_P.includes(ext)
  const isImage = IMAGE_EXTS_P.includes(ext)
  const isOffice = OFFICE_EXTS.includes(ext)
  const isMd = ext === 'md'
  const isText = TEXT_EXTS.includes(ext)
  const isHtml = HTML_EXTS.includes(ext)
  const isPdf = ext === 'pdf'

  const previewUrl = cosUrl || `${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
  const downloadUrl = cosUrl || `${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`
  const fetchUrl = cosUrl
    ? `${BASE}/api/files/cos-proxy?url=${encodeURIComponent(cosUrl)}&token=${token}`
    : downloadUrl
  const fetchPreviewUrl = cosUrl
    ? `${BASE}/api/files/cos-proxy?url=${encodeURIComponent(cosUrl)}&token=${token}`
    : previewUrl

  useEffect(() => {
    if (!filePath) return
    setError('')
    setTextContent('')

    if (isMd || isText) {
      setLoading(true)
      fetch(fetchPreviewUrl, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => { if (!r.ok) throw new Error(`预览失败 (${r.status})`); return r.text() })
        .then(text => setTextContent(text || '（文件内容为空）'))
        .catch(err => setError(err.message || '加载失败，请重试'))
        .finally(() => setLoading(false))
    }
  }, [filePath, editorKey])

  if (!filePath) {
    return (
      <div className="flex items-center justify-center h-full">
        <Empty icon={<span style={{ fontSize: 40 }}>📄</span>} description="选择一个文件进行预览" />
      </div>
    )
  }

  const Header = () => (
    <div className="flex items-center justify-between px-4 py-2 shrink-0" style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-fill-1)' }}>
      <div className="flex items-center gap-2 min-w-0">
        <FileTypeIcon name={fileName} size={16} />
        <Text bold className="truncate">{fileName}</Text>
      </div>
      <Space size={4}>
        <a href={downloadUrl} style={{ textDecoration: 'none' }}>
          <Button type="secondary" size="mini" icon={<IconDownload />}>下载</Button>
        </a>
        <Button type="text" size="mini" icon={<IconClose />} onClick={onClose} />
      </Space>
    </div>
  )

  if (isVideo) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 flex items-center justify-center bg-black">
          <video controls autoPlay className="max-w-full max-h-full" src={previewUrl} />
        </div>
      </div>
    )
  }

  if (isAudio) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="text-6xl mb-6">🎵</div>
            <p className="text-sm text-gray-600 mb-4">{fileName}</p>
            <audio controls autoPlay src={previewUrl} className="w-80" />
          </div>
        </div>
      </div>
    )
  }

  if (isImage) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 flex items-center justify-center p-4 overflow-auto">
          <img src={previewUrl} alt={fileName} className="max-w-full max-h-full object-contain" />
        </div>
      </div>
    )
  }

  if (isPdf) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <iframe src={previewUrl} className="flex-1 w-full" title={fileName} />
      </div>
    )
  }

  if (isHtml) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <iframe
          src={previewUrl}
          className="flex-1 w-full border-0"
          title={fileName}
          sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
        />
      </div>
    )
  }

  if (isOffice) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 overflow-hidden">
          <OfficeFilePreview key={`oo-lf-${editorKey}`} filePath={filePath} space={space} cosUrl={cosUrl} />
        </div>
      </div>
    )
  }

  if (isMd) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="flex items-center justify-center h-full text-gray-400"><div className="text-2xl animate-spin">⏳</div></div>
          ) : error ? (
            <div className="p-4 text-red-500 text-sm">{error}</div>
          ) : (
            <div
              className="markdown-body p-6 max-w-4xl"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(textContent) }}
            />
          )}
        </div>
      </div>
    )
  }

  if (isText) {
    return (
      <div className="flex flex-col h-full">
        <Header />
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="flex items-center justify-center h-full text-gray-400"><div className="text-2xl animate-spin">⏳</div></div>
          ) : error ? (
            <div className="p-4 text-red-500 text-sm">{error}</div>
          ) : (
            <pre className="p-4 text-xs text-gray-700 whitespace-pre-wrap break-words font-mono leading-relaxed">{textContent}</pre>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      <Header />
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <Empty
            icon={<span style={{ fontSize: 40 }}>📎</span>}
            description={
              <div>
                <div>不支持预览此文件格式</div>
                <Text type="secondary" style={{ fontSize: 12 }}>{fileName}</Text>
              </div>
            }
          />
          <a href={downloadUrl} style={{ textDecoration: 'none', marginTop: 12, display: 'inline-block' }}>
            <Button type="primary" size="small" icon={<IconDownload />}>下载文件</Button>
          </a>
        </div>
      </div>
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Main Page: Three-Panel Resizable Layout
   (File Tree | File Preview | File Info)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
export default function LocalFilesPage({ defaultSpace }: { defaultSpace?: string } = {}) {
  const [selectedFile, setSelectedFile] = useState<{ path: string; space: string; cosUrl?: string }>(() => {
    if (defaultSpace) return { path: '', space: defaultSpace }
    try {
      const saved = localStorage.getItem('lf_selectedFile')
      if (saved) {
        const parsed = JSON.parse(saved)
        return { path: '', space: parsed.space || 'personal' }
      }
    } catch { /* ignore */ }
    return { path: '', space: 'personal' }
  })
  const [refreshKey, setRefreshKey] = useState(0)
  const [editorKey, setEditorKey] = useState(0)

  const [paneSizes, setPaneSizes] = useState<string[]>(() => {
    const saved = localStorage.getItem('lf_paneSizes')
    if (saved) { try { return JSON.parse(saved) } catch { /* ignore */ } }
    return ['260px', '1fr', '280px']
  })

  useEffect(() => {
    localStorage.setItem('lf_selectedFile', JSON.stringify(selectedFile))
  }, [selectedFile])

  const handleFileSelect = useCallback((path: string, space: string, cosUrl?: string) => {
    setSelectedFile({ path, space, cosUrl })
    setEditorKey(k => k + 1)
  }, [])

  const handleFileClose = useCallback(() => {
    setSelectedFile({ path: '', space: 'personal', cosUrl: undefined })
  }, [])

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
            localStorage.setItem('lf_paneSizes', JSON.stringify(sizes))
          }
        }
      }}
      panes={[
        {
          size: paneSizes[0] || '260px',
          min: '180px',
          max: '450px',
          content: (
            <div className="h-full bg-white overflow-hidden">
              <FileTreePanel
                onSelect={handleFileSelect}
                selectedPath={selectedFile.path ? `${selectedFile.space}:${selectedFile.path}` : ''}
                refreshKey={refreshKey}
                onRefresh={() => setRefreshKey(k => k + 1)}
                defaultSpace={defaultSpace}
              />
            </div>
          ),
        },
        {
          content: (
            <div className="h-full bg-white overflow-hidden">
              <ErrorBoundary fallbackLabel="文件预览出错">
                <FilePreview
                  filePath={selectedFile.path}
                  space={selectedFile.space}
                  cosUrl={selectedFile.cosUrl}
                  onClose={handleFileClose}
                  editorKey={editorKey}
                />
              </ErrorBoundary>
            </div>
          ),
        },
        {
          size: paneSizes[2] || '280px',
          min: '200px',
          max: '400px',
          content: (
            <div className="h-full bg-gray-50/50 overflow-auto">
              <ErrorBoundary fallbackLabel="文件信息加载出错">
                <FileInfoPanel filePath={selectedFile.path} space={selectedFile.space} />
              </ErrorBoundary>
            </div>
          ),
        },
      ]}
    />
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   File Tree Panel (exact same logic as AiChatPage's FileTree)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function FileTreePanel({ onSelect, selectedPath, refreshKey, onRefresh, defaultSpace }: {
  onSelect: (path: string, space: string, cosUrl?: string) => void
  selectedPath: string
  refreshKey: number
  onRefresh: () => void
  defaultSpace?: string
}) {
  const space = defaultSpace || 'personal'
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
  const [copiedPath, setCopiedPath] = useState<string | null>(null)
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set())
  const [selectedDirPath, setSelectedDirPath] = useState<string>('')
  const lastClickedPathRef = useRef<string>('')
  const treeContainerRef = useRef<HTMLDivElement>(null)
  const newFolderRef = useRef<HTMLInputElement>(null)

  const handleCopy = (fullPath: string) => {
    setCopiedPath(fullPath)
    Message.info('已复制，右键目标文件夹粘贴')
  }

  const handlePaste = async (destDir: string) => {
    if (!copiedPath) return
    try {
      await api('/api/files/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, src: copiedPath, dest: destDir }),
      })
      setCopiedPath(null)
      loadRoot(space)
      onRefresh()
      Message.success('粘贴成功')
    } catch (err: any) {
      Message.error(`粘贴失败：${err.message || '未知错误'}`)
    }
  }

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
      setRootItems(data.items ?? [])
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
      setUploading(true)
      setUploadCount(files.length)
      try {
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          const formData = new FormData()
          formData.append('file', files[i])
          await apiUpload(`/api/files/upload?space=${space}&path=${encodeURIComponent(selectedDirPath)}`, formData)
        }
        loadRoot(space)
        onRefresh()
      } catch (err: any) {
        console.error('[LocalFiles] 上传失败:', err.message)
      }
      finally { setUploading(false); setUploadCount(0) }
    }
    input.click()
  }

  const triggerFolderUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.setAttribute('webkitdirectory', '')
    input.setAttribute('directory', '')
    input.setAttribute('mozdirectory', '')
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const files = Array.from(input.files)
      setUploading(true)
      setUploadCount(files.length)
      try {
        const dirsToCreate = new Set<string>()
        for (const f of files) {
          const relPath = (f as any).webkitRelativePath || f.name
          const parts = relPath.split('/')
          parts.pop()
          let current = ''
          for (const seg of parts) {
            current = current ? `${current}/${seg}` : seg
            dirsToCreate.add(current)
          }
        }
        const sortedDirs = Array.from(dirsToCreate).sort()
        for (const dir of sortedDirs) {
          const lastSlash = dir.lastIndexOf('/')
          const parentPath = lastSlash > 0 ? dir.slice(0, lastSlash) : ''
          const dirName = lastSlash > 0 ? dir.slice(lastSlash + 1) : dir
          const mkdirParent = selectedDirPath ? (parentPath ? `${selectedDirPath}/${parentPath}` : selectedDirPath) : parentPath
          await api('/api/files/mkdir', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: mkdirParent, name: dirName, space }),
          }).catch(() => {})
        }
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          const relPath = (files[i] as any).webkitRelativePath || files[i].name
          const parts = relPath.split('/')
          parts.pop()
          const uploadDir = selectedDirPath ? `${selectedDirPath}/${parts.join('/')}` : parts.join('/')
          const formData = new FormData()
          formData.append('file', files[i])
          await apiUpload(`/api/files/upload?space=${space}&path=${encodeURIComponent(uploadDir)}`, formData)
        }
        loadRoot(space)
        onRefresh()
      } catch (err: any) {
        console.error('[LocalFiles] 文件夹上传失败:', err.message)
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

  const handleToggleSelect = useCallback((fullPath: string, e: React.MouseEvent) => {
    e.stopPropagation()
    lastClickedPathRef.current = fullPath
    setSelectedItems(prev => {
      const next = new Set(prev)
      if (next.has(fullPath)) next.delete(fullPath)
      else next.add(fullPath)
      return next
    })
  }, [])

  const handleShiftSelect = useCallback((fullPath: string) => {
    const anchor = lastClickedPathRef.current
    if (!anchor || anchor === fullPath) {
      lastClickedPathRef.current = fullPath
      setSelectedItems(new Set([fullPath]))
      return
    }
    const container = treeContainerRef.current
    if (!container) return
    const allNodes = Array.from(container.querySelectorAll<HTMLElement>('[data-filepath]'))
    const paths = allNodes.map(n => n.dataset.filepath!)
    const startIdx = paths.indexOf(anchor)
    const endIdx = paths.indexOf(fullPath)
    if (startIdx === -1 || endIdx === -1) return
    const lo = Math.min(startIdx, endIdx)
    const hi = Math.max(startIdx, endIdx)
    const rangePaths = paths.slice(lo, hi + 1).filter((_, i) => {
      const el = allNodes[lo + i]
      return el && el.dataset.isdir !== 'true'
    })
    setSelectedItems(new Set(rangePaths))
  }, [])

  const handleSelectDir = useCallback((dirPath: string) => {
    setSelectedDirPath(dirPath)
    setSelectedItems(new Set())
  }, [])

  const handleDragStart = (e: React.DragEvent, fullPath: string, isMultiSelected?: boolean) => {
    if (isMultiSelected && selectedItems.size > 1) {
      const paths = Array.from(selectedItems)
      e.dataTransfer.setData('text/plain', JSON.stringify(paths))
      setDragItemPath('__multi__')
    } else {
      e.dataTransfer.setData('text/plain', fullPath)
      setDragItemPath(fullPath)
    }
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

    const isExternalDrop = !dragItemPath && e.dataTransfer.files && e.dataTransfer.files.length > 0

    if (isExternalDrop) {
      const files = Array.from(e.dataTransfer.files)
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
        onRefresh()
      } catch (err: any) {
        console.error('[LocalFiles] 拖拽上传失败:', err.message)
      }
      finally { setUploading(false); setUploadCount(0) }
      return
    }

    const raw = e.dataTransfer.getData('text/plain') || ''
    let srcs: string[] = []
    if (dragItemPath === '__multi__') {
      try { srcs = JSON.parse(raw) } catch { srcs = [] }
    } else {
      const src = raw || dragItemPath
      if (src) srcs = [src]
    }
    if (srcs.length === 0) return
    try {
      for (const src of srcs) {
        if (src === destDir || src.startsWith(destDir + '/')) continue
        await api('/api/files/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ space, src, dest: destDir }),
        })
      }
      loadRoot(space)
      onRefresh()
      setSelectedItems(new Set())
      Message.success(`已移动 ${srcs.length} 个项目`)
    } catch (err: any) {
      console.error('[LocalFiles] 移动失败:', err)
      Message.error('移动失败: ' + (err?.message || '未知错误'))
    }
    setDragItemPath(null)
  }

  const uploadToDir = (dirPath: string) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const files = Array.from(input.files)
      setUploading(true)
      setUploadCount(files.length)
      try {
        for (let i = 0; i < files.length; i++) {
          setUploadCount(files.length - i)
          const formData = new FormData()
          formData.append('file', files[i])
          await apiUpload(`/api/files/upload?space=${space}&path=${encodeURIComponent(dirPath)}`, formData)
        }
        loadRoot(space)
        onRefresh()
      } catch (err: any) {
        console.error('[LocalFiles] 上传失败:', err.message)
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
      onRefresh()
    } catch (err: any) {
      console.error('[LocalFiles] 创建子文件夹失败:', err.message)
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
      onRefresh()
    } catch (err: any) {
      Message.error(`重命名失败：${err.message || '未知错误'}`)
    }
  }

  const handleDelete = async (fullPath: string) => {
    const name = fullPath.split('/').pop() || fullPath
    Modal.confirm({
      title: '确认删除',
      content: `确定删除 "${name}" 吗？`,
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await api(`/api/files/delete?space=${space}&path=${encodeURIComponent(fullPath)}`, { method: 'DELETE' })
          loadRoot(space)
          onRefresh()
          Message.success('已删除')
        } catch { /* ignore */ }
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
    onRefresh()
  }

  const cycleSortBy = () => {
    if (sortBy === 'name') { setSortBy('type'); setSortDir('asc') }
    else if (sortBy === 'type') { setSortBy('time'); setSortDir('desc') }
    else { setSortBy('name'); setSortDir('asc') }
  }

  const sortLabel = sortBy === 'name' ? '名称' : sortBy === 'type' ? '类型' : '时间'

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--color-border-1)', flexShrink: 0 }}>
        <div className="flex items-center gap-1" style={{ minHeight: 28 }}>
          <Text bold style={{ flex: 1, fontSize: 12 }} className="truncate">
            我的文件{selectedDirPath ? <Text type="secondary" style={{ fontSize: 10, marginLeft: 4 }}>→ {selectedDirPath.split('/').pop()}</Text> : null}
          </Text>
          {selectedDirPath && (
            <Tooltip content="取消选中文件夹（上传到根目录）" mini>
              <Button type="text" size="mini" onClick={() => setSelectedDirPath('')} style={{ padding: '0 2px', height: 20, width: 20, color: 'var(--color-text-4)' }}>
                <IconClose style={{ fontSize: 10 }} />
              </Button>
            </Tooltip>
          )}
          <Tooltip content="新建文件夹" mini>
            <Button type="text" size="mini" icon={<IconFolderAdd />} onClick={() => setShowNewFolder(!showNewFolder)} />
          </Tooltip>
          <Tooltip content="上传文件" mini>
            <Button type="text" size="mini" icon={<IconUpload />} onClick={triggerUpload} disabled={uploading} loading={uploading} />
          </Tooltip>
          <Tooltip content="上传文件夹" mini>
            <Button type="text" size="mini" icon={<IconPlus />} onClick={triggerFolderUpload} disabled={uploading} />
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

      {/* Upload progress */}
      {uploading && (
        <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--color-primary-light-3)', background: 'var(--color-primary-light-1)', flexShrink: 0 }}>
          <Space size={8} align="center">
            <Spin size={14} />
            <Text style={{ fontSize: 11, color: 'rgb(var(--primary-6))' }}>正在上传文件...（剩余 {uploadCount} 个）</Text>
          </Space>
        </div>
      )}

      {/* Tree list */}
      <div
        ref={treeContainerRef}
        className="flex-1 overflow-auto py-1"
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; setDragOverPath('__root__') }}
        onDragLeave={e => { if (e.currentTarget === e.target) setDragOverPath(null) }}
        onDrop={async e => {
          e.preventDefault()
          setDragOverPath(null)
          if (!dragItemPath && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            const files = Array.from(e.dataTransfer.files)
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
              onRefresh()
            } catch (err: any) { console.error('[LocalFiles] 拖拽上传失败:', err.message) }
            finally { setUploading(false); setUploadCount(0) }
            return
          }
          const raw = e.dataTransfer.getData('text/plain') || ''
          let srcs: string[] = []
          if (dragItemPath === '__multi__') {
            try { srcs = JSON.parse(raw) } catch { srcs = [] }
          } else {
            const src = raw || dragItemPath
            if (src && src.includes('/')) srcs = [src]
          }
          if (srcs.length === 0) return
          try {
            for (const src of srcs) {
              await api('/api/files/move', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ space, src, dest: '' }),
              })
            }
            loadRoot(space)
            onRefresh()
            setSelectedItems(new Set())
          } catch (err: any) { console.error('[LocalFiles] 移动到根目录失败:', err); Message.error('移动失败: ' + (err?.message || '')) }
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
            key={item.name}
            item={item}
            dirPath=""
            depth={0}
            space={space}
            selectedPath={selectedPath}
            filter={filter}
            sortBy={sortBy}
            sortDir={sortDir}
            onSelect={onSelect}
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
            onCopy={handleCopy}
            onPaste={handlePaste}
            copiedPath={copiedPath}
            selectedItems={selectedItems}
            onToggleSelect={handleToggleSelect}
            onSelectDir={handleSelectDir}
            onShiftSelect={handleShiftSelect}
          />
        ))}
      </div>
      {/* Multi-select indicator */}
      {selectedItems.size > 0 && (
        <div style={{ padding: '4px 8px', borderTop: '1px solid var(--color-border-1)', background: 'var(--color-primary-light-1)', flexShrink: 0 }}>
          <div className="flex items-center justify-between">
            <Text style={{ fontSize: 11, color: 'rgb(var(--primary-6))' }}>已选 {selectedItems.size} 个文件（拖拽到文件夹移动）</Text>
            <Button type="text" size="mini" onClick={() => setSelectedItems(new Set())} style={{ fontSize: 10, color: 'var(--color-text-3)' }}>取消选择</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Right Panel: File Info
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function FileInfoPanel({ filePath, space }: { filePath: string; space: string }) {
  const [info, setInfo] = useState<FileItem | null>(null)

  useEffect(() => {
    if (!filePath) { setInfo(null); return }
    const parts = filePath.split('/')
    const name = parts.pop() || ''
    const parentDir = parts.join('/')
    api<{ items: FileItem[] }>(`/api/files/list?space=${space}&path=${encodeURIComponent(parentDir)}`)
      .then(data => {
        const found = (data.items ?? []).find(i => i.name === name)
        setInfo(found || null)
      })
      .catch(() => setInfo(null))
  }, [filePath, space])

  if (!filePath || !info) {
    return (
      <div className="flex items-center justify-center h-full p-4">
        <Empty description={<Text type="secondary" style={{ fontSize: 12 }}>选择文件查看详情</Text>} />
      </div>
    )
  }

  const ext = info.name.split('.').pop()?.toLowerCase() || ''
  const isDir = info.type === 'directory'

  return (
    <div className="p-4 space-y-4">
      <div className="flex justify-center py-4">
        <FileTypeIcon name={info.name} isDir={isDir} size={64} />
      </div>
      <Descriptions
        column={1}
        size="small"
        labelStyle={{ fontSize: 12, paddingBottom: 2 }}
        valueStyle={{ fontSize: 12, paddingBottom: 8 }}
        data={[
          { label: '名称', value: <Text bold style={{ wordBreak: 'break-all' }}>{info.name}</Text> },
          { label: '类型', value: isDir ? '文件夹' : (ext.toUpperCase() + ' 文件') },
          ...(!isDir && info.size != null ? [{ label: '大小', value: formatSize(info.size) }] : []),
          ...(info.modifiedAt ? [{ label: '修改时间', value: new Date(info.modifiedAt).toLocaleString('zh-CN') }] : []),
          ...(!isDir ? [{ label: '路径', value: <Text type="secondary" style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 11 }}>{filePath}</Text> }] : []),
        ]}
      />
    </div>
  )
}
