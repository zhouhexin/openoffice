/**
 * AI Agent API 封装
 * 通过 OpenOffice 服务端代理访问智能体管理平台
 * API Key 存储在服务端，前端无需感知
 */

import { BASE } from './api'

export interface AgentInfo {
  id: number
  agent_key: string
  name: string
  icon_text: string
  icon_color: string
  icon_url: string | null
  description: string
  type: string
  status: number
  skills_count: number
  mcp_count: number
  prompts_count: number
  api_docs_count: number
}

export interface AgentDetail extends AgentInfo {
  skills: { id: number; name: string; description: string; content: string; whenToUse?: string; when_to_use?: string }[]
  prompts: { id: number; name: string; description: string; content: string }[]
  mcpServers: { id: number; name: string; url: string; type: string; status: number }[]
  apiDocs: { id: number; group_key: string; name: string; apis: any[] }[]
}

export interface ChatResponse {
  conversationId: number
  message: { role: string; content: string }
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
}

export interface AgentExternalSkill {
  name: string
  description?: string
  content: string
  whenToUse?: string
  source?: string
  sortOrder?: number
}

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
    headers: {
      ...getHeaders(),
      ...(opts?.headers as Record<string, string>),
    },
  })

  const data = await res.json()

  if (!res.ok) {
    throw new Error(data.message || `请求失败 (${res.status})`)
  }

  return (data.data !== undefined ? data.data : data) as T
}

/**
 * 检测服务端智能体 API 连接状态
 */
export async function checkAgentConnection(): Promise<{ connected: boolean; project?: any; error?: string }> {
  const res = await fetch(`${getProxyBase()}/status`, { headers: getHeaders() })
  return await res.json()
}

/**
 * 获取智能体列表
 */
export async function fetchAgents(): Promise<AgentInfo[]> {
  const result = await agentFetch<any>('/agents')
  if (Array.isArray(result)) return result
  if (result && Array.isArray(result.agents)) return result.agents
  return []
}

/**
 * 获取智能体详情
 */
export async function fetchAgentDetail(agentId: number): Promise<AgentDetail> {
  return agentFetch<AgentDetail>(`/agents/${agentId}`)
}

export async function fetchAgentSkills(agentId: number): Promise<AgentExternalSkill[]> {
  const result = await agentFetch<any>(`/agents/${agentId}/skills`)
  const skills = result?.skills || result?.data?.skills || []
  return Array.isArray(skills) ? skills.map((skill) => ({
    name: skill.name,
    description: skill.description || '',
    content: skill.content || '',
    whenToUse: skill.whenToUse || skill.when_to_use || '',
    sortOrder: skill.sortOrder ?? skill.sort_order ?? 0,
  })).filter((skill) => skill.name && skill.content) : []
}

/**
 * AI 对话（非流式）
 */
export async function chatWithAgent(
  agentId: number,
  message: string,
  conversationId?: number,
): Promise<ChatResponse> {
  const user = JSON.parse(localStorage.getItem('user') || '{}')
  return agentFetch<ChatResponse>(`/agents/${agentId}/chat`, {
    method: 'POST',
    body: JSON.stringify({
      externalUserId: user.uid || user.id?.toString() || user.username || 'anonymous',
      externalUsername: user.displayName || user.username || 'anonymous',
      message,
      conversationId,
      stream: false,
    }),
  })
}

/**
 * AI 对话（流式）
 */
export async function chatWithAgentStream(
  agentId: number,
  message: string,
  conversationId?: number,
  signal?: AbortSignal,
  systemPrompt?: string,
  fileOpts?: { fileExt?: string; fileName?: string },
  externalSkills?: AgentExternalSkill[],
): Promise<Response> {
  const user = JSON.parse(localStorage.getItem('user') || '{}')

  return fetch(`${getProxyBase()}/agents/${agentId}/chat`, {
    method: 'POST',
    headers: getHeaders(),
    signal,
    body: JSON.stringify({
      externalUserId: user.uid || user.id?.toString() || user.username || 'anonymous',
      externalUsername: user.displayName || user.username || 'anonymous',
      message,
      conversationId,
      stream: true,
      systemPrompt,
      fileExt: fileOpts?.fileExt,
      fileName: fileOpts?.fileName,
      externalSkills,
    }),
  })
}

/**
 * 获取当前用户与指定智能体的对话列表
 */
export async function fetchAgentConversations(
  agentId: number,
  pageSize: number = 5,
): Promise<{ records: any[]; total: number }> {
  const user = JSON.parse(localStorage.getItem('user') || '{}')
  const externalUserId = user.uid || user.id?.toString() || user.username || 'anonymous'
  return agentFetch<{ records: any[]; total: number }>(
    `/conversations?agentId=${agentId}&externalUserId=${encodeURIComponent(externalUserId)}&pageSize=${pageSize}&pageNum=1`
  )
}

/**
 * 获取对话详情（含消息列表）
 */
export async function fetchConversationDetail(conversationId: number): Promise<any> {
  return agentFetch<any>(`/conversations/${conversationId}`)
}

/**
 * 中止智能体请求
 */
export async function abortAgentChat(requestId: string): Promise<void> {
  const res = await fetch(`${getProxyBase()}/requests/${requestId}/abort`, {
    method: 'POST',
    headers: getHeaders(),
  })

  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.message || '中止请求失败')
  }
}
