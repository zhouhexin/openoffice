/**
 * Enhanced AI Agent API — Commands, Memory, Tasks, Cost
 * Proxied through OpenOffice backend → AI Agent backend
 */

import { BASE } from './api'

function getToken(): string {
  return localStorage.getItem('token') || ''
}

function getHeaders(): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken()}`,
    'Content-Type': 'application/json',
  }
}

function getProxyBase(): string {
  return `${BASE}/api/agent-proxy`
}

async function agentFetch<T = any>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${getProxyBase()}${path}`, {
    ...opts,
    headers: { ...getHeaders(), ...(opts?.headers as Record<string, string>) },
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.message || `请求失败 (${res.status})`)
  return (data.data !== undefined ? data.data : data) as T
}

/* ─── Commands ─── */

export interface CommandDef {
  name: string
  description: string
  usage?: string
}

export interface CommandResult {
  success: boolean
  content: string
  injectAsSystem?: boolean
  data?: any
}

export async function fetchCommands(): Promise<CommandDef[]> {
  return agentFetch<CommandDef[]>('/commands')
}

export async function executeCommand(
  command: string,
  agentId?: number,
  conversationId?: number,
): Promise<CommandResult> {
  return agentFetch<CommandResult>('/commands/execute', {
    method: 'POST',
    body: JSON.stringify({ command, agent_id: agentId, conversation_id: conversationId }),
  })
}

/* ─── Memory ─── */

export interface MemoryEntry {
  id: number
  category: string
  title: string
  content?: string
  importance: number
  updatedAt: string
}

export async function fetchMemoryStats(agentId?: number): Promise<{ total: number; byCategory: any[] }> {
  const cmd = agentId ? `/memory stats --agent ${agentId}` : '/memory stats'
  const result = await executeCommand(cmd, agentId)
  return result.data || { total: 0, byCategory: [] }
}

export async function searchMemories(keyword: string, agentId?: number): Promise<MemoryEntry[]> {
  const result = await executeCommand(`/memory search ${keyword}`, agentId)
  return result.data || []
}

/* ─── Cost ─── */

export interface CostSummary {
  totalCalls: number
  totalInputTokens: number
  totalOutputTokens: number
  totalCostUsd: number
  totalDurationMs: number
  byModel: Record<string, { inputTokens: number; outputTokens: number; costUsd: number; calls: number }>
}

export async function fetchCostSummary(agentId?: number): Promise<CostSummary> {
  const result = await executeCommand('/cost summary', agentId)
  return result.data || { totalCalls: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCostUsd: 0, totalDurationMs: 0, byModel: {} }
}

export async function fetchCostToday(agentId?: number): Promise<any> {
  const result = await executeCommand('/cost today', agentId)
  return result.data || null
}
