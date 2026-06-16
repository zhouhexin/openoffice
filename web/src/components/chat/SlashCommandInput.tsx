import React, { useState, useEffect, useRef, useCallback } from 'react'
import { type CommandDef, fetchCommands } from '../../lib/agentEnhancedApi'

interface SlashCommandInputProps {
  inputValue: string
  onSelectCommand: (command: string) => void
  visible: boolean
  onVisibilityChange: (v: boolean) => void
}

export default function SlashCommandInput({ inputValue, onSelectCommand, visible, onVisibilityChange }: SlashCommandInputProps) {
  const [commands, setCommands] = useState<CommandDef[]>([])
  const [filtered, setFiltered] = useState<CommandDef[]>([])
  const [selectedIdx, setSelectedIdx] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetchCommands().then(setCommands).catch(() => setCommands([]))
  }, [])

  useEffect(() => {
    if (!inputValue.startsWith('/')) {
      onVisibilityChange(false)
      return
    }
    const query = inputValue.slice(1).toLowerCase()
    const matches = commands.filter(c =>
      c.name.toLowerCase().includes(query) || c.description.includes(query)
    )
    setFiltered(matches)
    setSelectedIdx(0)
    onVisibilityChange(matches.length > 0 && !inputValue.includes(' '))
  }, [inputValue, commands, onVisibilityChange])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (!visible) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(i => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(i => Math.max(i - 1, 0))
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      if (filtered.length > 0) {
        e.preventDefault()
        onSelectCommand(`/${filtered[selectedIdx].name} `)
      }
    } else if (e.key === 'Escape') {
      onVisibilityChange(false)
    }
  }, [visible, filtered, selectedIdx, onSelectCommand, onVisibilityChange])

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [handleKeyDown])

  useEffect(() => {
    if (listRef.current) {
      const active = listRef.current.querySelector('.slash-cmd-active')
      if (active) (active as HTMLElement).scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIdx])

  if (!visible || filtered.length === 0) return null

  return (
    <div
      ref={listRef}
      className="absolute bottom-full left-0 right-0 mb-1 bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden z-50"
      style={{ maxHeight: 240 }}
    >
      <div className="px-2 py-1.5 text-[10px] text-gray-400 border-b border-gray-100 font-medium">
        斜杠命令
      </div>
      <div className="overflow-auto" style={{ maxHeight: 200 }}>
        {filtered.map((cmd, i) => (
          <div
            key={cmd.name}
            className={`px-3 py-2 cursor-pointer flex items-start gap-2 transition-colors ${i === selectedIdx ? 'bg-blue-50 slash-cmd-active' : 'hover:bg-gray-50'}`}
            onMouseEnter={() => setSelectedIdx(i)}
            onClick={() => onSelectCommand(`/${cmd.name} `)}
          >
            <span className="text-blue-600 font-mono text-[12px] font-medium shrink-0">/{cmd.name}</span>
            <span className="text-gray-500 text-[11px] truncate">{cmd.description}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
