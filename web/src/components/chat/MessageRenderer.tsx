import React, { useState, useMemo } from 'react'
import { Button } from '@arco-design/web-react'
import { renderMarkdown } from '../../lib/markdown'

/* ─── Types ─── */
export type MessageBlock =
  | { type: 'text'; content: string }
  | { type: 'thinking'; content: string; duration?: number; collapsed?: boolean }
  | { type: 'tool_call'; name: string; status: 'running' | 'done'; duration?: number; detail?: string }
  | { type: 'file'; content: string; fileName?: string; fileType?: string }

export interface RichMessage {
  role: string
  content: string
  blocks?: MessageBlock[]
  images?: string[]
  fileData?: any
  truncated?: boolean
  interrupted?: boolean
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}

/* ─── Thinking Block (Collapsible) ─── */
function ThinkingBlock({ block }: { block: Extract<MessageBlock, { type: 'thinking' }> }) {
  const [expanded, setExpanded] = useState(false)
  const durationText = block.duration ? `${block.duration}s` : ''

  return (
    <div className="chat-thinking-block">
      <button
        className="chat-thinking-header"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="chat-thinking-icon">💭</span>
        <span className="chat-thinking-label">
          思考{durationText ? ` ${durationText}` : '中...'}
        </span>
        <svg
          className={`chat-thinking-chevron ${expanded ? 'expanded' : ''}`}
          width="12" height="12" viewBox="0 0 12 12"
        >
          <path d="M4 3l4 3-4 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded && block.content && (
        <div className="chat-thinking-content">
          {block.content}
        </div>
      )}
    </div>
  )
}

/* ─── Tool Call Block (Collapsible Card) ─── */
function ToolCallBlock({ block }: { block: Extract<MessageBlock, { type: 'tool_call' }> }) {
  const [expanded, setExpanded] = useState(false)
  const isRunning = block.status === 'running'
  const durationText = block.duration ? `${block.duration.toFixed(1)}s` : ''

  return (
    <div className={`chat-tool-block ${isRunning ? 'running' : 'done'}`}>
      <button
        className="chat-tool-header"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="chat-tool-icon">
          {isRunning ? (
            <svg width="14" height="14" viewBox="0 0 14 14" style={{ animation: 'spin 1s linear infinite' }}>
              <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="20 10" />
            </svg>
          ) : '🔧'}
        </span>
        <span className="chat-tool-name">{block.name}</span>
        <span className={`chat-tool-status ${isRunning ? 'running' : 'done'}`}>{isRunning ? '执行中' : '已完成'}</span>
        {durationText && (
          <span className="chat-tool-duration">in {durationText}</span>
        )}
        <svg
          className={`chat-tool-chevron ${expanded ? 'expanded' : ''}`}
          width="12" height="12" viewBox="0 0 12 12"
        >
          <path d="M4 3l4 3-4 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded && block.detail && (
        <div className="chat-tool-detail">
          <pre>{block.detail}</pre>
        </div>
      )}
    </div>
  )
}

/* ─── Format Compatibility ─── */
export function getAvailableFormats(originalType: string): { format: string; label: string; icon: string; primary?: boolean }[] {
  switch (originalType) {
    case 'word':
      return [
        { format: 'word', label: 'Word', icon: '📝', primary: true },
        { format: 'html', label: 'HTML', icon: '💾' },
        { format: 'pdf', label: 'PDF', icon: '📄' },
      ]
    case 'excel':
      return [
        { format: 'excel', label: 'Excel', icon: '📊', primary: true },
      ]
    case 'html':
    default:
      return [
        { format: 'html', label: 'HTML', icon: '💾', primary: true },
        { format: 'pdf', label: 'PDF', icon: '📄' },
      ]
  }
}

export function detectGenerationType(text: string): string {
  const m = text.match(/\[FILE_GENERATING:(\w+)\]/i)
  return m ? m[1].toLowerCase() : 'html'
}

/* ─── File Generation Card ─── */
function FileCard({ block, onSave, onPreview }: {
  block: Extract<MessageBlock, { type: 'file' }>
  onSave?: (content: string, format: string) => void
  onPreview?: (content: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const fileName = block.fileName || '生成的文件'
  const fileType = block.fileType || 'html'

  const ext = fileType.toLowerCase()
  const colorMap: Record<string, string> = {
    html: '#E44D26', docx: '#185ABD', doc: '#185ABD', word: '#185ABD',
    xlsx: '#107C41', xls: '#107C41', excel: '#107C41',
    pdf: '#E5252A',
    md: '#6B7280', txt: '#6B7280',
  }
  const displayExt = ext === 'word' ? 'DOC' : ext === 'excel' ? 'XLS' : ext.toUpperCase().slice(0, 4)
  const iconColor = colorMap[ext] || '#9CA3AF'
  const sizeKB = (new Blob([block.content]).size / 1024).toFixed(1)
  const formats = getAvailableFormats(ext)

  return (
    <div className="chat-file-card">
      <div className="chat-file-card-header" onClick={() => setExpanded(!expanded)}>
        <div className="chat-file-card-icon" style={{ background: iconColor }}>
          <span>{displayExt}</span>
        </div>
        <div className="chat-file-card-info">
          <div className="chat-file-card-name">{fileName}</div>
          <div className="chat-file-card-meta">{displayExt} · {sizeKB} KB</div>
        </div>
        <svg
          className={`chat-file-card-chevron ${expanded ? 'expanded' : ''}`}
          width="14" height="14" viewBox="0 0 14 14"
        >
          <path d="M5 3.5l5 3.5-5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {expanded && (
        <div className="chat-file-card-preview">
          <pre>{block.content.slice(0, 2000)}{block.content.length > 2000 ? '\n...(内容已截断)' : ''}</pre>
        </div>
      )}
      <div className="chat-file-card-actions">
        {onSave && formats.map(f => (
          <button key={f.format} className={`chat-file-btn${f.primary ? ' primary' : ''}`} onClick={() => onSave(block.content, f.format)}>{f.icon} {f.label}</button>
        ))}
        {onPreview && (
          <button className="chat-file-btn" onClick={() => onPreview(block.content)}>👁 预览</button>
        )}
      </div>
    </div>
  )
}

/* ─── Markdown Content Renderer ─── */
function MarkdownContent({ content }: { content: string }) {
  const html = useMemo(() => renderMarkdown(content), [content])
  return (
    <div
      className="chat-markdown-content"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

/* ─── Streaming Indicator ─── */
export function StreamingIndicator({ status, seconds }: { status: string; seconds: number }) {
  const isToolCall = status.startsWith('🔧')
  const isReasoning = status.startsWith('🧠') || status.startsWith('💭')

  const stages = [
    '正在思考...',
    '正在分析内容...',
    '正在组织结构...',
    '正在生成内容...',
    '内容生成中，请耐心等待...',
    '长文档生成需要一点时间，请稍候...',
    '即将完成，请继续等待...',
  ]
  const stage = status || stages[Math.min(Math.floor(seconds / 4), stages.length - 1)]
  const dotColor = isToolCall ? 'bg-orange-400' : isReasoning ? 'bg-purple-400' : 'bg-blue-500'

  return (
    <span className="inline-flex items-center gap-1.5 py-0.5">
      <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${dotColor}`} style={{ animationDelay: '0ms' }} />
      <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${dotColor}`} style={{ animationDelay: '150ms' }} />
      <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${dotColor}`} style={{ animationDelay: '300ms' }} />
      <span className="text-[10px] text-gray-400 ml-0.5">{stage}</span>
      {seconds > 0 && <span className="text-[10px] text-gray-300 ml-0.5">{seconds}s</span>}
    </span>
  )
}

/* ─── Main Message Renderer ─── */
export default function MessageRenderer({
  message,
  isStreaming = false,
  streamingStatus = '',
  streamingSeconds = 0,
  onSaveFile,
  onPreviewFile,
}: {
  message: RichMessage
  isStreaming?: boolean
  streamingStatus?: string
  streamingSeconds?: number
  onSaveFile?: (content: string, format: string) => void
  onPreviewFile?: (content: string) => void
}) {
  const isUser = message.role === 'user'
  const isAssistant = message.role === 'assistant'
  const blocks = message.blocks || []
  const hasBlocks = blocks.length > 0

  // User message - simple bubble
  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[90%]">
          <div className="chat-bubble-user">
            {message.images && message.images.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1.5">
                {message.images.map((src, i) => (
                  <img key={i} src={src} alt="" className="max-w-[120px] max-h-[90px] rounded object-cover border border-white/30" />
                ))}
              </div>
            )}
            {message.content}
          </div>
        </div>
      </div>
    )
  }

  // Assistant message with blocks
  if (isAssistant && hasBlocks) {
    return (
      <div className="flex justify-start">
        <div className="max-w-[90%] chat-assistant-message">
          {blocks.map((block, i) => {
            switch (block.type) {
              case 'thinking':
                return <ThinkingBlock key={i} block={block} />
              case 'tool_call':
                return <ToolCallBlock key={i} block={block} />
              case 'file':
                return <FileCard key={i} block={block} onSave={onSaveFile} onPreview={onPreviewFile} />
              case 'text':
                return (
                  <div key={i} className="chat-bubble-assistant">
                    <MarkdownContent content={block.content} />
                  </div>
                )
              default:
                return null
            }
          })}
          {isStreaming && !message.content && (
            <div className="chat-bubble-assistant">
              <StreamingIndicator status={streamingStatus} seconds={streamingSeconds} />
            </div>
          )}
          {isStreaming && message.content && (
            <span className="inline-block w-1.5 h-3.5 bg-blue-500 ml-0.5 animate-pulse rounded-sm align-text-bottom" />
          )}
        </div>
      </div>
    )
  }

  // Fallback: assistant message without blocks (legacy / streaming)
  const isError = isAssistant && message.content.startsWith('⚠️')
  return (
    <div className="flex justify-start">
      <div className="max-w-[90%]">
        <div className={`chat-bubble-assistant ${isError ? 'error' : ''}`}>
          {isStreaming && !message.content && (
            <StreamingIndicator status={streamingStatus} seconds={streamingSeconds} />
          )}
          {message.content && (
            <MarkdownContent content={message.content} />
          )}
          {isStreaming && message.content && (
            <span className="inline-block w-1.5 h-3.5 bg-blue-500 ml-0.5 animate-pulse rounded-sm align-text-bottom" />
          )}
        </div>
      </div>
    </div>
  )
}

/* ─── Helper: Parse raw SSE events into MessageBlocks ─── */
export function parseMessageBlocks(content: string, events: SSEEvent[]): MessageBlock[] {
  const blocks: MessageBlock[] = []

  // Group consecutive events
  let currentText = ''
  let currentThinking: { content: string; startTime: number; endTime?: number } | null = null

  for (const evt of events) {
    switch (evt.type) {
      case 'thinking_start':
        // Flush text
        if (currentText.trim()) {
          blocks.push({ type: 'text', content: currentText.trim() })
          currentText = ''
        }
        currentThinking = { content: '', startTime: evt.timestamp }
        break
      case 'thinking_content':
        if (currentThinking) {
          currentThinking.content += evt.data
        }
        break
      case 'thinking_end':
        if (currentThinking) {
          currentThinking.endTime = evt.timestamp
          blocks.push({
            type: 'thinking',
            content: currentThinking.content,
            duration: Math.round((currentThinking.endTime - currentThinking.startTime) / 1000),
          })
          currentThinking = null
        }
        break
      case 'tool_call':
        if (currentText.trim()) {
          blocks.push({ type: 'text', content: currentText.trim() })
          currentText = ''
        }
        blocks.push({
          type: 'tool_call',
          name: evt.data,
          status: 'running',
          duration: undefined,
        })
        break
      case 'tool_result':
        // Find the last running tool_call and mark done
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i]
          if (b.type === 'tool_call' && b.status === 'running') {
            b.status = 'done'
            b.duration = evt.duration
            b.detail = evt.data
            break
          }
        }
        break
      case 'content':
        currentText += evt.data
        break
      case 'file':
        if (currentText.trim()) {
          blocks.push({ type: 'text', content: currentText.trim() })
          currentText = ''
        }
        blocks.push({
          type: 'file',
          content: evt.data,
          fileName: evt.fileName,
          fileType: evt.fileType,
        })
        break
    }
  }

  // Flush remaining text
  if (currentText.trim()) {
    blocks.push({ type: 'text', content: currentText.trim() })
  }

  // If no events, try to parse from raw content
  if (blocks.length === 0 && content) {
    // Detect file content
    const fileBlocks = extractFileBlocks(content)
    if (fileBlocks.length > 0) {
      // Remove file content from display text
      let displayText = content
      for (const fb of fileBlocks) {
        displayText = displayText.replace(fb.raw, '').trim()
      }
      if (displayText) {
        blocks.push({ type: 'text', content: displayText })
      }
      for (const fb of fileBlocks) {
        blocks.push({ type: 'file', content: fb.content, fileName: fb.name, fileType: fb.type })
      }
    } else {
      blocks.push({ type: 'text', content })
    }
  }

  return blocks
}

/* ─── Types for SSE Events ─── */
export interface SSEEvent {
  type: 'thinking_start' | 'thinking_content' | 'thinking_end' | 'tool_call' | 'tool_result' | 'content' | 'file'
  data: string
  timestamp: number
  duration?: number
  fileName?: string
  fileType?: string
}

/* ─── Extract file blocks from content ─── */
function extractFileBlocks(text: string): { name: string; content: string; type: string; raw: string }[] {
  const blocks: { name: string; content: string; type: string; raw: string }[] = []
  const genType = detectGenerationType(text)

  // HTML comment markers
  const htmlPat = /(<!--\s*FILE_CONTENT_START\s*-->)([\s\S]*?)(<!--\s*FILE_CONTENT_END\s*-->)/gi
  let m
  while ((m = htmlPat.exec(text)) !== null) {
    const content = m[2].trim()
    const tm = content.match(/<title>(.*?)<\/title>/i)
    const name = tm ? tm[1].replace(/<[^>]+>/g, '').trim().slice(0, 30) : '生成文件'
    blocks.push({ name, content, type: genType, raw: m[0] })
  }

  // Generic markers
  if (blocks.length === 0) {
    const genPat = /(\[FILE_CONTENT_START\])([\s\S]*?)(\[FILE_CONTENT_END\])/gi
    while ((m = genPat.exec(text)) !== null) {
      const content = m[2].trim()
      blocks.push({ name: '生成文件', content, type: genType, raw: m[0] })
    }
  }

  // Full HTML document detection
  if (blocks.length === 0) {
    const docMatch = text.match(/(<!DOCTYPE[^>]*>[\s\S]*?<\/html>)/i)
    if (docMatch) {
      const content = docMatch[1].trim()
      const tm = content.match(/<title>(.*?)<\/title>/i)
      const name = tm ? tm[1].replace(/<[^>]+>/g, '').trim().slice(0, 30) : '生成文件'
      blocks.push({ name, content, type: genType, raw: docMatch[0] })
    }
  }

  return blocks
}
