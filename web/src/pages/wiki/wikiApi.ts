import { BASE as APP_BASE } from '../../lib/api';
const BASE = `${APP_BASE}/api/wiki`;

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token') || '';
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

export interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  children?: TreeNode[];
}

export interface GraphNode {
  id: string;
  label: string;
  path: string;
  group: string;
  degree: number;
  title: string | null;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface RenderedPage {
  path: string;
  title: string | null;
  frontmatter: Record<string, unknown> | null;
  html: string;
  raw: string;
  isCosFile?: boolean;
  fileExt?: string;
  cosFilePath?: string;
  cosUrl?: string;
}

export interface AuditEntry {
  id: string;
  pageId: string;
  projectId?: string;
  userId?: string;
  scope?: string;
  feedbackType?: string;
  category?: string;
  targetType?: string;
  targetTitle?: string;
  target: string;
  targetLines: string;
  anchorBefore: string;
  anchorText: string;
  anchorAfter: string;
  contextText?: string;
  question?: string;
  answer?: string;
  references?: unknown;
  agentId?: string | null;
  agentName?: string | null;
  metadata?: unknown;
  severity: string;
  author: string;
  source: string;
  comment: string;
  resolution: string | null;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditProcessResult {
  ok: boolean;
  status: string;
  model?: string;
  actualCategory?: string;
  solutionType?: string;
  process?: string[];
  appliedPages?: Array<{ path: string; reason?: string }>;
  appliedSkills?: Array<{ id: string; name?: string; reason?: string }>;
  result?: string;
}

export interface WikiLog {
  id: number;
  operation: string;
  summary: string;
  details: string | null;
  createdAt: string;
}

// ===================== API =====================

export async function fetchTree(scope = 'project'): Promise<TreeNode> {
  const res = await fetch(`${BASE}/tree?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch tree');
  return res.json();
}

export async function fetchPage(path: string, scope = 'project'): Promise<RenderedPage> {
  const res = await fetch(`${BASE}/page?path=${encodeURIComponent(path)}&scope=${scope}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to fetch page');
  return res.json();
}

export async function fetchGraph(scope = 'project'): Promise<GraphData> {
  const res = await fetch(`${BASE}/graph?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch graph');
  return res.json();
}

export async function fetchAudits(
  target?: string,
  mode = 'open',
): Promise<{ entries: AuditEntry[] }> {
  const params = new URLSearchParams({ mode });
  if (target) params.set('target', target);
  const res = await fetch(`${BASE}/audit?${params}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch audits');
  return res.json();
}

export async function createAudit(data: {
  target?: string;
  rawMarkdown?: string;
  selStart?: number;
  selEnd?: number;
  comment: string;
  severity: string;
  source?: string;
  scope?: string;
  feedbackType?: string;
  category?: string;
  targetType?: string;
  targetTitle?: string;
  anchorText?: string;
  contextText?: string;
  question?: string;
  answer?: string;
  references?: unknown;
  agentId?: string | number;
  agentName?: string;
  metadata?: unknown;
}): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`${BASE}/audit`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to create audit');
  return res.json();
}

export async function resolveAudit(
  id: string,
  resolution?: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(`${BASE}/audit/${id}/resolve`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ resolution }),
  });
  if (!res.ok) throw new Error('Failed to resolve audit');
  return res.json();
}

export async function processAuditFeedback(id: string): Promise<AuditProcessResult> {
  const res = await fetch(`${BASE}/audit/${id}/process`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to process audit feedback');
  }
  return res.json();
}

export async function generateAuditFix(
  id: string,
): Promise<{ ok: boolean; original: string; fixed: string; explanation: string }> {
  const res = await fetch(`${BASE}/audit/${id}/ai-fix`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to generate AI fix');
  return res.json();
}

export async function applyAuditFix(
  id: string,
  fixedText: string,
): Promise<{ ok: boolean; pagePath: string }> {
  const res = await fetch(`${BASE}/audit/${id}/apply-fix`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ fixedText }),
  });
  if (!res.ok) throw new Error('Failed to apply fix');
  return res.json();
}

export async function batchProcessAudits(): Promise<{
  ok: boolean;
  total: number;
  succeeded: number;
  failed: number;
  results: { auditId: string; status: string; message?: string }[];
}> {
  const res = await fetch(`${BASE}/audit/batch-process`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Batch processing failed');
  return res.json();
}

export async function upsertPage(
  path: string,
  content: string,
  scope = 'project',
  pageType?: string,
): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`${BASE}/page`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ path, content, scope, pageType }),
  });
  if (!res.ok) throw new Error('Failed to save page');
  return res.json();
}

export async function fetchLogs(
  scope = 'project',
  operation?: string,
  limit = 50,
): Promise<{ logs: WikiLog[] }> {
  const params = new URLSearchParams({ scope, limit: String(limit) });
  if (operation) params.set('operation', operation);
  const res = await fetch(`${BASE}/logs?${params}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch logs');
  return res.json();
}

// ===================== Search & Enhanced Query =====================

export async function searchKnowledge(
  keyword: string,
  scope = 'project',
  limit = 10,
): Promise<{ ok: boolean; results: { path: string; title: string; snippet: string; score: number }[] }> {
  const res = await fetch(`${BASE}/search`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ keyword, scope, limit }),
  });
  if (!res.ok) throw new Error('Failed to search');
  return res.json();
}

export async function queryKnowledgeEnhanced(
  question: string,
  scope = 'project',
  onEvent: (evt: { type: string; data: any }) => void,
): Promise<void> {
  const res = await fetch(`${BASE}/query-enhanced`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ question, scope }),
  });

  if (!res.ok) throw new Error('Query failed');
  if (!res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const payload = line.slice(6).trim();
        if (payload === '[DONE]') return;
        try {
          const evt = JSON.parse(payload);
          onEvent(evt);
        } catch { /* ignore parse errors */ }
      }
    }
  }
}

// ===================== LLM Presets =====================

export interface LlmConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
}

export interface PresetRow {
  id: string;
  name: string;
  provider: string;
  api_url: string;
  api_key_masked: string;
  model: string;
  is_active: boolean;
  role: string;
  options: Record<string, any> | null;
  created_at: string;
}

export interface PresetDto {
  name: string;
  provider?: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  options?: Record<string, any>;
  isActive?: boolean;
  role?: 'analysis' | 'vision';
}

export async function fetchPresets(scope = 'project'): Promise<PresetRow[]> {
  const res = await fetch(`${BASE}/llm-presets?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch presets');
  const data = await res.json();
  return data.data || [];
}

export async function createPreset(dto: PresetDto, scope = 'project'): Promise<PresetRow> {
  const res = await fetch(`${BASE}/llm-presets`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ ...dto, scope }),
  });
  if (!res.ok) throw new Error('Failed to create preset');
  const data = await res.json();
  return data.data;
}

export async function updatePreset(id: string, dto: Partial<PresetDto>): Promise<PresetRow> {
  const res = await fetch(`${BASE}/llm-presets/${id}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(dto),
  });
  if (!res.ok) throw new Error('Failed to update preset');
  const data = await res.json();
  return data.data;
}

export async function deletePreset(id: string): Promise<void> {
  const res = await fetch(`${BASE}/llm-presets/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to delete preset');
}

export async function fetchRawPreset(id: string): Promise<{ apiUrl: string; apiKey: string; model: string }> {
  const res = await fetch(`${BASE}/llm-presets/${id}/raw`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch raw preset');
  const data = await res.json();
  return data.data;
}

export async function activatePreset(id: string, scope = 'project'): Promise<void> {
  const res = await fetch(`${BASE}/llm-presets/${id}/activate`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) throw new Error('Failed to activate preset');
}

export async function testPresetConnection(params: {
  apiUrl?: string;
  apiKey?: string;
  presetId?: string;
}): Promise<{ code: number; data?: { models: any[] }; message?: string }> {
  const res = await fetch(`${BASE}/llm-presets/test`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(params),
  });
  return res.json();
}

// ===================== Wiki Skills & Prompts =====================

export interface WikiSkill {
  id: string;
  name: string;
  content: string;
  sortOrder: number;
  isBuiltin: boolean;
  source: string; // builtin | local | agent
  agentId: string | null;
  agentName: string | null;
  skillType: string; // ingest | query | both
  createdAt: string;
  updatedAt: string;
}

export interface SkillGroup {
  source: string;
  agentId: string | null;
  agentName: string | null;
  count: number;
}

export interface WikiExportSkill {
  id: string;
  name: string;
  content: string;
  sortOrder: number;
  isBuiltin: boolean;
  source: string;
  skillType: string;
  createdAt: string;
  updatedAt: string;
}

export interface WikiPrompt {
  id: string;
  name: string;
  promptKey: string;
  content: string;
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function fetchWikiExportSkills(scope: 'user' | 'project' = 'user'): Promise<WikiExportSkill[]> {
  const res = await fetch(`${BASE}/export-skills?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function createWikiExportSkill(skill: { name: string; content: string; sortOrder?: number }, scope: 'user' | 'project' = 'user'): Promise<WikiExportSkill> {
  const res = await fetch(`${BASE}/export-skills`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ ...skill, scope }),
  });
  const data = await res.json();
  return data.data;
}

export async function updateWikiExportSkill(id: string, skill: { name?: string; content?: string; sortOrder?: number }, scope: 'user' | 'project' = 'user'): Promise<WikiExportSkill> {
  const res = await fetch(`${BASE}/export-skills/${id}?scope=${scope}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(skill),
  });
  const data = await res.json();
  return data.data;
}

export async function deleteWikiExportSkill(id: string, scope: 'user' | 'project' = 'user'): Promise<void> {
  await fetch(`${BASE}/export-skills/${id}?scope=${scope}`, { method: 'DELETE', headers: authHeaders() });
}

export async function fetchWikiSkills(): Promise<WikiSkill[]> {
  const res = await fetch(`${BASE}/skills`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function createWikiSkill(skill: { name: string; content: string; sortOrder?: number }): Promise<WikiSkill> {
  const res = await fetch(`${BASE}/skills`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(skill),
  });
  const data = await res.json();
  return data.data;
}

export async function updateWikiSkill(id: string, skill: { name?: string; content?: string; sortOrder?: number }): Promise<WikiSkill> {
  const res = await fetch(`${BASE}/skills/${id}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(skill),
  });
  const data = await res.json();
  return data.data;
}

export async function deleteWikiSkill(id: string): Promise<void> {
  await fetch(`${BASE}/skills/${id}`, { method: 'DELETE', headers: authHeaders() });
}

export async function fetchSkillGroups(): Promise<SkillGroup[]> {
  const res = await fetch(`${BASE}/skills/groups`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function fetchAgentSkills(agentId?: string): Promise<WikiSkill[]> {
  const url = agentId ? `${BASE}/skills/agent?agentId=${agentId}` : `${BASE}/skills/agent`;
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function syncAgentSkills(agentId: string, agentName: string): Promise<{ synced: number }> {
  const res = await fetch(`${BASE}/skills/sync-agent`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ agentId, agentName }),
  });
  if (!res.ok) throw new Error('Sync failed');
  const data = await res.json();
  return data.data;
}

export async function fetchWikiPrompts(): Promise<WikiPrompt[]> {
  const res = await fetch(`${BASE}/prompts`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function updateWikiPrompt(id: string, prompt: { name?: string; content?: string }): Promise<WikiPrompt> {
  const res = await fetch(`${BASE}/prompts/${id}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(prompt),
  });
  const data = await res.json();
  return data.data;
}

// ===================== Page Management =====================

export async function fetchPagePaths(scope = 'project'): Promise<string[]> {
  const res = await fetch(`${BASE}/pages?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function deletePagesBatch(paths: string[], scope = 'project'): Promise<number> {
  const res = await fetch(`${BASE}/pages/delete-batch`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ paths, scope }),
  });
  if (!res.ok) throw new Error('Failed to delete pages');
  const data = await res.json();
  return data.deleted || 0;
}

// ===================== Ingest (AI Learning) =====================

export async function fetchLearnedFiles(
  scope = 'user',
): Promise<Record<string, { learnedAt: string; pagesCreated: number }>> {
  const res = await fetch(`${BASE}/ingest/learned?scope=${scope}`, {
    headers: authHeaders(),
  });
  if (!res.ok) return {};
  return res.json();
}

export async function fetchSourcePages(
  filePaths: string[],
  scope = 'project',
): Promise<string[]> {
  const res = await fetch(`${BASE}/ingest/source-pages`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return data.paths || [];
}

export type DeleteSourceKnowledgeResult = {
  ok: boolean;
  missingSourceFiles?: string[];
  sourceFiles: string[];
  deletedPages: string[];
  relatedPagesUpdated: string[];
  llmPagesUpdated: string[];
};

export async function previewDeleteSourceKnowledge(
  filePaths: string[],
  scope = 'user',
): Promise<DeleteSourceKnowledgeResult> {
  const res = await fetch(`${BASE}/ingest/delete-preview`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });
  if (!res.ok) throw new Error('Failed to preview source knowledge delete');
  return res.json();
}

export async function deleteSourceKnowledge(
  filePaths: string[],
  scope = 'user',
): Promise<DeleteSourceKnowledgeResult> {
  const res = await fetch(`${BASE}/ingest/delete-source-knowledge`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'delete source knowledge failed' }));
    throw new Error(err.error || 'delete source knowledge failed');
  }
  return res.json();
}

export async function previewMissingSourceKnowledge(
  scope = 'user',
): Promise<DeleteSourceKnowledgeResult> {
  const res = await fetch(`${BASE}/ingest/missing-source-preview?scope=${scope}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to preview missing source knowledge');
  return res.json();
}

export async function cleanupMissingSourceKnowledge(
  scope = 'user',
): Promise<DeleteSourceKnowledgeResult> {
  const res = await fetch(`${BASE}/ingest/cleanup-missing-sources`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'cleanup missing source knowledge failed' }));
    throw new Error(err.error || 'cleanup missing source knowledge failed');
  }
  return res.json();
}

export async function ingestFiles(
  filePaths: string[],
  scope = 'user',
): Promise<{ ok: boolean; pagesCreated: number; paths: string[] }> {
  const res = await fetch(`${BASE}/ingest`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'ingest failed' }));
    throw new Error(err.error || 'ingest failed');
  }
  return res.json();
}

export async function ingestFilesStream(
  filePaths: string[],
  scope: string,
  onEvent: (event: { type: string; data: any }) => void,
  signal?: AbortSignal,
): Promise<{ hasError: boolean }> {
  const res = await fetch(`${BASE}/ingest/stream`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'ingest failed' }));
    throw new Error(err.error || 'ingest failed');
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('No readable stream');
  const decoder = new TextDecoder();
  let buffer = '';
  let hasError = false;
  let fatalError = '';
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (payload === '[DONE]') {
        if (fatalError) throw new Error(fatalError);
        return { hasError };
      }
      try {
        const event = JSON.parse(payload);
        onEvent(event);
        if (event.type === 'error') {
          fatalError = event.data?.message || 'AI 学习失败';
          hasError = true;
        }
        if (event.type === 'file_error') {
          hasError = true;
        }
      } catch { /* skip malformed */ }
    }
  }
  if (fatalError) throw new Error(fatalError);
  return { hasError };
}

// ===================== Ingest Tasks =====================

export interface IngestTask {
  id: string;
  projectId: string;
  userId: string;
  scope: string;
  status: string; // pending | running | paused | completed | failed
  totalFiles: number;
  processedFiles: number;
  totalTokens: number;
  filePaths: string; // JSON
  completedPaths: string; // JSON
  createdPaths: string; // JSON
  errorLog: string | null;
  cleanOldPages: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function fetchActiveIngestTask(scope = 'project'): Promise<IngestTask | null> {
  const res = await fetch(`${BASE}/ingest/tasks/active?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) return null;
  const data = await res.json();
  return data.data || null;
}

export async function fetchIngestTasks(scope = 'project'): Promise<IngestTask[]> {
  const res = await fetch(`${BASE}/ingest/tasks?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return data.data || [];
}

export async function createIngestTask(
  filePaths: string[], scope = 'project', cleanOldPages = false,
): Promise<IngestTask> {
  const res = await fetch(`${BASE}/ingest/tasks`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope, cleanOldPages }),
  });
  if (!res.ok) throw new Error('Failed to create ingest task');
  const data = await res.json();
  return data.data;
}

export async function resumeIngestTask(
  taskId: string,
  onEvent: (event: { type: string; data: any }) => void,
  signal?: AbortSignal,
): Promise<{ hasError: boolean }> {
  const res = await fetch(`${BASE}/ingest/tasks/${taskId}/resume`, {
    method: 'POST',
    headers: authHeaders(),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'resume failed' }));
    throw new Error(err.error || 'resume failed');
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('No readable stream');
  const decoder = new TextDecoder();
  let buffer = '';
  let hasError = false;
  let fatalError = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (payload === '[DONE]') {
        if (fatalError) throw new Error(fatalError);
        return { hasError };
      }
      try {
        const event = JSON.parse(payload);
        onEvent(event);
        if (event.type === 'error') { fatalError = event.data?.message || 'AI 学习失败'; hasError = true; }
        if (event.type === 'file_error') { hasError = true; }
      } catch { /* skip malformed */ }
    }
  }
  if (fatalError) throw new Error(fatalError);
  return { hasError };
}

export async function pauseIngestTask(taskId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${BASE}/ingest/tasks/${taskId}/pause`, {
    method: 'PATCH',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to pause task');
  return res.json();
}

// ===================== Query (Knowledge Q&A) =====================

export async function queryKnowledge(
  question: string,
  scope = 'user',
): Promise<{ ok: boolean; answer: string }> {
  const res = await fetch(`${BASE}/query`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ question, scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'query failed' }));
    throw new Error(err.error || 'query failed');
  }
  return res.json();
}

// ===================== Chat Messages (知识问答历史) =====================

export interface ChatMessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  references: string | null; // JSON string
  steps: string | null; // JSON string
  createdAt: string;
}

export async function getChatMessages(
  scope = 'project',
  limit = 20,
): Promise<{ messages: ChatMessageRow[] }> {
  const res = await fetch(`${BASE}/chat/messages?scope=${scope}&limit=${limit}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to fetch chat messages');
  return res.json();
}

export async function clearChatMessages(
  scope = 'project',
): Promise<{ ok: boolean; deleted: number }> {
  const res = await fetch(`${BASE}/chat/messages?scope=${scope}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to clear chat messages');
  return res.json();
}

// ===================== Compile =====================

export async function compileWiki(
  scope = 'user',
): Promise<{ ok: boolean; pagesUpdated: number }> {
  const res = await fetch(`${BASE}/compile`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'compile failed' }));
    throw new Error(err.error || 'compile failed');
  }
  return res.json();
}

// ===================== Lint =====================

export async function lintWiki(
  scope = 'user',
): Promise<{ ok: boolean; issues: { path: string; severity: string; message: string }[] }> {
  const res = await fetch(`${BASE}/lint`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'lint failed' }));
    throw new Error(err.error || 'lint failed');
  }
  return res.json();
}

// ===================== File Watch =====================

export async function startFileWatch(
  scope = 'project',
  intervalMs?: number,
): Promise<{ ok: boolean; message: string }> {
  const body: Record<string, any> = { scope };
  if (intervalMs) body.intervalMs = intervalMs;
  const res = await fetch(`${BASE}/watch/start`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Failed to start watch');
  return res.json();
}

export async function stopFileWatch(
  scope = 'project',
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${BASE}/watch/stop`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) throw new Error('Failed to stop watch');
  return res.json();
}

export async function getWatchStatus(
  scope = 'project',
): Promise<{ ok: boolean; watching: boolean; pendingChanges: number; recentChanges: any[] }> {
  const res = await fetch(`${BASE}/watch/status?scope=${scope}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to get watch status');
  return res.json();
}

export async function reingestFiles(
  filePaths: string[],
  scope = 'project',
  onEvent: (evt: { type: string; data: any }) => void,
): Promise<void> {
  const res = await fetch(`${BASE}/reingest`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });

  if (!res.ok) throw new Error('Reingest failed');
  if (!res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const payload = line.slice(6).trim();
        if (payload === '[DONE]') return;
        try {
          const evt = JSON.parse(payload);
          onEvent(evt);
        } catch { /* ignore parse errors */ }
      }
    }
  }
}

// ===================== Scoring =====================

export async function triggerScoring(scope = 'project'): Promise<{ data: { scored: number; avgScore: number } }> {
  const res = await fetch(`${BASE}/score?scope=${scope}`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to trigger scoring');
  return res.json();
}

export async function fetchScoreStats(scope = 'project'): Promise<{ data: any }> {
  const res = await fetch(`${BASE}/score/stats?scope=${scope}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to fetch score stats');
  return res.json();
}

// ===================== Ingest Plan =====================

export async function fetchIngestPlan(
  filePaths: string[],
  scope = 'project',
): Promise<{ data: { totalFiles: number; groups: any[]; totalEstimatedTokens: number; estimatedTimeSeconds: number } }> {
  const res = await fetch(`${BASE}/ingest/plan`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filePaths, scope }),
  });
  if (!res.ok) throw new Error('Failed to fetch ingest plan');
  return res.json();
}

// ===================== Decay Detection =====================

export async function fetchStalePages(scope = 'project'): Promise<{ data: any[] }> {
  const res = await fetch(`${BASE}/stale-pages?scope=${scope}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to fetch stale pages');
  return res.json();
}

export async function cleanupDeprecatedPages(scope = 'project', days = 7): Promise<{ data: { deleted: number; paths: string[] } }> {
  const res = await fetch(`${BASE}/cleanup?scope=${scope}&days=${days}`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error('Failed to cleanup deprecated pages');
  return res.json();
}
