import React, { useState, useRef, useEffect } from 'react';
import { Input, Button, Empty, Spin, Message, Tag, Popconfirm, Select, Modal, Radio } from '@arco-design/web-react';
import { Send, Bot, User, BookOpen, ChevronDown, ChevronUp, Trash2, FileText, MessageSquare } from 'lucide-react';
import { api } from '../../lib/api';
import { fetchAgents, chatWithAgentStream, type AgentInfo, type AgentExternalSkill } from '../../lib/agentApi';
import { queryKnowledgeEnhanced, getChatMessages, clearChatMessages, fetchWikiExportSkills, createAudit, type WikiExportSkill } from './wikiApi';
import VoiceInput from './VoiceInput';

interface Reference {
  path: string;
  title: string;
}

interface StepInfo {
  step: string;
  message: string;
  done: boolean;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  references?: Reference[];
  steps?: StepInfo[];
  status?: string;
}

interface FeedbackTarget {
  message: ChatMessage;
  question: string;
}

type OutputFormat = 'html' | 'pdf' | 'word';

interface GeneratedFile {
  fileName: string;
  path: string;
  space: string;
  format: OutputFormat;
  size?: number;
  cosUrl?: string;
  agentName?: string;
}

type GenerationStatus = 'running' | 'success' | 'error';

interface GenerationProgress {
  key: string;
  scope: string;
  status: GenerationStatus;
  message: string;
  percent: number;
  format: OutputFormat;
  spaceLabel: string;
  agentName?: string;
  generatedFile?: GeneratedFile;
  error?: string;
  updatedAt: number;
}

interface Props {
  scope: string;
  onNavigate?: (path: string, answerContent?: string) => void;
  onFeedbackCreated?: () => void;
}

const wikiFileNameCounters = new Map<string, number>();
const wikiGenerationRecords = new Map<string, GenerationProgress>();
const wikiGenerationListeners = new Set<() => void>();
const formatLabels: Record<OutputFormat, string> = { html: 'HTML', pdf: 'PDF', word: 'Word' };
const formatExtensions: Record<OutputFormat, string> = { html: 'html', pdf: 'pdf', word: 'doc' };
const answerFeedbackCategoryLabels: Record<string, string> = {
  knowledge_data: '知识数据',
  knowledge_relation: '知识关联',
  answer_logic: '回答逻辑',
  agent_skill: '智能体 Skill',
  other: '其他',
};
const lightweightFileGenerationPrompt = `你正在把 OpenOffice 知识库问答回答整理成可保存的资料文件。
输出必须满足：
1. 第一行输出 [FILE_GENERATING:html]。
2. 使用 <!-- FILE_CONTENT_START --> 和 <!-- FILE_CONTENT_END --> 包裹文件内容。
3. 边界内必须是完整 HTML5 文档，样式写在 <style> 内，禁止依赖外部 CSS、JS 或图片。
4. 内容必须来自知识库回答和引用来源，不得编造不存在的数据。
5. 如果目标是 PDF 或 Word，也先输出 HTML，系统会自动转换保存。`;

function emitWikiGenerationUpdate() {
  wikiGenerationListeners.forEach((listener) => listener());
}

function getWikiGenerationSnapshot(): Record<string, GenerationProgress> {
  return Object.fromEntries(wikiGenerationRecords.entries());
}

function subscribeWikiGeneration(listener: () => void) {
  wikiGenerationListeners.add(listener);
  return () => {
    wikiGenerationListeners.delete(listener);
  };
}

function setWikiGenerationProgress(key: string, progress: Omit<GenerationProgress, 'updatedAt'>) {
  wikiGenerationRecords.set(key, { ...progress, updatedAt: Date.now() });
  emitWikiGenerationUpdate();
}

function updateWikiGenerationProgress(key: string, patch: Partial<Omit<GenerationProgress, 'key' | 'updatedAt'>>) {
  const current = wikiGenerationRecords.get(key);
  if (!current) return;
  wikiGenerationRecords.set(key, { ...current, ...patch, updatedAt: Date.now() });
  emitWikiGenerationUpdate();
}

function clearWikiGenerationByScope(scope: string) {
  Array.from(wikiGenerationRecords.keys()).forEach((key) => {
    if (key.startsWith(`${scope}:`)) wikiGenerationRecords.delete(key);
  });
  emitWikiGenerationUpdate();
}

function stableHash(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

function getMessageGenerationKey(scope: string, msg: ChatMessage): string {
  const refs = msg.references?.map((ref) => `${ref.path}:${ref.title}`).join('|') || '';
  return `${scope}:${stableHash(`${msg.content}|${refs}`)}`;
}

function buildExternalExportSkills(skills: WikiExportSkill[], scope: string): AgentExternalSkill[] {
  return skills
    .filter((skill) => skill.skillType === 'export' && skill.content)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((skill) => ({
      name: skill.name,
      description: `${scope === 'project' ? '项目共享' : '个人'}默认导出 Skill，用于知识库回答生成 HTML/PDF/Word 资料。`,
      content: skill.content,
      whenToUse: '当用户要求把知识库回答生成、导出、整理为报告、报表、资料、HTML、PDF、Word 文件时使用。',
      source: scope === 'project' ? 'openoffice_project_export' : 'openoffice_user_export',
      sortOrder: skill.sortOrder,
    }));
}

function getTargetSpace(scope: string): 'personal' | 'shared' {
  return scope === 'project' ? 'shared' : 'personal';
}

function getTargetSpaceLabel(scope: string): string {
  return scope === 'project' ? '公用文件' : '我的文件';
}

function safeTitle(text: string): string {
  return text.replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, '_').trim().substring(0, 50) || '知识库问答资料';
}

function buildFileName(title: string, ext: string): string {
  const clean = safeTitle(title);
  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const key = `${clean}_${dateStr}`;
  const seq = (wikiFileNameCounters.get(key) ?? 0) + 1;
  wikiFileNameCounters.set(key, seq);
  return `${clean}_${dateStr}_${String(seq).padStart(3, '0')}.${ext}`;
}

function extractTitleFromHtml(html: string): string {
  const titleMatch = html.match(/<title>(.*?)<\/title>/i);
  if (titleMatch?.[1]) return safeTitle(titleMatch[1].replace(/<[^>]+>/g, ''));
  const h1Match = html.match(/<h1[^>]*>(.*?)<\/h1>/i);
  if (h1Match?.[1]) return safeTitle(h1Match[1].replace(/<[^>]+>/g, ''));
  return '知识库问答资料';
}

function extractHtmlContent(text: string): string {
  const marked = text.match(/<!--\s*FILE_CONTENT_START\s*-->([\s\S]*?)<!--\s*FILE_CONTENT_END\s*-->/i);
  if (marked?.[1]) return marked[1].trim();
  const generic = text.match(/\[FILE_CONTENT_START\]([\s\S]*?)\[FILE_CONTENT_END\]/i);
  if (generic?.[1]) return generic[1].trim();
  const doctype = text.match(/<!DOCTYPE[^>]*>[\s\S]*?<\/html>/i);
  if (doctype?.[0]) return doctype[0].trim();
  const html = text.match(/<html[\s\S]*?<\/html>/i);
  if (html?.[0]) return html[0].trim();
  return wrapHtmlDocument(text);
}

function wrapHtmlDocument(text: string): string {
  const body = simpleMarkdown(text.replace(/^```[\w]*\n?/m, '').replace(/\n?```$/m, '').trim());
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>知识库问答资料</title>
  <style>
    html, body { margin: 0; padding: 0; background: #f0f0f0; font-family: '微软雅黑', Arial, sans-serif; color: #1d2129; }
    .page-container { max-width: 860px; margin: 40px auto; padding: 56px 72px; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,0.08); min-height: calc(100vh - 80px); box-sizing: border-box; }
    h1, h2, h3 { color: #111827; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th, td { border: 1px solid #e5e6eb; padding: 8px 10px; text-align: left; }
    th { background: #f7f8fa; }
  </style>
</head>
<body>
  <div class="page-container">${body}</div>
</body>
</html>`;
}

async function readAgentStreamContent(response: Response, onProgress?: (contentLength: number) => void): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';

  const handlePayload = (payload: string) => {
    if (!payload || payload === '[DONE]') return;
    try {
      const json = JSON.parse(payload);
      if (json.type === 'content' && json.content) content += json.content;
      else if (json.choices?.[0]?.delta?.content) content += json.choices[0].delta.content;
      else if (json.type === 'error' || json.error) {
        const err = json.error?.message || json.error || json.message || '智能体生成失败';
        throw new Error(typeof err === 'string' ? err : JSON.stringify(err));
      }
    } catch (err: any) {
      if (payload.trim().startsWith('{')) throw err;
      content += payload;
    }
    onProgress?.(content.length);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('data: ')) handlePayload(trimmed.slice(6).trim());
    }
  }
  if (buffer.trim().startsWith('data: ')) handlePayload(buffer.trim().slice(6).trim());
  return content.trim();
}

export default function WikiChat({ scope, onNavigate, onFeedbackCreated }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [steps, setSteps] = useState<StepInfo[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<number | undefined>(() => {
    const saved = localStorage.getItem('oo_wiki_output_agent_id') || localStorage.getItem('oo_active_agent_id');
    const id = Number(saved);
    return Number.isFinite(id) && id > 0 ? id : undefined;
  });
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('html');
  const [feedbackTarget, setFeedbackTarget] = useState<FeedbackTarget | null>(null);
  const [feedbackCategory, setFeedbackCategory] = useState('answer_logic');
  const [feedbackSeverity, setFeedbackSeverity] = useState('warn');
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [generationProgressMap, setGenerationProgressMap] = useState<Record<string, GenerationProgress>>(() => getWikiGenerationSnapshot());
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeWikiGeneration(() => setGenerationProgressMap(getWikiGenerationSnapshot()));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAgents().then((list) => {
      if (cancelled) return;
      const rows = list || [];
      setAgents(rows);
      setSelectedAgentId((prev) => {
        if (prev && rows.some((a) => a.id === prev)) return prev;
        const saved = Number(localStorage.getItem('oo_wiki_output_agent_id') || localStorage.getItem('oo_active_agent_id'));
        if (Number.isFinite(saved) && rows.some((a) => a.id === saved)) return saved;
        return rows[0]?.id;
      });
    }).catch(() => {
      if (!cancelled) setAgents([]);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (selectedAgentId) localStorage.setItem('oo_wiki_output_agent_id', String(selectedAgentId));
  }, [selectedAgentId]);

  // 切换 scope 或初次加载时：拉取历史对话（最近 20 条）
  useEffect(() => {
    let cancelled = false;
    async function loadHistory() {
      setHistoryLoading(true);
      try {
        const { messages: rows } = await getChatMessages(scope, 20);
        if (cancelled) return;
        const restored: ChatMessage[] = rows.map((r) => {
          let refs: Reference[] | undefined;
          let stepArr: StepInfo[] | undefined;
          try { refs = r.references ? JSON.parse(r.references) : undefined; } catch { /* ignore */ }
          try { stepArr = r.steps ? JSON.parse(r.steps) : undefined; } catch { /* ignore */ }
          return {
            role: r.role,
            content: r.content,
            timestamp: new Date(r.createdAt).getTime(),
            references: refs,
            steps: stepArr,
          };
        });
        setMessages(restored);
      } catch {
        // 历史加载失败不打扰用户，仅清空
        if (!cancelled) setMessages([]);
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    }
    loadHistory();
    return () => { cancelled = true; };
  }, [scope]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, status, steps]);

  const handleClearHistory = async () => {
    try {
      await clearChatMessages(scope);
      setMessages([]);
      clearWikiGenerationByScope(scope);
      Message.success('已清空历史对话');
    } catch {
      Message.error('清空失败');
    }
  };

  const findQuestionForAnswer = (index: number) => {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user') return messages[i].content;
    }
    return '';
  };

  const handleOpenFeedback = (message: ChatMessage, question: string) => {
    setFeedbackTarget({ message, question });
    setFeedbackCategory('answer_logic');
    setFeedbackSeverity('warn');
    setFeedbackComment('');
  };

  const handleSubmitFeedback = async () => {
    if (!feedbackTarget) return;
    if (!feedbackComment.trim()) {
      Message.warning('请输入反馈内容');
      return;
    }
    setFeedbackSubmitting(true);
    try {
      const selectedAgent = agents.find((agent) => agent.id === selectedAgentId);
      await createAudit({
        scope,
        feedbackType: feedbackCategory === 'agent_skill' ? 'agent_skill' : 'qa_answer',
        category: feedbackCategory,
        targetType: feedbackCategory === 'agent_skill' ? 'agent_skill' : 'qa_answer',
        target: `wiki-chat:${feedbackTarget.message.timestamp}`,
        targetTitle: '知识库问答回复',
        anchorText: feedbackTarget.message.content.slice(0, 500),
        contextText: feedbackTarget.message.content,
        question: feedbackTarget.question,
        answer: feedbackTarget.message.content,
        references: feedbackTarget.message.references || [],
        agentId: selectedAgentId,
        agentName: selectedAgent?.name,
        metadata: {
          steps: feedbackTarget.message.steps || [],
          timestamp: feedbackTarget.message.timestamp,
        },
        severity: feedbackSeverity,
        source: 'wiki-chat',
        comment: feedbackComment.trim(),
      });
      Message.success('反馈已提交');
      setFeedbackTarget(null);
      onFeedbackCreated?.();
    } catch {
      Message.error('提交失败');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const handleGenerateFile = async (msg: ChatMessage) => {
    const key = getMessageGenerationKey(scope, msg);
    const current = wikiGenerationRecords.get(key);
    if (current?.status === 'running') {
      Message.info('当前资料仍在生成中，请稍候');
      return;
    }
    if (!selectedAgentId) {
      Message.warning('请先选择用于生成资料的智能体');
      return;
    }

    const targetFormat = outputFormat;
    const targetSpace = getTargetSpace(scope);
    const targetSpaceLabel = getTargetSpaceLabel(scope);
    const selectedAgent = agents.find((a) => a.id === selectedAgentId);
    setWikiGenerationProgress(key, {
      key,
      scope,
      status: 'running',
      message: `正在检查${selectedAgent?.name || '智能体'}是否有报告生成相关 Skills...`,
      percent: 8,
      format: targetFormat,
      spaceLabel: targetSpaceLabel,
      agentName: selectedAgent?.name,
    });
    try {
      updateWikiGenerationProgress(key, {
        message: `正在读取${scope === 'project' ? '项目共享' : '个人'}默认导出配置，并交给智能体平台统一匹配...`,
        percent: 12,
      });
      const defaultExportSkills = buildExternalExportSkills(await fetchWikiExportSkills(scope === 'project' ? 'project' : 'user'), scope);
      updateWikiGenerationProgress(key, {
        message: defaultExportSkills.length
          ? `已加载 ${defaultExportSkills.length} 个默认导出 Skill，智能体平台将按统一策略选择需要的 Skill`
          : '未配置默认导出 Skill，智能体平台将使用智能体自身 Skills 与轻量规则生成',
        percent: 14,
      });
      const referencesText = msg.references?.length
        ? msg.references.map((ref, idx) => `${idx + 1}. ${ref.title}（${ref.path}）`).join('\n')
        : '无';
      const now = new Date();
      const currentDate = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
      const systemPrompt = `${lightweightFileGenerationPrompt}\n\nSkill 加载规则：智能体平台会统一按上下文预算、相关性和类别覆盖选择智能体 Skills 与 OpenOffice 默认导出 Skills；OpenOffice 不在前端自行筛选智能体 Skills。\n\n当前真实日期：${currentDate}`;
      const prompt = `请基于以下知识库问答回答，生成一份可直接保存的${formatLabels[targetFormat]}资料。\n\n要求：\n1. 保留回答中的关键结论、表格结构和可核对数据。\n2. 目标保存格式：${formatLabels[targetFormat]}。无论目标格式是什么，都先输出完整 HTML。\n3. 内容必须来自回答内容和引用来源，不要编造不存在的数据。\n\n引用来源：\n${referencesText}\n\n知识库回答内容：\n${msg.content}`;
      updateWikiGenerationProgress(key, {
        message: `正在调用${selectedAgent?.name || '智能体'}生成资料内容...`,
        percent: 18,
      });
      const response = await chatWithAgentStream(
        selectedAgentId,
        prompt,
        undefined,
        undefined,
        systemPrompt,
        undefined,
        defaultExportSkills,
      );
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || `智能体生成失败 (${response.status})`);
      }

      updateWikiGenerationProgress(key, {
        message: '智能体已响应，正在接收生成内容...',
        percent: 24,
      });
      let streamPercent = 24;
      const rawContent = await readAgentStreamContent(response, (contentLength) => {
        const nextPercent = Math.min(72, 24 + Math.floor(contentLength / 600));
        if (nextPercent >= streamPercent + 3) {
          streamPercent = nextPercent;
          updateWikiGenerationProgress(key, {
            message: `正在接收生成内容，已收到约 ${Math.round(contentLength / 1024)}KB...`,
            percent: streamPercent,
          });
        }
      });
      if (!rawContent) throw new Error('智能体未返回可保存内容');

      updateWikiGenerationProgress(key, {
        message: '内容接收完成，正在提取 HTML 文件内容...',
        percent: 78,
      });
      const html = extractHtmlContent(rawContent);
      const title = extractTitleFromHtml(html);
      const fileName = buildFileName(title, formatExtensions[targetFormat]);
      updateWikiGenerationProgress(key, {
        message: `正在转换并保存为 ${formatLabels[targetFormat]} 到${targetSpaceLabel}...`,
        percent: 86,
      });
      const result = await api<{ ok: boolean; fileName: string; path?: string; space?: string; size?: number; cosUrl?: string; error?: string }>('/api/files/convert-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html,
          format: targetFormat,
          fileName,
          space: targetSpace,
        }),
      });

      if (!result.ok) throw new Error(result.error || `${formatLabels[targetFormat]}生成失败`);

      const generatedFile: GeneratedFile = {
        fileName: result.fileName || fileName,
        path: result.path || result.fileName || fileName,
        space: result.space || targetSpace,
        format: targetFormat,
        size: result.size,
        cosUrl: result.cosUrl,
        agentName: selectedAgent?.name,
      };
      updateWikiGenerationProgress(key, {
        status: 'success',
        message: `已保存到${targetSpaceLabel}：${generatedFile.fileName}`,
        percent: 100,
        generatedFile,
      });
      Message.success(`已保存到${targetSpaceLabel}：${result.fileName || fileName}`);
    } catch (err: any) {
      const errorMessage = err.message || '生成资料失败';
      updateWikiGenerationProgress(key, {
        status: 'error',
        message: errorMessage,
        percent: 100,
        error: errorMessage,
      });
      Message.error(errorMessage);
    }
  };

  const handleSend = async () => {
    const question = input.trim();
    if (!question || loading) return;

    setInput('');
    const userMsg: ChatMessage = { role: 'user', content: question, timestamp: Date.now() };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    setStatus('');

    let references: Reference[] = [];
    let answer = '';
    const collectedSteps: StepInfo[] = [];

    try {
      await queryKnowledgeEnhanced(question, scope, (evt) => {
        if (evt.type === 'step') {
          // Mark previous step as done
          const prev = collectedSteps.find(s => !s.done);
          if (prev) prev.done = true;
          collectedSteps.push({ step: evt.data.step, message: evt.data.message, done: false });
          setStatus(evt.data.message);
          setSteps([...collectedSteps]);
        } else if (evt.type === 'searching' || evt.type === 'generating') {
          setStatus(evt.data.message);
        } else if (evt.type === 'references') {
          references = evt.data.references || [];
          setStatus(evt.data.message);
        } else if (evt.type === 'answer') {
          answer = evt.data.content;
          references = evt.data.references || references;
          // Mark all steps done
          collectedSteps.forEach(s => s.done = true);
        } else if (evt.type === 'error') {
          answer = `错误: ${evt.data.message}`;
        }
      });

      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: answer || '未获取到回答',
        timestamp: Date.now(),
        references,
        steps: collectedSteps.length > 0 ? collectedSteps : undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      Message.error(err.message || '查询失败');
      const errorMsg: ChatMessage = { role: 'assistant', content: `错误: ${err.message}`, timestamp: Date.now() };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
      setStatus('');
      setSteps([]);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="wiki-chat">
      {/* 顶部工具栏：清空历史 */}
      {messages.length > 0 && (
        <div className="wiki-chat-toolbar" style={{
          display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
          padding: '6px 12px', borderBottom: '1px solid #f0f0f0', gap: 8,
          flexWrap: 'nowrap',
        }}>
          <span style={{ fontSize: 12, color: '#9ca3af', whiteSpace: 'nowrap' }}>
            最近 {messages.length} 条对话（自动保存）
          </span>
          <Popconfirm
            title="确定清空历史对话吗？"
            content="此操作不可撤销"
            onOk={handleClearHistory}
            okText="确认清空"
            cancelText="取消"
          >
            <Button type="text" size="mini" icon={<Trash2 size={12} />} status="danger" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
              清空
            </Button>
          </Popconfirm>
        </div>
      )}
      <div className="wiki-chat-messages" ref={scrollRef}>
        {historyLoading ? (
          <div className="wiki-chat-empty">
            <Spin size={24} />
            <p style={{ marginTop: 12, fontSize: 12, color: '#9ca3af' }}>加载历史对话中...</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="wiki-chat-empty">
            <Empty
              icon={<Bot size={48} style={{ color: '#6366f1', opacity: 0.5 }} />}
              description={
                <div>
                  <p style={{ fontSize: 14, fontWeight: 500 }}>知识库问答</p>
                  <p style={{ fontSize: 12, color: '#9ca3af' }}>
                    基于已学习的知识页面回答问题，支持引用追溯。
                  </p>
                  <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    对话自动保存，刷新页面不丢失（最近 20 条）
                  </p>
                </div>
              }
            />
          </div>
        ) : (
          messages.map((msg, i) => {
            const generationKey = getMessageGenerationKey(scope, msg);
            const generationProgress = generationProgressMap[generationKey];
            return (
              <div key={i} className={`wiki-chat-msg wiki-chat-msg--${msg.role}`}>
                <div className="wiki-chat-msg-avatar">
                  {msg.role === 'user' ? <User size={16} /> : <Bot size={16} />}
                </div>
                <div className="wiki-chat-msg-content">
                  {msg.role === 'assistant' ? (
                    <>
                      {msg.steps && msg.steps.length > 0 && (
                        <CollapsibleSteps steps={msg.steps} />
                      )}
                      <div
                        dangerouslySetInnerHTML={{ __html: simpleMarkdown(msg.content) }}
                        onClick={(e) => {
                          const target = e.target as HTMLElement;
                          if (target.tagName === 'A' && target.classList.contains('wikilink')) {
                            e.preventDefault();
                            const path = target.getAttribute('data-path') || target.textContent || '';
                            if (path && onNavigate) onNavigate(path, msg.content);
                          }
                        }}
                      />
                      {msg.references && msg.references.length > 0 && (
                        <CollapsibleRefs references={msg.references} onNavigate={onNavigate} answerContent={msg.content} />
                      )}
                      {!msg.content.startsWith('错误:') && (
                        <AnswerFileGenerationPanel
                          scope={scope}
                          agents={agents}
                          selectedAgentId={selectedAgentId}
                          outputFormat={outputFormat}
                          generationProgress={generationProgress}
                          onAgentChange={setSelectedAgentId}
                          onFormatChange={setOutputFormat}
                          onGenerate={() => handleGenerateFile(msg)}
                        />
                      )}
                      {!msg.content.startsWith('错误:') && (
                        <div className="wiki-answer-feedback-actions">
                          <Button
                            type="text"
                            size="mini"
                            icon={<MessageSquare size={12} />}
                            onClick={() => handleOpenFeedback(msg, findQuestionForAnswer(i))}
                          >
                            反馈
                          </Button>
                        </div>
                      )}
                    </>
                  ) : (
                    <p>{msg.content}</p>
                  )}
                </div>
              </div>
            );
          })
        )}
        {loading && (
          <div className="wiki-chat-msg wiki-chat-msg--assistant">
            <div className="wiki-chat-msg-avatar"><Bot size={16} /></div>
            <div className="wiki-chat-msg-content">
              {steps.length > 0 ? (
                <StepTimeline steps={steps} currentStatus={status} />
              ) : (
                <><Spin size={16} /> <span style={{ marginLeft: 8, color: '#9ca3af' }}>{status || '思考中...'}</span></>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="wiki-chat-input">
        <Input.TextArea
          value={input}
          onChange={setInput}
          onKeyDown={handleKeyDown}
          placeholder="输入问题，按 Enter 发送..."
          autoSize={{ minRows: 1, maxRows: 4 }}
          disabled={loading}
        />
        <VoiceInput
          disabled={loading}
          onResult={(text) => setInput((prev) => (prev ? prev + ' ' : '') + text)}
        />
        <Button
          type="primary"
          icon={<Send size={14} />}
          onClick={handleSend}
          loading={loading}
          disabled={!input.trim()}
        />
      </div>
      <Modal
        title="提交问答反馈"
        visible={!!feedbackTarget}
        onCancel={() => setFeedbackTarget(null)}
        onOk={handleSubmitFeedback}
        confirmLoading={feedbackSubmitting}
        okText="提交反馈"
        cancelText="取消"
      >
        <div className="feedback-dialog-body">
          <div className="feedback-field">
            <label>问题分类</label>
            <Radio.Group value={feedbackCategory} onChange={setFeedbackCategory}>
              {Object.entries(answerFeedbackCategoryLabels).map(([value, label]) => (
                <Radio key={value} value={value}>{label}</Radio>
              ))}
            </Radio.Group>
          </div>
          <div className="feedback-field">
            <label>严重程度</label>
            <Radio.Group value={feedbackSeverity} onChange={setFeedbackSeverity}>
              <Radio value="info">信息</Radio>
              <Radio value="suggest">建议</Radio>
              <Radio value="warn">警告</Radio>
              <Radio value="error">错误</Radio>
            </Radio.Group>
          </div>
          <div className="feedback-field">
            <label>关联问题</label>
            <pre className="feedback-preview">{feedbackTarget?.question || '未找到关联问题'}</pre>
          </div>
          <div className="feedback-field">
            <label>反馈内容</label>
            <Input.TextArea
              value={feedbackComment}
              onChange={setFeedbackComment}
              placeholder="说明是知识数据不对、关联关系不对、回答逻辑不对，还是需要调整智能体 Skill..."
              autoSize={{ minRows: 3, maxRows: 8 }}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

function AnswerFileGenerationPanel({
  scope,
  agents,
  selectedAgentId,
  outputFormat,
  generationProgress,
  onAgentChange,
  onFormatChange,
  onGenerate,
}: {
  scope: string;
  agents: AgentInfo[];
  selectedAgentId?: number;
  outputFormat: OutputFormat;
  generationProgress?: GenerationProgress;
  onAgentChange: (id: number | undefined) => void;
  onFormatChange: (format: OutputFormat) => void;
  onGenerate: () => void;
}) {
  const generating = generationProgress?.status === 'running';
  const generatedFile = generationProgress?.generatedFile;
  const hasError = generationProgress?.status === 'error';
  const activeFormat = generationProgress?.format || outputFormat;
  return (
    <div className="wiki-answer-file-panel">
      <div className="wiki-answer-file-panel__title">
        <FileText size={13} />
        <span>生成资料文件</span>
        <Tag size="small" color={scope === 'project' ? 'green' : 'arcoblue'}>
          保存到{generationProgress?.spaceLabel || getTargetSpaceLabel(scope)}
        </Tag>
        {generationProgress && (
          <Tag
            size="small"
            color={generationProgress.status === 'success' ? 'green' : generationProgress.status === 'error' ? 'red' : 'orange'}
          >
            {generationProgress.status === 'success' ? '已完成' : generationProgress.status === 'error' ? '生成失败' : '生成中'}
          </Tag>
        )}
      </div>
      {generationProgress && (
        <div className={`wiki-answer-file-panel__progress wiki-answer-file-panel__progress--${generationProgress.status}`}>
          <div className="wiki-answer-file-panel__progress-head">
            <span>{generationProgress.message}</span>
            <span>{generationProgress.percent}%</span>
          </div>
          <div className="wiki-answer-file-panel__progress-track">
            <div
              className="wiki-answer-file-panel__progress-bar"
              style={{ width: `${generationProgress.percent}%` }}
            />
          </div>
          <div className="wiki-answer-file-panel__progress-meta">
            <span>格式：{formatLabels[activeFormat]}</span>
            {generationProgress.agentName && <span>智能体：{generationProgress.agentName}</span>}
          </div>
          {hasError && generationProgress.error && (
            <div className="wiki-answer-file-panel__error">{generationProgress.error}</div>
          )}
        </div>
      )}
      <div className="wiki-answer-file-panel__controls">
        <Select
          size="small"
          value={selectedAgentId}
          placeholder="选择智能体"
          style={{ width: 180 }}
          showSearch
          disabled={generating || agents.length === 0}
          onChange={(value) => onAgentChange(value ? Number(value) : undefined)}
        >
          {agents.map((agent) => (
            <Select.Option key={agent.id} value={agent.id}>
              {agent.name}
            </Select.Option>
          ))}
        </Select>
        <Select
          size="small"
          value={outputFormat}
          style={{ width: 96 }}
          disabled={generating}
          onChange={(value) => onFormatChange(value as OutputFormat)}
        >
          <Select.Option value="html">HTML</Select.Option>
          <Select.Option value="pdf">PDF</Select.Option>
          <Select.Option value="word">Word</Select.Option>
        </Select>
        <Button
          size="small"
          type="primary"
          loading={generating}
          disabled={!selectedAgentId || agents.length === 0}
          onClick={onGenerate}
        >
          {hasError ? '重新生成' : '生成'}
        </Button>
      </div>
      {generatedFile && (
        <div className="wiki-answer-file-panel__result">
          已生成 {formatLabels[generatedFile.format]}：{generatedFile.fileName}
          {generatedFile.agentName ? ` · ${generatedFile.agentName}` : ''}
        </div>
      )}
    </div>
  );
}

// Step timeline: shows thinking steps in real-time during queries
function StepTimeline({ steps, currentStatus }: { steps: StepInfo[]; currentStatus: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {steps.map((s, i) => {
        const isDone = s.done;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <div style={{
              width: 18, height: 18, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: isDone ? '#e8f5e9' : '#e3f2fd', flexShrink: 0, marginTop: 1,
              fontSize: 11,
            }}>
              {isDone ? '✓' : <Spin size={10} />}
            </div>
            <span style={{ fontSize: 13, color: isDone ? '#4caf50' : '#1976d2', lineHeight: '18px' }}>
              {s.message}
            </span>
          </div>
        );
      })}
      {currentStatus && steps.length > 0 && !steps[steps.length - 1].done && (
        <div style={{ marginLeft: 26, fontSize: 12, color: '#9ca3af' }}>
          <Spin size={10} /> <span style={{ marginLeft: 4 }}>{currentStatus}</span>
        </div>
      )}
    </div>
  );
}

// Collapsed steps: shows a summary of thinking steps in completed messages
function CollapsibleSteps({ steps }: { steps: StepInfo[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!steps || steps.length === 0) return null;

  return (
    <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: '1px solid #f0f0f0' }}>
      <span
        onClick={() => setExpanded(v => !v)}
        style={{ fontSize: 11, color: '#9ca3af', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, userSelect: 'none' }}
      >
        {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        思考过程 ({steps.length} 步)
      </span>
      {expanded && (
        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {steps.map((s, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#6b7280' }}>
              <span style={{ color: '#4caf50' }}>✓</span>
              {s.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Collapsible references: show ~2 lines by default, with expand/collapse
function CollapsibleRefs({ references, onNavigate, answerContent }: { references: Reference[]; onNavigate?: (path: string, answerContent?: string) => void; answerContent?: string }) {
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (el) {
      // Check if content exceeds 2 lines (~52px with tag height 22px + 4px gap)
      setOverflows(el.scrollHeight > 56);
    }
  }, [references]);

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #f0f0f0' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4, gap: 6 }}>
        <span style={{ fontSize: 11, color: '#9ca3af', display: 'flex', alignItems: 'center', gap: 2 }}>
          <BookOpen size={11} />
          引用来源
        </span>
        <span style={{ fontSize: 11, color: '#6b7280', background: '#f3f4f6', borderRadius: 8, padding: '0 6px', lineHeight: '18px' }}>
          共 {references.length} 个文件
        </span>
        {overflows && (
          <span
            onClick={() => setExpanded((v) => !v)}
            style={{ fontSize: 11, color: '#6366f1', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 2, userSelect: 'none' }}
          >
            {expanded ? (<><ChevronUp size={12} />收起</>) : (<><ChevronDown size={12} />展开</>)}
          </span>
        )}
      </div>
      <div
        ref={containerRef}
        style={{
          maxHeight: expanded ? 'none' : 52,
          overflow: 'hidden',
          transition: 'max-height 0.25s ease',
          lineHeight: '26px',
        }}
      >
        {references.map((ref, ri) => (
          <Tag
            key={ri}
            size="small"
            color="arcoblue"
            style={{ fontSize: 11, marginRight: 4, marginBottom: 4, cursor: onNavigate ? 'pointer' : 'default' }}
            onClick={() => onNavigate?.(ref.path, answerContent)}
            title={`点击查看: ${ref.path}`}
          >
            {ref.title.replace(/^wiki\//, '').replace(/\.md$/, '')}
          </Tag>
        ))}
      </div>
    </div>
  );
}

function simpleMarkdown(text: string): string {
  let h = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  h = h.replace(/```[\w]*\r?\n([\s\S]*?)```/gm, (_, c) => `<pre><code>${c}</code></pre>`);
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/`(.+?)`/g, '<code>$1</code>');
  h = h.replace(/^### (.+)$/gm, '<h4 style="margin:8px 0 4px;font-size:14px">$1</h4>');
  h = h.replace(/^## (.+)$/gm, '<h3 style="margin:10px 0 6px;font-size:15px">$1</h3>');
  h = h.replace(/^# (.+)$/gm, '<h2 style="margin:12px 0 8px;font-size:16px">$1</h2>');
  h = h.replace(/\[\[([^\]]+)\]\]/g, (_: string, p: string) =>
    `<a class="wikilink" href="#" data-path="${p}" title="点击查看: ${p}">${p}</a>`);
  h = h.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_: string, label: string, href: string) => {
    if (href.startsWith('http')) {
      return `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
    }
    return `<a class="wikilink" href="#" data-path="${href}" title="点击查看: ${href}">${label}</a>`;
  });
  h = h.replace(/((?:^\|.+\|\r?\n)+)/gm, (block) => {
    const rows = block.trim().split('\n').filter(r => !/^\|[-: |]+\|$/.test(r.trim()));
    const [head, ...body] = rows;
    const ths = (head.match(/\|([^|]+)/g) || []).map(c => `<th style="padding:4px 8px;border:1px solid #e5e6eb;background:#f7f8fa;font-size:12px">${c.slice(1).trim()}</th>`).join('');
    const trs = body.map(r => {
      const tds = (r.match(/\|([^|]+)/g) || []).map(c => `<td style="padding:4px 8px;border:1px solid #e5e6eb;font-size:12px">${c.slice(1).trim()}</td>`).join('');
      return `<tr>${tds}</tr>`;
    }).join('');
    return `<table style="border-collapse:collapse;margin:8px 0;width:100%"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
  });
  h = h.replace(/^&gt; (.+)$/gm, '<blockquote style="margin:4px 0;padding:4px 12px;border-left:3px solid #6366f1;color:#6b7280;font-size:13px">$1</blockquote>');
  h = h.replace(/^---$/gm, '<hr style="margin:8px 0;border:none;border-top:1px solid #e5e6eb">');
  h = h.replace(/\n/g, '<br/>');
  return h;
}
