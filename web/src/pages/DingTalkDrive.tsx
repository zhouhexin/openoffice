import { useState, useEffect, useCallback } from 'react'
import { getDingTalkStatus, getDriveSpaces, getDriveFiles, getDriveDownloadUrl, createDriveFolder, deleteDriveFile, type DriveFile } from '../lib/dingtalkApi'
import DingTalkBind from '../components/DingTalkBind'

type BreadcrumbItem = { id: string; name: string }

export default function DingTalkDrive() {
  const [bound, setBound] = useState<boolean | null>(null)
  const [spaceId, setSpaceId] = useState('')
  const [files, setFiles] = useState<DriveFile[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{ id: '0', name: '我的文件' }])
  const [showNewDir, setShowNewDir] = useState(false)
  const [newDirName, setNewDirName] = useState('')

  useEffect(() => {
    checkStatus()
  }, [])

  const checkStatus = async () => {
    try {
      const s = await getDingTalkStatus()
      setBound(s.bound)
      if (s.bound) loadSpaces()
    } catch { setBound(false) }
  }

  const loadSpaces = async () => {
    setLoading(true)
    try {
      const data: any = await getDriveSpaces()
      const spaces = data.spaces || data.items || []
      if (spaces.length > 0) {
        const sid = spaces[0].spaceId || spaces[0].id
        setSpaceId(sid)
        loadFiles(sid, '0')
      }
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const loadFiles = useCallback(async (sid: string, parentId: string) => {
    setLoading(true)
    setError('')
    try {
      const data: any = await getDriveFiles(sid, parentId)
      const list = data.files || data.items || data.result || []
      setFiles(Array.isArray(list) ? list : [])
    } catch (err: any) {
      setError(err.message)
      setFiles([])
    } finally {
      setLoading(false)
    }
  }, [])

  const currentParentId = breadcrumbs[breadcrumbs.length - 1]?.id || '0'

  const handleFileClick = (file: DriveFile) => {
    if (file.fileType === 'folder' || file.fileType === 'FOLDER') {
      setBreadcrumbs(prev => [...prev, { id: file.fileId, name: file.fileName }])
      loadFiles(spaceId, file.fileId)
    } else {
      handleDownload(file)
    }
  }

  const handleDownload = async (file: DriveFile) => {
    try {
      const data: any = await getDriveDownloadUrl(spaceId, file.fileId)
      if (data.downloadUrl || data.url) {
        window.open(data.downloadUrl || data.url, '_blank')
      }
    } catch (err: any) {
      setError(`下载失败: ${err.message}`)
    }
  }

  const handleBreadcrumbClick = (index: number) => {
    const crumb = breadcrumbs[index]
    setBreadcrumbs(breadcrumbs.slice(0, index + 1))
    loadFiles(spaceId, crumb.id)
  }

  const handleCreateDir = async () => {
    if (!newDirName.trim()) return
    try {
      await createDriveFolder(spaceId, currentParentId, newDirName.trim())
      setShowNewDir(false)
      setNewDirName('')
      loadFiles(spaceId, currentParentId)
    } catch (err: any) {
      setError(err.message)
    }
  }

  const handleDelete = async (file: DriveFile) => {
    if (!confirm(`确定删除 "${file.fileName}"？`)) return
    try {
      await deleteDriveFile(spaceId, file.fileId)
      loadFiles(spaceId, currentParentId)
    } catch (err: any) {
      setError(err.message)
    }
  }

  const formatSize = (bytes?: number) => {
    if (!bytes) return '--'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1048576).toFixed(1)} MB`
  }

  // ─── 未绑定状态 ───
  if (bound === null) {
    return <div className="flex items-center justify-center h-64 text-gray-400">检查钉钉绑定状态...</div>
  }

  if (!bound) {
    return (
      <div className="max-w-md mx-auto mt-12">
        <DingTalkBind onStatusChange={(b) => { if (b) { setBound(true); loadSpaces() } }} />
      </div>
    )
  }

  return (
    <div>
      {/* 工具栏 */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 text-sm">
          {breadcrumbs.map((crumb, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span className="text-gray-300">/</span>}
              {i < breadcrumbs.length - 1 ? (
                <button onClick={() => handleBreadcrumbClick(i)} className="text-blue-600 hover:underline truncate max-w-[120px]">{crumb.name}</button>
              ) : (
                <span className="text-gray-700 font-medium truncate max-w-[120px]">{crumb.name}</span>
              )}
            </span>
          ))}
        </div>
        <div className="flex gap-1.5">
          <button onClick={() => setShowNewDir(true)} className="px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition">
            + 新建文件夹
          </button>
          <button onClick={() => loadFiles(spaceId, currentParentId)} className="px-3 py-1.5 text-sm text-blue-600 hover:bg-blue-50 rounded-lg transition">
            刷新
          </button>
        </div>
      </div>

      {/* 新建文件夹 */}
      {showNewDir && (
        <div className="mb-3 flex gap-2">
          <input
            type="text"
            value={newDirName}
            onChange={e => setNewDirName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleCreateDir(); if (e.key === 'Escape') { setShowNewDir(false); setNewDirName('') } }}
            placeholder="文件夹名称"
            className="flex-1 px-3 py-1.5 border border-gray-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
            autoFocus
          />
          <button onClick={handleCreateDir} className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg">创建</button>
          <button onClick={() => { setShowNewDir(false); setNewDirName('') }} className="px-3 py-1.5 text-sm bg-gray-100 rounded-lg">取消</button>
        </div>
      )}

      {error && <div className="mb-3 p-3 bg-red-50 text-red-600 text-sm rounded-lg">{error}</div>}

      {/* 文件列表 */}
      {loading ? (
        <div className="text-center text-gray-400 py-12">加载中...</div>
      ) : files.length === 0 ? (
        <div className="text-center text-gray-400 py-12">暂无文件</div>
      ) : (
        <div className="space-y-1">
          {files.map((file, i) => {
            const isFolder = file.fileType === 'folder' || file.fileType === 'FOLDER'
            return (
              <div
                key={file.fileId || i}
                className="flex items-center gap-3 px-4 py-3 bg-white border border-gray-200 rounded-lg hover:bg-blue-50 hover:border-blue-200 transition group"
              >
                <button onClick={() => handleFileClick(file)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                  <span className="text-xl shrink-0">{isFolder ? '📁' : '📄'}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-900 truncate">{file.fileName}</div>
                    <div className="flex items-center gap-3 mt-0.5">
                      {!isFolder && <span className="text-xs text-gray-400">{formatSize(file.fileSize)}</span>}
                      {file.modifiedTime && (
                        <span className="text-xs text-gray-400">{new Date(file.modifiedTime).toLocaleDateString('zh-CN')}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-gray-300 shrink-0">{isFolder ? '›' : ''}</span>
                </button>
                <button
                  onClick={() => handleDelete(file)}
                  className="opacity-0 group-hover:opacity-100 text-xs text-red-400 hover:text-red-600 px-2 py-1 transition"
                >
                  删除
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
