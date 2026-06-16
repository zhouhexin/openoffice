import { useState, useEffect, useRef, useCallback } from 'react'
import { api, apiUploadWithProgress, BASE } from '../lib/api'
import { previewDeleteSourceKnowledge, deleteSourceKnowledge } from './wiki/wikiApi'

type FileItem = {
  name: string
  type: 'file' | 'directory'
  size?: number
  mimeType?: string
  modifiedAt: string
  cosUrl?: string
}

type Props = {
  space: 'personal' | 'shared'
  title: string
}

type ViewMode = 'icon' | 'list' | 'column'

/* ── File type icon colors ── */
const EXT_COLORS: Record<string, [string, string]> = {
  docx: ['#185ABD', 'W'], doc: ['#185ABD', 'W'],
  xlsx: ['#107C41', 'X'], xls: ['#107C41', 'X'],
  pptx: ['#C43E1C', 'P'], ppt: ['#C43E1C', 'P'],
  pdf: ['#E5252A', 'PDF'],
  png: ['#7C3AED', 'PNG'], jpg: ['#7C3AED', 'JPG'], jpeg: ['#7C3AED', 'JPG'],
  gif: ['#7C3AED', 'GIF'], webp: ['#7C3AED', 'IMG'], svg: ['#7C3AED', 'SVG'],
  html: ['#E44D26', 'HTML'], htm: ['#E44D26', 'HTML'],
  css: ['#264DE4', 'CSS'], js: ['#F0DB4F', 'JS'], ts: ['#3178C6', 'TS'],
  json: ['#0E7490', 'JSON'], csv: ['#059669', 'CSV'], xml: ['#0E7490', 'XML'],
  txt: ['#6B7280', 'TXT'], md: ['#6B7280', 'MD'], log: ['#6B7280', 'LOG'],
  zip: ['#78716C', 'ZIP'], rar: ['#78716C', 'RAR'],
}

function FinderFileIcon({ name, isDir, size = 48 }: { name: string; isDir?: boolean; size?: number }) {
  if (isDir) {
    return (
      <svg style={{ width: size, height: size }} viewBox="0 0 48 44" fill="none">
        <path d="M2 10A6 6 0 018 4h8l5 5h19a6 6 0 016 6v19a6 6 0 01-6 6H8a6 6 0 01-6-6V10z" fill="#FCD34D"/>
        <path d="M2 17h44v17a6 6 0 01-6 6H8a6 6 0 01-6-6V17z" fill="#F59E0B"/>
      </svg>
    )
  }
  const ext = name.split('.').pop()?.toLowerCase() || ''
  const [color, label] = EXT_COLORS[ext] || ['#9CA3AF', ext.slice(0, 4).toUpperCase() || 'FILE']
  const fs = size < 30 ? (label.length > 3 ? 4.2 : 5.5) : (label.length > 3 ? 8 : label.length > 2 ? 9 : 10)
  const vb = size < 30 ? '0 0 16 20' : '0 0 40 50'
  if (size < 30) {
    return (
      <svg style={{ width: size, height: size }} viewBox={vb} fill="none">
        <path d="M2 .5h8.38L16 6.12V18a2 2 0 01-2 2H2a2 2 0 01-2-2V2.5A2 2 0 012 .5z" fill="#F8FAFC" stroke="#E2E8F0" strokeWidth=".6"/>
        <path d="M10.38.5L16 6.12h-3.62a2 2 0 01-2-2V.5z" fill="#E2E8F0"/>
        <path d="M0 13h16v5a2 2 0 01-2 2H2a2 2 0 01-2-2v-5z" fill={color}/>
        <text x="8" y="18" textAnchor="middle" fontSize={fs} fill="white" fontWeight="700" fontFamily="Arial,sans-serif">{label}</text>
      </svg>
    )
  }
  return (
    <svg style={{ width: size, height: size }} viewBox={vb} fill="none">
      <path d="M5 1h20l14 14v30a5 5 0 01-5 5H5a5 5 0 01-5-5V6a5 5 0 015-5z" fill="#F8FAFC" stroke="#E2E8F0" strokeWidth="1"/>
      <path d="M25 1l14 14H30a5 5 0 01-5-5V1z" fill="#E2E8F0"/>
      <path d="M0 33h40v12a5 5 0 01-5 5H5a5 5 0 01-5-5V33z" fill={color}/>
      <text x="20" y="44" textAnchor="middle" fontSize={fs} fill="white" fontWeight="700" fontFamily="Arial,sans-serif">{label}</text>
    </svg>
  )
}

/* ── View mode toolbar icons ── */
function ViewSwitcher({ mode, onChange }: { mode: ViewMode; onChange: (m: ViewMode) => void }) {
  const modes: { key: ViewMode; title: string; icon: React.ReactNode }[] = [
    {
      key: 'icon', title: '图标视图',
      icon: <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="1" width="6" height="6" rx="1"/><rect x="9" y="1" width="6" height="6" rx="1"/><rect x="1" y="9" width="6" height="6" rx="1"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>,
    },
    {
      key: 'list', title: '列表视图',
      icon: <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor"><rect x="0" y="1" width="16" height="2.5" rx="0.5"/><rect x="0" y="5.5" width="16" height="2.5" rx="0.5"/><rect x="0" y="10" width="16" height="2.5" rx="0.5"/><rect x="0" y="13.5" width="10" height="2.5" rx="0.5"/></svg>,
    },
    {
      key: 'column', title: '分栏视图',
      icon: <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor"><rect x="0" y="0" width="4.5" height="16" rx="0.5"/><rect x="5.75" y="0" width="4.5" height="16" rx="0.5"/><rect x="11.5" y="0" width="4.5" height="16" rx="0.5"/></svg>,
    },
  ]
  return (
    <div className="flex bg-gray-100 rounded-lg p-0.5">
      {modes.map(m => (
        <button
          key={m.key}
          onClick={() => onChange(m.key)}
          className={`p-1.5 rounded-md transition ${mode === m.key ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title={m.title}
        >{m.icon}</button>
      ))}
    </div>
  )
}

/* ── Column view pane (single column in multi-column browser) ── */
function ColumnPane({ space, dirPath, selectedName, onSelect, onNavigate, onDragStart, onDropOnDir, onDelete, onRename, refreshCounter }: {
  space: string
  dirPath: string
  selectedName: string | null
  onSelect: (item: FileItem) => void
  onNavigate: (item: FileItem) => void
  onDragStart: (e: React.DragEvent, fullPath: string) => void
  onDropOnDir: (e: React.DragEvent, destDir: string) => void
  onDelete: (fullPath: string) => void
  onRename: (fullPath: string, newName: string) => void
  refreshCounter: number
}) {
  const [items, setItems] = useState<FileItem[]>([])
  const [loading, setLoading] = useState(true)
  const [dragOverName, setDragOverName] = useState<string | null>(null)
  const [renamingName, setRenamingName] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const colRenameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renamingName && colRenameRef.current) {
      colRenameRef.current.focus()
      colRenameRef.current.select()
    }
  }, [renamingName])

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const data = await api<{ items: FileItem[] }>(`/api/files/list?space=${space}&path=${encodeURIComponent(dirPath)}`)
        if (!cancelled) {
          setItems(data.items.sort((a, b) => {
            if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
            return a.name.localeCompare(b.name)
          }))
        }
      } catch { if (!cancelled) setItems([]) }
      finally { if (!cancelled) setLoading(false) }
    }
    load()
    return () => { cancelled = true }
  }, [space, dirPath, refreshCounter])

  if (loading) return <div className="w-52 shrink-0 border-r border-gray-200 flex items-center justify-center text-xs text-gray-400">加载中...</div>

  return (
    <div
      className="w-52 shrink-0 border-r border-gray-200 overflow-y-auto"
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }}
      onDrop={e => { e.preventDefault(); setDragOverName(null); onDropOnDir(e, dirPath) }}
    >
      {items.length === 0 ? (
        <div className="p-3 text-xs text-gray-400 text-center">空</div>
      ) : items.map(item => {
        const itemPath = dirPath ? `${dirPath}/${item.name}` : item.name
        const isDir = item.type === 'directory'
        const isSelected = selectedName === item.name
        const isDragOver = dragOverName === item.name && isDir
        return (
          <div
            key={item.name}
            draggable
            onDragStart={e => { e.stopPropagation(); onDragStart(e, itemPath) }}
            onDragOver={isDir ? e => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setDragOverName(item.name) } : undefined}
            onDragLeave={isDir ? () => setDragOverName(null) : undefined}
            onDrop={isDir ? e => { e.preventDefault(); e.stopPropagation(); setDragOverName(null); onDropOnDir(e, itemPath) } : undefined}
            onClick={() => { onSelect(item); if (isDir) onNavigate(item) }}
            className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-[13px] transition-colors cursor-pointer select-none group/col
              ${isSelected ? 'bg-blue-500 text-white' : isDragOver ? 'bg-blue-100 outline outline-1 outline-blue-400' : 'hover:bg-gray-100 text-gray-700'}`}
          >
            <FinderFileIcon name={item.name} isDir={isDir} size={18} />
            {renamingName === item.name ? (
              <input
                ref={colRenameRef}
                value={renameValue}
                onChange={e => setRenameValue(e.target.value)}
                onBlur={() => {
                  const trimmed = renameValue.trim()
                  if (trimmed && trimmed !== item.name) onRename(itemPath, trimmed)
                  setRenamingName(null)
                }}
                onKeyDown={e => {
                  e.stopPropagation()
                  if (e.key === 'Enter') { const t = renameValue.trim(); if (t && t !== item.name) onRename(itemPath, t); setRenamingName(null) }
                  if (e.key === 'Escape') setRenamingName(null)
                }}
                onClick={e => e.stopPropagation()}
                className="truncate flex-1 text-xs border border-blue-400 rounded px-1 py-0 outline-none bg-white text-gray-800 min-w-0"
              />
            ) : (
              <span className="truncate flex-1">{item.name}</span>
            )}
            <button
              onClick={e => { e.stopPropagation(); setRenameValue(item.name); setRenamingName(item.name) }}
              className={`shrink-0 p-0.5 rounded opacity-0 group-hover/col:opacity-100 transition ${isSelected ? 'text-white/60 hover:text-white' : 'text-gray-300 hover:text-blue-500'}`}
              title="重命名"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10"/></svg>
            </button>
            <button
              onClick={e => { e.stopPropagation(); onDelete(itemPath) }}
              className={`shrink-0 p-0.5 rounded opacity-0 group-hover/col:opacity-100 transition ${isSelected ? 'text-white/60 hover:text-white' : 'text-gray-300 hover:text-red-500'}`}
              title="删除"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
            {isDir && (
              <svg className={`w-3 h-3 shrink-0 ${isSelected ? 'text-white/70' : 'text-gray-300'}`} viewBox="0 0 16 16" fill="currentColor">
                <path d="M6 4l4 4-4 4V4z"/>
              </svg>
            )}
          </div>
        )
      })}
    </div>
  )
}

/* ── Expandable tree node for list view (Mac Finder style) ── */
function FinderListTreeNode({ item, dirPath, depth, space, dragOverPath, onDragOverDir, onDragLeaveDir, onDropOnDir, onDragStart, onDragEnd, onPreview, onDownload, onDelete, onRename, formatSize, formatDate, refreshCounter, selectMode, selectedNames, onToggleSelect }: {
  item: FileItem
  dirPath: string
  depth: number
  space: string
  dragOverPath: string | null
  onDragOverDir: (e: React.DragEvent, fullPath: string) => void
  onDragLeaveDir: () => void
  onDropOnDir: (e: React.DragEvent, fullPath: string) => void
  onDragStart: (e: React.DragEvent, fullPath: string) => void
  onDragEnd: () => void
  onPreview: (name: string, dirPath: string, mimeType?: string) => void
  onDownload: (name: string, dirPath: string) => void
  onDelete: (name: string, dirPath: string) => void
  onRename: (name: string, dirPath: string, newName: string) => void
  formatSize: (bytes?: number) => string
  formatDate: (d: string) => string
  refreshCounter: number
  selectMode?: boolean
  selectedNames?: Set<string>
  onToggleSelect?: (name: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FileItem[]>([])
  const [loadingChildren, setLoadingChildren] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  const startRename = (e: React.MouseEvent) => {
    e.stopPropagation()
    setRenameValue(item.name)
    setRenaming(true)
    setTimeout(() => { renameInputRef.current?.focus(); renameInputRef.current?.select() }, 50)
  }

  const submitRename = () => {
    const trimmed = renameValue.trim()
    if (trimmed && trimmed !== item.name) onRename(item.name, dirPath, trimmed)
    setRenaming(false)
  }

  const itemPath = dirPath ? `${dirPath}/${item.name}` : item.name
  const isDir = item.type === 'directory'
  const isDragOver = dragOverPath === itemPath
  const ext = item.name.split('.').pop()?.toLowerCase() || ''
  const typeLabel = isDir ? '文件夹' : (ext.toUpperCase() + ' 文件')

  const loadChildren = useCallback(async () => {
    setLoadingChildren(true)
    try {
      const data = await api<{ items: FileItem[] }>(`/api/files/list?space=${space}&path=${encodeURIComponent(itemPath)}`)
      setChildren(data.items.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
        return a.name.localeCompare(b.name)
      }))
    } catch { setChildren([]) }
    finally { setLoadingChildren(false) }
  }, [space, itemPath])

  useEffect(() => {
    if (expanded && isDir) loadChildren()
  }, [expanded, isDir, loadChildren, refreshCounter])

  const handleClick = () => {
    if (isDir) setExpanded(prev => !prev)
    else onPreview(item.name, dirPath, item.mimeType)
  }

  const indent = depth * 20

  return (
    <>
      <div
        draggable
        onDragStart={e => onDragStart(e, itemPath)}
        onDragEnd={onDragEnd}
        onDragOver={isDir ? e => onDragOverDir(e, itemPath) : undefined}
        onDragLeave={isDir ? onDragLeaveDir : undefined}
        onDrop={isDir ? e => onDropOnDir(e, itemPath) : undefined}
        className={`flex items-center py-2 border-b border-gray-100 last:border-b-0 group text-sm cursor-pointer select-none transition-colors
          ${isDragOver ? 'bg-blue-50 outline outline-1 outline-blue-400' : 'hover:bg-gray-50/80'}`}
        style={{ paddingLeft: indent + 12 }}
      >
        {/* Select checkbox */}
        {selectMode && depth === 0 && onToggleSelect && (
          <button
            onClick={e => { e.stopPropagation(); onToggleSelect(item.name) }}
            className={`w-5 h-5 rounded border-2 flex items-center justify-center text-xs mr-2 shrink-0 ${selectedNames?.has(item.name) ? 'bg-blue-500 border-blue-500 text-white' : 'border-gray-300 bg-white hover:border-blue-400'}`}
          >
            {selectedNames?.has(item.name) && '✓'}
          </button>
        )}
        {/* Expand arrow */}
        <span className="w-5 h-5 flex items-center justify-center shrink-0 mr-0.5" onClick={e => { e.stopPropagation(); if (isDir) setExpanded(prev => !prev) }}>
          {isDir ? (
            <svg className={`w-3 h-3 text-gray-400 transition-transform ${expanded ? 'rotate-90' : ''}`} viewBox="0 0 16 16" fill="currentColor">
              <path d="M6 4l4 4-4 4V4z"/>
            </svg>
          ) : null}
        </span>
        {/* Icon + Name (clickable) */}
        <button onClick={handleClick} className="flex items-center gap-2 flex-1 min-w-0 text-left">
          <FinderFileIcon name={item.name} isDir={isDir} size={20} />
          {renaming ? (
            <input
              ref={renameInputRef}
              value={renameValue}
              onChange={e => setRenameValue(e.target.value)}
              onBlur={submitRename}
              onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') setRenaming(false) }}
              onClick={e => e.stopPropagation()}
              className="flex-1 min-w-0 text-sm border border-blue-400 rounded px-1 py-0 outline-none bg-white"
            />
          ) : (
            <span className="truncate text-gray-800">{item.name}</span>
          )}
        </button>
        {/* Metadata columns */}
        <span className="w-24 text-right text-xs text-gray-400 shrink-0">{item.type === 'file' ? formatSize(item.size) : '--'}</span>
        <span className="w-20 text-center text-xs text-gray-400 shrink-0">{typeLabel}</span>
        <span className="w-40 text-right text-xs text-gray-400 shrink-0">{formatDate(item.modifiedAt)}</span>
        {/* Actions */}
        <div className="w-20 flex justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0 pr-2">
          {item.type === 'file' && (
            <button onClick={e => { e.stopPropagation(); onDownload(item.name, dirPath) }} className="p-1 text-gray-400 hover:text-blue-600 rounded" title="下载">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"/></svg>
            </button>
          )}
          <button onClick={startRename} className="p-1 text-gray-400 hover:text-blue-600 rounded" title="重命名">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10"/></svg>
          </button>
          <button onClick={e => { e.stopPropagation(); onDelete(item.name, dirPath) }} className="p-1 text-gray-400 hover:text-red-600 rounded" title="删除">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"/></svg>
          </button>
        </div>
      </div>
      {/* Expanded children */}
      {isDir && expanded && (
        loadingChildren ? (
          <div style={{ paddingLeft: indent + 40 }} className="py-2 text-xs text-gray-400">加载中...</div>
        ) : children.length === 0 ? (
          <div style={{ paddingLeft: indent + 40 }} className="py-2 text-xs text-gray-400">空文件夹</div>
        ) : children.map(child => (
          <FinderListTreeNode
            key={child.name}
            item={child}
            dirPath={itemPath}
            depth={depth + 1}
            space={space}
            dragOverPath={dragOverPath}
            onDragOverDir={onDragOverDir}
            onDragLeaveDir={onDragLeaveDir}
            onDropOnDir={onDropOnDir}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onPreview={onPreview}
            onDownload={onDownload}
            onDelete={onDelete}
            onRename={onRename}
            formatSize={formatSize}
            formatDate={formatDate}
            refreshCounter={refreshCounter}
          />
        ))
      )}
    </>
  )
}

/* ── Main Component ── */
export default function FileBrowser({ space, title }: Props) {
  const [items, setItems] = useState<FileItem[]>([])
  const [currentPath, setCurrentPath] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showNewDir, setShowNewDir] = useState(false)
  const [newDirName, setNewDirName] = useState('')
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewName, setPreviewName] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    return (localStorage.getItem('fb_viewMode') as ViewMode) || 'icon'
  })
  const [columnPaths, setColumnPaths] = useState<string[]>([''])
  const [columnSelections, setColumnSelections] = useState<Record<string, string>>({})
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)
  const [dragItemPath, setDragItemPath] = useState<string | null>(null)
  const [refreshCounter, setRefreshCounter] = useState(0)
  // fileInputRef removed - using programmatic input creation
  const columnScrollRef = useRef<HTMLDivElement>(null)
  const [uploadState, setUploadState] = useState<{
    active: boolean
    files: { name: string; progress: number; status: 'uploading' | 'done' | 'error'; error?: string }[]
  }>({ active: false, files: [] })
  const [dragOver, setDragOver] = useState(false)
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set())
  const [selectMode, setSelectMode] = useState(false)

  const loadFiles = useCallback(async (path: string) => {
    setLoading(true)
    setError('')
    try {
      const data = await api<{ items: FileItem[] }>(
        `/api/files/list?space=${space}&path=${encodeURIComponent(path)}`
      )
      setItems(data.items.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
        return a.name.localeCompare(b.name)
      }))
      setCurrentPath(path)
      setSelectedNames(new Set())
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [space])

  useEffect(() => {
    loadFiles('')
    setColumnPaths([''])
    setColumnSelections({})
  }, [space, loadFiles])

  const navigateTo = (name: string) => {
    const newPath = currentPath ? `${currentPath}/${name}` : name
    loadFiles(newPath)
  }

  const navigateUp = () => {
    const parts = currentPath.split('/')
    parts.pop()
    loadFiles(parts.join('/'))
  }

  const doUploadFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList)
    if (arr.length === 0) return
    const initial = arr.map(f => ({ name: f.name, progress: 0, status: 'uploading' as const }))
    setUploadState({ active: true, files: initial })

    for (let i = 0; i < arr.length; i++) {
      const fd = new FormData()
      fd.append('file', arr[i])
      try {
        const { promise } = apiUploadWithProgress(
          `/api/files/upload?space=${space}&path=${encodeURIComponent(currentPath)}`,
          fd,
          (pct) => setUploadState(prev => ({
            ...prev,
            files: prev.files.map((f, idx) => idx === i ? { ...f, progress: pct } : f),
          })),
        )
        await promise
        setUploadState(prev => ({
          ...prev,
          files: prev.files.map((f, idx) => idx === i ? { ...f, progress: 100, status: 'done' } : f),
        }))
      } catch (err: any) {
        setUploadState(prev => ({
          ...prev,
          files: prev.files.map((f, idx) => idx === i ? { ...f, status: 'error', error: err.message } : f),
        }))
      }
    }
    loadFiles(currentPath)
    setTimeout(() => setUploadState({ active: false, files: [] }), 2500)
  }

  const triggerUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = () => {
      if (input.files && input.files.length > 0) doUploadFiles(input.files)
    }
    input.click()
  }

  const triggerFolderUpload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    ;(input as any).webkitdirectory = true
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) return
      const files = Array.from(input.files)
      const initial = files.map(f => ({ name: f.name, progress: 0, status: 'uploading' as const }))
      setUploadState({ active: true, files: initial })
      try {
        const dirsToCreate = new Set<string>()
        for (const f of files) {
          const relPath = (f as any).webkitRelativePath || f.name
          const parts = relPath.split('/')
          parts.pop()
          let cur = currentPath
          for (const seg of parts) {
            cur = cur ? `${cur}/${seg}` : seg
            dirsToCreate.add(cur)
          }
        }
        const sortedDirs = Array.from(dirsToCreate).sort()
        for (const dir of sortedDirs) {
          const lastSlash = dir.lastIndexOf('/')
          const parentPath = lastSlash > 0 ? dir.slice(0, lastSlash) : ''
          const dirName = lastSlash > 0 ? dir.slice(lastSlash + 1) : dir
          await api('/api/files/mkdir?space=' + space, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: parentPath, name: dirName }),
          }).catch(() => {})
        }
        for (let i = 0; i < files.length; i++) {
          const relPath = (files[i] as any).webkitRelativePath || files[i].name
          const parts = relPath.split('/')
          parts.pop()
          const uploadDir = currentPath
            ? `${currentPath}/${parts.join('/')}`
            : parts.join('/')
          const fd = new FormData()
          fd.append('file', files[i])
          try {
            const { promise } = apiUploadWithProgress(
              `/api/files/upload?space=${space}&path=${encodeURIComponent(uploadDir)}`,
              fd,
              (pct) => setUploadState(prev => ({
                ...prev,
                files: prev.files.map((f, idx) => idx === i ? { ...f, progress: pct } : f),
              })),
            )
            await promise
            setUploadState(prev => ({
              ...prev,
              files: prev.files.map((f, idx) => idx === i ? { ...f, progress: 100, status: 'done' } : f),
            }))
          } catch (err: any) {
            setUploadState(prev => ({
              ...prev,
              files: prev.files.map((f, idx) => idx === i ? { ...f, status: 'error', error: err.message } : f),
            }))
          }
        }
        loadFiles(currentPath)
      } catch (err: any) {
        console.error('[FileBrowser] 文件夹上传失败:', err.message)
      }
      setTimeout(() => setUploadState({ active: false, files: [] }), 2500)
    }
    input.click()
  }

  const handleDropUpload = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = e.dataTransfer.files
    if (files.length > 0) await doUploadFiles(files)
  }

  const handleCreateDir = async () => {
    if (!newDirName.trim()) return
    try {
      await api('/api/files/mkdir?space=' + space, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: currentPath, name: newDirName.trim() }),
      })
      setNewDirName('')
      setShowNewDir(false)
      loadFiles(currentPath)
    } catch (err: any) {
      setError(err.message)
    }
  }

  const getWikiScope = () => space === 'personal' ? 'user' : 'project'

  const shouldSyncDeleteKnowledge = async (paths: string[]) => {
    try {
      const preview = await previewDeleteSourceKnowledge(paths, getWikiScope())
      if (!preview.deletedPages.length) return false
      const relatedCount = preview.relatedPagesUpdated.length
      return confirm(`检测到这 ${paths.length} 个原始资料已学习到知识库，将影响 ${preview.deletedPages.length} 个知识页面${relatedCount ? `，并有 ${relatedCount} 个页面引用了这些资料` : ''}。\n\n是否同步删除知识库内相关资料，并清理其他页面中的关联引用？`)
    } catch (err: any) {
      setError(err.message || '检查已学习资料失败')
      return false
    }
  }

  const syncDeleteKnowledge = async (paths: string[]) => {
    const result = await deleteSourceKnowledge(paths, getWikiScope())
    window.dispatchEvent(new CustomEvent('ingest:complete', { detail: { scope: getWikiScope() } }))
    if (result.deletedPages.length || result.relatedPagesUpdated.length || result.llmPagesUpdated.length) {
      alert(`知识库已同步更新：删除 ${result.deletedPages.length} 个知识页，清理 ${result.relatedPagesUpdated.length} 个关联页面，AI 修正 ${result.llmPagesUpdated.length} 个页面。`)
    }
  }

  const handleDelete = async (name: string) => {
    if (!confirm(`确定删除 "${name}" 吗？`)) return
    const filePath = currentPath ? `${currentPath}/${name}` : name
    const syncKnowledge = await shouldSyncDeleteKnowledge([filePath])
    try {
      await api(`/api/files/delete?space=${space}&path=${encodeURIComponent(filePath)}`, { method: 'DELETE' })
      if (syncKnowledge) await syncDeleteKnowledge([filePath])
      loadFiles(currentPath)
    } catch (err: any) {
      setError(err.message)
    }
  }

  const toggleSelectItem = (name: string) => {
    setSelectedNames(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedNames.size === items.length) {
      setSelectedNames(new Set())
    } else {
      setSelectedNames(new Set(items.map(i => i.name)))
    }
  }

  const handleBatchDelete = async () => {
    if (selectedNames.size === 0) return
    const names = Array.from(selectedNames)
    if (!confirm(`确定删除选中的 ${names.length} 个文件/文件夹吗？`)) return
    const paths = names.map(n => currentPath ? `${currentPath}/${n}` : n)
    const syncKnowledge = await shouldSyncDeleteKnowledge(paths)
    try {
      await api('/api/files/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, paths }),
      })
      if (syncKnowledge) await syncDeleteKnowledge(paths)
      setSelectedNames(new Set())
      setSelectMode(false)
      loadFiles(currentPath)
    } catch (err: any) {
      setError(err.message)
    }
  }

  const handleDownload = (name: string) => {
    const item = items.find(i => i.name === name)
    if (item?.cosUrl) { window.open(item.cosUrl); return }
    const filePath = currentPath ? `${currentPath}/${name}` : name
    const token = localStorage.getItem('token')
    window.open(`${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`)
  }

  const handlePreview = (name: string, mimeType?: string) => {
    const item = items.find(i => i.name === name)
    if (item?.cosUrl) {
      if (mimeType?.startsWith('image/') || mimeType?.startsWith('text/') || mimeType === 'application/pdf') {
        setPreviewUrl(item.cosUrl)
        setPreviewName(name)
      } else {
        window.open(item.cosUrl)
      }
      return
    }
    const filePath = currentPath ? `${currentPath}/${name}` : name
    const token = localStorage.getItem('token')
    if (mimeType?.startsWith('image/') || mimeType?.startsWith('text/') || mimeType === 'application/pdf') {
      setPreviewUrl(`${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`)
      setPreviewName(name)
    } else {
      handleDownload(name)
    }
  }

  const handleItemClick = (item: FileItem) => {
    if (item.type === 'directory') navigateTo(item.name)
    else handlePreview(item.name, item.mimeType)
  }

  /* ── Drag & drop for list view ── */
  const handleListDragStart = (e: React.DragEvent, fullPath: string) => {
    setDragItemPath(fullPath)
    e.dataTransfer.setData('text/plain', fullPath)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleListDragOverDir = (e: React.DragEvent, fullPath: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOverPath(fullPath)
  }

  const handleListDropOnDir = async (e: React.DragEvent, destDir: string) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverPath(null)
    const src = e.dataTransfer.getData('text/plain') || dragItemPath
    if (!src) return
    if (src === destDir || src.startsWith(destDir + '/')) return
    try {
      await api('/api/files/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, src, dest: destDir }),
      })
      setRefreshCounter(c => c + 1)
      loadFiles(currentPath)
    } catch { /* ignore */ }
    setDragItemPath(null)
  }

  const handleListDropOnRoot = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOverPath(null)
    const src = e.dataTransfer.getData('text/plain') || dragItemPath
    if (!src || !src.includes('/')) return
    try {
      await api('/api/files/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, src, dest: '' }),
      })
      setRefreshCounter(c => c + 1)
      loadFiles(currentPath)
    } catch { /* ignore */ }
    setDragItemPath(null)
  }

  /* ── Tree-aware preview/download/delete (list view passes dirPath) ── */
  const handleTreePreview = (name: string, dirPath: string, mimeType?: string) => {
    const filePath = dirPath ? `${dirPath}/${name}` : name
    const token = localStorage.getItem('token')
    if (mimeType?.startsWith('image/') || mimeType?.startsWith('text/') || mimeType === 'application/pdf') {
      setPreviewUrl(`${BASE}/api/files/preview?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`)
      setPreviewName(name)
    } else {
      const token2 = localStorage.getItem('token')
      window.open(`${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token2}`)
    }
  }

  const handleTreeDownload = (name: string, dirPath: string) => {
    const filePath = dirPath ? `${dirPath}/${name}` : name
    const token = localStorage.getItem('token')
    window.open(`${BASE}/api/files/download?space=${space}&path=${encodeURIComponent(filePath)}&token=${token}`)
  }

  const handleTreeDelete = async (name: string, dirPath: string) => {
    if (!confirm(`确定删除 "${name}" 吗？`)) return
    const filePath = dirPath ? `${dirPath}/${name}` : name
    const syncKnowledge = await shouldSyncDeleteKnowledge([filePath])
    try {
      await api(`/api/files/delete?space=${space}&path=${encodeURIComponent(filePath)}`, { method: 'DELETE' })
      if (syncKnowledge) await syncDeleteKnowledge([filePath])
      setRefreshCounter(c => c + 1)
      loadFiles(currentPath)
    } catch (err: any) { setError(err.message) }
  }

  const handleTreeRename = async (name: string, dirPath: string, newName: string) => {
    const filePath = dirPath ? `${dirPath}/${name}` : name
    try {
      await api('/api/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, path: filePath, newName }),
      })
      setRefreshCounter(c => c + 1)
      loadFiles(currentPath)
    } catch (err: any) { setError(err.message) }
  }

  const handleColumnSelect = (colIndex: number, item: FileItem) => {
    const parentPath = columnPaths[colIndex]
    setColumnSelections(prev => ({ ...prev, [parentPath]: item.name }))
    if (item.type === 'directory') {
      const newDir = parentPath ? `${parentPath}/${item.name}` : item.name
      setColumnPaths(prev => [...prev.slice(0, colIndex + 1), newDir])
      setTimeout(() => columnScrollRef.current?.scrollTo({ left: columnScrollRef.current.scrollWidth, behavior: 'smooth' }), 50)
    } else {
      setColumnPaths(prev => prev.slice(0, colIndex + 1))
    }
  }

  const handleViewModeChange = (m: ViewMode) => {
    setViewMode(m)
    localStorage.setItem('fb_viewMode', m)
    if (m === 'column') {
      setColumnPaths(currentPath ? ['', ...currentPath.split('/').reduce<string[]>((acc, seg) => {
        acc.push(acc.length ? `${acc[acc.length - 1]}/${seg}` : seg)
        return acc
      }, [])] : [''])
      setColumnSelections({})
    }
  }

  const formatSize = (bytes?: number) => {
    if (bytes == null) return '-'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }

  const formatDate = (d: string) => new Date(d).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

  const breadcrumbs = currentPath ? currentPath.split('/') : []

  return (
    <div className="h-full flex flex-col">
      {/* ── Finder-style toolbar ── */}
      <div className="flex items-center gap-3 mb-4">
        <div className="flex-1 min-w-0">
          <h2 className="text-xl font-bold text-gray-900">{title}</h2>
          <div className="flex items-center gap-1 text-sm text-gray-500 mt-0.5">
            <button onClick={() => loadFiles('')} className="hover:text-blue-600 shrink-0">/</button>
            {breadcrumbs.map((part, i) => (
              <span key={i} className="flex items-center gap-1">
                <span className="text-gray-300">/</span>
                <button onClick={() => loadFiles(breadcrumbs.slice(0, i + 1).join('/'))} className="hover:text-blue-600 truncate max-w-[120px]">{part}</button>
              </span>
            ))}
          </div>
        </div>

        <ViewSwitcher mode={viewMode} onChange={handleViewModeChange} />

        <div className="flex gap-1.5 shrink-0">
          <button
            onClick={() => { setSelectMode(m => !m); setSelectedNames(new Set()) }}
            className={`px-3 py-1.5 text-sm rounded-lg transition inline-flex items-center ${selectMode ? 'bg-yellow-100 text-yellow-800 hover:bg-yellow-200' : 'bg-gray-100 hover:bg-gray-200'}`}
          >
            {selectMode ? '取消选择' : '多选'}
          </button>
          {selectMode && (
            <>
              <button onClick={toggleSelectAll} className="px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition">
                {selectedNames.size === items.length ? '取消全选' : '全选'}
              </button>
              <button onClick={handleBatchDelete} disabled={selectedNames.size === 0} className="px-3 py-1.5 text-sm bg-red-500 text-white hover:bg-red-600 rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center">
                删除 ({selectedNames.size})
              </button>
            </>
          )}
        </div>

        <div className="flex gap-1.5 shrink-0">
          <button onClick={triggerUpload} className="px-3 py-1.5 text-sm bg-blue-600 text-white hover:bg-blue-700 rounded-lg transition inline-flex items-center">
            <svg className="w-4 h-4 mr-1 -mt-0.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"/></svg>
            上传文件
          </button>
          <button onClick={triggerFolderUpload} className="px-3 py-1.5 text-sm bg-blue-500 text-white hover:bg-blue-600 rounded-lg transition inline-flex items-center">
            <svg className="w-4 h-4 mr-1 -mt-0.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m3-3H9m9.75-6.75h-4.5L12 4.5l-2.25 1.75H5.25A2.25 2.25 0 003 8.5v9A2.25 2.25 0 005.25 19.75h13.5A2.25 2.25 0 0021 17.5v-9a2.25 2.25 0 00-2.25-2.25z"/></svg>
            上传文件夹
          </button>
          <button onClick={() => setShowNewDir(true)} className="px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition inline-flex items-center" title="新建文件夹">
            <svg className="w-4 h-4 mr-1 -mt-0.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m3-3H9m9.75-6.75h-4.5L12 4.5l-2.25 1.75H5.25A2.25 2.25 0 003 8.5v9A2.25 2.25 0 005.25 19.75h13.5A2.25 2.25 0 0021 17.5v-9a2.25 2.25 0 00-2.25-2.25z"/></svg>
            新建
          </button>
        </div>
      </div>

      {error && <div className="mb-3 p-2 bg-red-50 text-red-700 text-sm rounded-lg">{error}</div>}

      {showNewDir && (
        <div className="mb-3 flex gap-2">
          <input type="text" value={newDirName} onChange={e => setNewDirName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleCreateDir(); if (e.key === 'Escape') { setShowNewDir(false); setNewDirName('') } }} placeholder="文件夹名称" className="flex-1 px-3 py-1.5 border border-gray-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500" autoFocus />
          <button onClick={handleCreateDir} className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg">创建</button>
          <button onClick={() => { setShowNewDir(false); setNewDirName('') }} className="px-3 py-1.5 text-sm bg-gray-100 rounded-lg">取消</button>
        </div>
      )}

      {/* ── Upload progress overlay ── */}
      {uploadState.active && (
        <div className="mb-3 bg-white border border-gray-200 rounded-xl p-3 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-gray-700">
              上传中 ({uploadState.files.filter(f => f.status === 'done').length}/{uploadState.files.length})
            </span>
            {uploadState.files.every(f => f.status !== 'uploading') && (
              <span className={`text-xs font-medium ${
                uploadState.files.some(f => f.status === 'error') ? 'text-red-500' : 'text-green-600'
              }`}>
                {uploadState.files.some(f => f.status === 'error') ? '部分上传失败' : '✓ 全部上传成功'}
              </span>
            )}
          </div>
          {uploadState.files.map((f, i) => (
            <div key={i} className="mb-1.5 last:mb-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="truncate flex-1 text-gray-600">{f.name}</span>
                {f.status === 'uploading' && <span className="text-blue-500 shrink-0">{f.progress}%</span>}
                {f.status === 'done' && <span className="text-green-500 shrink-0">✓</span>}
                {f.status === 'error' && <span className="text-red-500 shrink-0" title={f.error}>✕ 失败</span>}
              </div>
              <div className="h-1.5 bg-gray-100 rounded-full mt-0.5 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    f.status === 'error' ? 'bg-red-400' : f.status === 'done' ? 'bg-green-400' : 'bg-blue-500'
                  }`}
                  style={{ width: `${f.progress}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Content area ── */}
      <div
        className={`flex-1 min-h-0 bg-white rounded-xl border-2 overflow-hidden transition ${
          dragOver ? 'border-blue-400 bg-blue-50/30' : 'border-gray-200'
        }`}
        onDragOver={e => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDropUpload}
      >
        {dragOver && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-blue-50/60 pointer-events-none">
            <div className="bg-white px-6 py-4 rounded-xl shadow-lg border-2 border-dashed border-blue-400 text-blue-600 text-sm font-medium">
              📁 松开鼠标上传文件
            </div>
          </div>
        )}
        {viewMode === 'icon' && (
          <div className="h-full overflow-auto p-4">
            {currentPath && (
              <button onClick={navigateUp} className="inline-flex flex-col items-center justify-center w-[100px] h-[100px] rounded-xl hover:bg-gray-100 transition">
                <FinderFileIcon name=".." isDir size={48} />
                <span className="text-xs text-gray-400 mt-1">..</span>
              </button>
            )}
            {loading ? (
              <div className="text-center py-16 text-gray-400 text-sm">加载中...</div>
            ) : items.length === 0 ? (
              <div className="text-center py-16 text-gray-400 text-sm">{currentPath ? '此文件夹为空' : '还没有文件，点击上传开始'}</div>
            ) : (
              <div className="flex flex-wrap gap-1">
                {items.map(item => (
                  <button
                    key={item.name}
                    onClick={() => selectMode ? toggleSelectItem(item.name) : handleItemClick(item)}
                    onContextMenu={e => { e.preventDefault(); handleDelete(item.name) }}
                    className={`relative flex flex-col items-center justify-center w-[100px] h-[110px] rounded-xl hover:bg-blue-50 transition group p-2 ${selectMode && selectedNames.has(item.name) ? 'bg-blue-50 ring-2 ring-blue-400' : ''}`}
                    title={`${item.name}\n${item.type === 'directory' ? '文件夹' : formatSize(item.size)}\n${formatDate(item.modifiedAt)}`}
                  >
                    {selectMode && (
                      <div className={`absolute top-1 left-1 w-5 h-5 rounded border-2 flex items-center justify-center text-xs ${selectedNames.has(item.name) ? 'bg-blue-500 border-blue-500 text-white' : 'border-gray-300 bg-white'}`}>
                        {selectedNames.has(item.name) && '✓'}
                      </div>
                    )}
                    <FinderFileIcon name={item.name} isDir={item.type === 'directory'} size={48} />
                    <span className="text-[11px] text-gray-700 mt-1.5 leading-tight text-center w-full truncate px-1 group-hover:text-blue-700">{item.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {viewMode === 'list' && (
          <div
            className="h-full overflow-auto"
            onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (e.currentTarget === e.target) setDragOverPath('__root__') }}
            onDragLeave={e => { if (e.currentTarget === e.target) setDragOverPath(null) }}
            onDrop={handleListDropOnRoot}
          >
            {/* List header */}
            <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-200 text-xs font-medium text-gray-500 sticky top-0 z-10">
              {selectMode && (
                <button onClick={toggleSelectAll} className={`w-5 h-5 rounded border-2 flex items-center justify-center text-xs mr-2 shrink-0 ${selectedNames.size === items.length && items.length > 0 ? 'bg-blue-500 border-blue-500 text-white' : 'border-gray-300 bg-white hover:border-blue-400'}`}>
                  {selectedNames.size === items.length && items.length > 0 && '✓'}
                </button>
              )}
              <span className="flex-1 pl-7">名称</span>
              <span className="w-24 text-right">大小</span>
              <span className="w-20 text-center">类型</span>
              <span className="w-40 text-right">修改日期</span>
              <span className="w-20"></span>
            </div>
            {dragOverPath === '__root__' && dragItemPath?.includes('/') && (
              <div className="mx-3 my-1 py-1.5 text-center text-xs text-blue-500 bg-blue-50 border border-dashed border-blue-300 rounded">
                拖放到此处移至根目录
              </div>
            )}
            {loading ? (
              <div className="p-8 text-center text-gray-400 text-sm">加载中...</div>
            ) : items.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">{currentPath ? '此文件夹为空' : '还没有文件，点击上传开始'}</div>
            ) : items.map(item => (
              <FinderListTreeNode
                key={item.name}
                item={item}
                dirPath=""
                depth={0}
                space={space}
                dragOverPath={dragOverPath}
                onDragOverDir={handleListDragOverDir}
                onDragLeaveDir={() => setDragOverPath(null)}
                onDropOnDir={handleListDropOnDir}
                onDragStart={handleListDragStart}
                onDragEnd={() => { setDragItemPath(null); setDragOverPath(null) }}
                onPreview={handleTreePreview}
                onDownload={handleTreeDownload}
                onDelete={handleTreeDelete}
                onRename={handleTreeRename}
                formatSize={formatSize}
                formatDate={formatDate}
                refreshCounter={refreshCounter}
                selectMode={selectMode}
                selectedNames={selectedNames}
                onToggleSelect={toggleSelectItem}
              />
            ))}
          </div>
        )}

        {viewMode === 'column' && (
          <div ref={columnScrollRef} className="h-full flex overflow-x-auto">
            {columnPaths.map((dirPath, colIdx) => (
              <ColumnPane
                key={`${dirPath}-${colIdx}`}
                space={space}
                dirPath={dirPath}
                selectedName={columnSelections[dirPath] || null}
                onSelect={item => handleColumnSelect(colIdx, item)}
                onNavigate={() => {}}
                onDragStart={(e, fullPath) => { setDragItemPath(fullPath); e.dataTransfer.setData('text/plain', fullPath); e.dataTransfer.effectAllowed = 'move' }}
                onDropOnDir={async (e, destDir) => {
                  e.preventDefault()
                  const src = e.dataTransfer.getData('text/plain') || dragItemPath
                  if (!src) return
                  if (src === destDir || src.startsWith(destDir + '/')) return
                  try {
                    await api('/api/files/move', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ space, src, dest: destDir }),
                    })
                    setRefreshCounter(c => c + 1)
                  } catch { /* ignore */ }
                  setDragItemPath(null)
                }}
                onDelete={async (fullPath) => {
                  if (!confirm(`确定删除 "${fullPath.split('/').pop()}" 吗？`)) return
                  const syncKnowledge = await shouldSyncDeleteKnowledge([fullPath])
                  try {
                    await api(`/api/files/delete?space=${space}&path=${encodeURIComponent(fullPath)}`, { method: 'DELETE' })
                    if (syncKnowledge) await syncDeleteKnowledge([fullPath])
                    setRefreshCounter(c => c + 1)
                  } catch (err: any) { setError(err.message) }
                }}
                onRename={async (fullPath, newName) => {
                  try {
                    await api('/api/files/rename', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ space, path: fullPath, newName }),
                    })
                    setRefreshCounter(c => c + 1)
                  } catch { /* ignore */ }
                }}
                refreshCounter={refreshCounter}
              />
            ))}
            <div className="flex-1 min-w-[200px]" />
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewUrl && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-8" onClick={() => setPreviewUrl(null)}>
          <div className="bg-white rounded-xl max-w-4xl w-full max-h-[85vh] overflow-auto p-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-800">{previewName}</h3>
              <button onClick={() => setPreviewUrl(null)} className="text-gray-400 hover:text-gray-600 text-lg">✕</button>
            </div>
            {previewName.match(/\.(png|jpg|jpeg|gif|svg|webp|bmp)$/i) ? (
              <img src={previewUrl} alt={previewName} className="max-w-full" />
            ) : (
              <iframe src={previewUrl} className="w-full h-[70vh]" />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
