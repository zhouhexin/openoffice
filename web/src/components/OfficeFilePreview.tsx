import React, { useState, useEffect, useRef } from 'react'
import { Spin, Empty, Button, Typography } from '@arco-design/web-react'
import { IconDownload } from '@arco-design/web-react/icon'
import jsPreviewDocx from '@js-preview/docx'
import '@js-preview/docx/lib/index.css'
import jsPreviewExcel from '@js-preview/excel'
import '@js-preview/excel/lib/index.css'
import { BASE } from '../lib/api'

const { Text } = Typography

export interface OfficeFilePreviewProps {
  filePath: string
  space?: string
  cosUrl?: string
  className?: string
  style?: React.CSSProperties
}

function getSrc(cosUrl?: string, space?: string, filePath?: string): string {
  const token = localStorage.getItem('token') || ''
  if (cosUrl) return `${BASE}/api/files/cos-proxy?url=${encodeURIComponent(cosUrl)}&token=${token}`
  if (filePath) return `${BASE}/api/files/download?space=${space || 'personal'}&path=${encodeURIComponent(filePath)}&token=${token}`
  return ''
}

export default function OfficeFilePreview({ filePath, space = 'personal', cosUrl, className, style }: OfficeFilePreviewProps) {
  const ext = (filePath.split('.').pop() || '').toLowerCase()
  const containerRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const previewerRef = useRef<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const src = getSrc(cosUrl, space, filePath)

  useEffect(() => {
    setLoading(true)
    setError('')

    if (!src) { setError('缺少文件地址'); setLoading(false); return }

    /* ── PDF → 浏览器原生 iframe ── */
    if (ext === 'pdf') {
      if (iframeRef.current) iframeRef.current.src = src
      setLoading(false)
      return
    }

    /* ── DOCX / XLSX / XLS / CSV → js-preview 本地渲染 ── */
    if (!containerRef.current) { setLoading(false); return }

    // 销毁上一次的 previewer
    if (previewerRef.current) {
      try { previewerRef.current.destroy() } catch {}
      previewerRef.current = null
    }
    containerRef.current.innerHTML = ''

    if (['docx', 'doc'].includes(ext)) {
      const previewer = jsPreviewDocx.init(containerRef.current)
      previewerRef.current = previewer
      previewer.preview(src)
        .then(() => setLoading(false))
        .catch((e: any) => { setError(e?.message || '文档预览失败'); setLoading(false) })
    } else if (['xlsx', 'csv'].includes(ext)) {
      const previewer = jsPreviewExcel.init(containerRef.current, { minColLength: 0 })
      previewerRef.current = previewer
      previewer.preview(src)
        .then(() => setLoading(false))
        .catch((e: any) => { setError(e?.message || '表格预览失败'); setLoading(false) })
    } else if (ext === 'xls') {
      // xls 是老式 BIFF 二进制格式，@js-preview/excel 不支持，用 SheetJS 处理
      fetch(src)
        .then(r => { if (!r.ok) throw new Error(`文件下载失败 (${r.status})`); return r.arrayBuffer() })
        .then(async buf => {
          if (!containerRef.current) return
          const XLSX = (await import('xlsx')).default || await import('xlsx')
          const wb = XLSX.read(new Uint8Array(buf), { type: 'array' })
          if (!wb?.SheetNames?.length) throw new Error('表格文件解析失败')
          let html = '<div style="padding:8px;">'
          for (const name of wb.SheetNames) {
            const ws = wb.Sheets[name]
            if (!ws) continue
            html += `<div style="font-weight:600;padding:8px 0 4px;border-bottom:2px solid #165dff;margin-bottom:8px;color:#165dff;">${name}</div>`
            html += '<div style="overflow-x:auto;margin-bottom:16px;">' + XLSX.utils.sheet_to_html(ws, { editable: false }) + '</div>'
          }
          html += '</div>'
          containerRef.current.innerHTML = html
        })
        .then(() => setLoading(false))
        .catch((e: any) => { setError(e?.message || '表格预览失败'); setLoading(false) })
    } else if (ext === 'pptx') {
      // pptx 用 pptx-viewer 纯前端渲染
      fetch(src)
        .then(r => { if (!r.ok) throw new Error(`文件下载失败 (${r.status})`); return r.arrayBuffer() })
        .then(async buf => {
          if (!containerRef.current) return
          const { PPTXViewer } = await import('pptx-viewer')
          containerRef.current.innerHTML = ''
          const viewer = new PPTXViewer(containerRef.current, { showControls: true, keyboardNavigation: true })
          previewerRef.current = viewer
          await viewer.load(new File([buf], filePath.split('/').pop() || 'presentation.pptx', { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }))
        })
        .then(() => setLoading(false))
        .catch((e: any) => { setError(e?.message || 'PPT预览失败'); setLoading(false) })
    } else if (ext === 'ppt') {
      containerRef.current.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:16px;padding:40px;">
          <div style="font-size:48px">📊</div>
          <p style="color:#86909c;font-size:14px;margin:0;">旧版 .ppt 格式暂不支持在线预览</p>
          <a href="${src}" target="_blank" rel="noopener" style="padding:8px 20px;background:#165dff;color:#fff;border-radius:8px;text-decoration:none;font-size:13px;">下载文件查看</a>
        </div>`
      setLoading(false)
    } else {
      setError(`不支持 .${ext} 格式的预览`)
      setLoading(false)
    }

    return () => {
      if (previewerRef.current) {
        try { previewerRef.current.destroy() } catch {}
        previewerRef.current = null
      }
    }
  }, [filePath, space, cosUrl, ext, src])

  if (error) {
    return (
      <div className={className} style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, ...style }}>
        <Empty icon={<span style={{ fontSize: 32 }}>❌</span>} description={<Text type="error">{error}</Text>} />
        <a href={src} target="_blank" rel="noopener" style={{ textDecoration: 'none' }}>
          <Button type="primary" size="small" icon={<IconDownload />}>下载文件查看</Button>
        </a>
      </div>
    )
  }

  return (
    <div className={className} style={{ width: '100%', height: '100%', position: 'relative', ...style }}>
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10">
          <Spin size={24} tip="加载预览..." />
        </div>
      )}
      {ext === 'pdf' ? (
        <iframe ref={iframeRef} className="w-full h-full border-0" title="文件预览" />
      ) : (
        <div ref={containerRef} className="w-full h-full overflow-auto" />
      )}
    </div>
  )
}
