import React, { useState, useCallback, useRef, useEffect } from 'react';
import { Empty, Spin, Modal, Input, Radio, Message, Button, Tag } from '@arco-design/web-react';
import { ChevronRight, ChevronDown, FileText, Folder, MessageSquare, Brain, BookOpen, GitBranch } from 'lucide-react';
import { fetchPage, createAudit, ingestFiles } from './wikiApi';
import type { TreeNode, RenderedPage, AuditEntry } from './wikiApi';
import OfficeFilePreview from '../../components/OfficeFilePreview';

const OFFICE_EXTS = new Set(['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt']);

const { TextArea } = Input;

const CATEGORY_LABELS: Record<string, string> = {
  knowledge_data: '知识数据',
  knowledge_relation: '知识关联',
  answer_logic: '回答逻辑',
  agent_skill: '智能体 Skill',
  other: '其他',
};

/**
 * Extract key numbers/phrases from AI answer and highlight matching text in wiki page HTML.
 * Only highlights inside text nodes (not inside HTML tags).
 */
function highlightHtml(html: string, answerContent: string): string {
  // Extract significant numbers (e.g. 12,678.67, 49793.50, 83.2%)
  const numberMatches = answerContent.match(/[\d,]+\.?\d+%?/g) || [];
  // Keep numbers with at least 3 digits (filter out trivial ones like "1", "2")
  const significantNumbers = numberMatches.filter(n => n.replace(/[,%]/g, '').length >= 3);

  // Extract **bold** phrases from the answer (these are typically key entities)
  const boldMatches: string[] = [];
  const boldRegex = /\*\*(.+?)\*\*/g;
  let m;
  while ((m = boldRegex.exec(answerContent)) !== null) {
    if (m[1].length >= 2 && m[1].length <= 30) boldMatches.push(m[1]);
  }

  // Combine all highlight terms, deduplicate
  const terms = [...new Set([...significantNumbers, ...boldMatches])].filter(Boolean);
  if (terms.length === 0) return html;

  // Escape special regex chars
  const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Sort by length desc so longer matches take priority
  escaped.sort((a, b) => b.length - a.length);

  const pattern = new RegExp(`(${escaped.join('|')})`, 'g');

  // Only highlight inside text content, not inside HTML tags
  // Split by HTML tags, process only non-tag parts
  return html.replace(/(<[^>]*>)|([^<]+)/g, (match, tag, text) => {
    if (tag) return tag; // HTML tag — return as-is
    if (!text) return match;
    return text.replace(pattern, '<mark class="wiki-highlight">$1</mark>');
  });
}

interface Props {
  tree: TreeNode | null;
  audits: AuditEntry[];
  scope: string;
  initialPath?: string | null;
  onAuditCreated: () => void;
  onTreeChanged: () => void;
  onBackToGraph?: () => void;
  onBackToChat?: () => void;
  highlightContext?: string | null;
}

export default function WikiBrowser({ tree, audits, scope, initialPath, onAuditCreated, onTreeChanged, onBackToGraph, onBackToChat, highlightContext }: Props) {
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [page, setPage] = useState<RenderedPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());

  // Feedback state
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [feedbackPos, setFeedbackPos] = useState({ x: 0, y: 0 });
  const [dialogVisible, setDialogVisible] = useState(false);
  const [selText, setSelText] = useState('');
  const [selStart, setSelStart] = useState(0);
  const [selEnd, setSelEnd] = useState(0);
  const [severity, setSeverity] = useState('warn');
  const [category, setCategory] = useState('knowledge_data');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const contentRef = useRef<HTMLDivElement>(null);

  const loadPage = useCallback(async (path: string) => {
    setLoading(true);
    try {
      const p = await fetchPage(path, scope);
      setPage(p);
      setCurrentPath(path);
    } catch {
      // Fallback: try the other scope (chat references may use a different scope)
      const otherScope = scope === 'project' ? 'user' : 'project';
      try {
        const p = await fetchPage(path, otherScope);
        setPage(p);
        setCurrentPath(path);
      } catch {
        Message.error('加载页面失败');
      }
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    if (initialPath) {
      loadPage(initialPath);
    }
  }, [initialPath, loadPage]);

  const handleToggleSelect = useCallback((path: string) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleIngest = useCallback(async () => {
    if (selectedFiles.size === 0) return;
    setIngesting(true);
    try {
      const result = await ingestFiles(Array.from(selectedFiles), scope);
      Message.success(`AI学习完成，生成 ${result.pagesCreated} 个知识页面`);
      setSelectedFiles(new Set());
      onTreeChanged();
    } catch (err: any) {
      Message.error(err.message || 'AI学习失败');
    } finally {
      setIngesting(false);
    }
  }, [selectedFiles, scope, onTreeChanged]);

  // Text selection → feedback popover
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const handleMouseUp = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setFeedbackVisible(false);
        return;
      }
      const text = sel.toString().trim();
      if (!text || !page?.raw) {
        setFeedbackVisible(false);
        return;
      }

      // Find selection offsets in raw markdown
      const rawIdx = page.raw.indexOf(text);
      if (rawIdx === -1) {
        setFeedbackVisible(false);
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const containerRect = el.getBoundingClientRect();

      setSelText(text);
      setSelStart(rawIdx);
      setSelEnd(rawIdx + text.length);
      setFeedbackPos({
        x: rect.left - containerRect.left + rect.width / 2,
        y: rect.top - containerRect.top - 8,
      });
      setFeedbackVisible(true);
    };

    el.addEventListener('mouseup', handleMouseUp);
    return () => el.removeEventListener('mouseup', handleMouseUp);
  }, [page]);

  const handleOpenDialog = () => {
    setFeedbackVisible(false);
    setDialogVisible(true);
    setSeverity('warn');
    setCategory('knowledge_data');
    setComment('');
  };

  const handleSubmitFeedback = async () => {
    if (!comment.trim()) {
      Message.warning('请输入评论内容');
      return;
    }
    if (!page || !currentPath) return;

    setSubmitting(true);
    try {
      await createAudit({
        target: currentPath,
        rawMarkdown: page.raw,
        selStart,
        selEnd,
        comment: comment.trim(),
        severity,
        scope,
        feedbackType: 'wiki_page',
        category,
        targetType: 'wiki_page',
        targetTitle: page.title || currentPath,
        source: 'web-viewer',
      });
      Message.success('反馈已提交');
      setDialogVisible(false);
      onAuditCreated();
    } catch {
      Message.error('提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const pageAudits = audits.filter(
    (a) => a.target === currentPath && a.status === 'open',
  );

  return (
    <div className="wiki-browser">
      {/* Left: Tree */}
      <aside className="wiki-tree">
        <div className="wiki-tree-header">
          导航
          {scope === 'user' && selectedFiles.size > 0 && (
            <Button
              type="primary"
              size="mini"
              loading={ingesting}
              icon={<Brain size={12} />}
              onClick={handleIngest}
              style={{ marginLeft: 'auto', fontSize: 11 }}
            >
              AI学习 ({selectedFiles.size})
            </Button>
          )}
        </div>
        {tree ? (
          <TreeView
            node={tree}
            onSelect={loadPage}
            currentPath={currentPath}
            scope={scope}
            selectedFiles={selectedFiles}
            onToggleSelect={handleToggleSelect}
          />
        ) : (
          <Empty description="暂无页面" />
        )}
      </aside>

      {/* Center: Content */}
      <main className="wiki-content" ref={contentRef}>
        {loading ? (
          <div className="wiki-content-loading"><Spin size={24} /></div>
        ) : page ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: (onBackToGraph || onBackToChat) ? 4 : 0 }}>
              {onBackToGraph && (
                <Button
                  size="small"
                  type="outline"
                  onClick={onBackToGraph}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                >
                  <GitBranch size={14} /> 返回图谱
                </Button>
              )}
              {onBackToChat && (
                <Button
                  size="small"
                  type="outline"
                  onClick={onBackToChat}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                >
                  <MessageSquare size={14} /> 返回对话
                </Button>
              )}
              {page.title && <h1 className="wiki-page-title" style={{ margin: 0 }}>{page.title}</h1>}
            </div>
            {page.isCosFile && page.fileExt && OFFICE_EXTS.has(page.fileExt) && page.cosFilePath ? (
              <OfficeFilePreview filePath={page.cosFilePath} cosUrl={page.cosUrl} style={{ minHeight: '80vh' }} />
            ) : (
              <div
                className="wiki-rendered-content"
                dangerouslySetInnerHTML={{ __html: highlightContext ? highlightHtml(page.html, highlightContext) : page.html }}
                onClick={(e) => {
                  const target = e.target as HTMLElement;
                  const anchor = target.closest('a') as HTMLAnchorElement | null;
                  if (!anchor) return;
                  const href = anchor.getAttribute('href') || '';
                  let targetPath = anchor.getAttribute('data-wikilink-target') || anchor.getAttribute('data-path') || '';
                  if (!targetPath && href.startsWith('#wiki-page=')) targetPath = decodeURIComponent(href.replace('#wiki-page=', ''));
                  if (!targetPath && href && !/^https?:\/\//i.test(href) && !href.startsWith('#')) targetPath = href;
                  if (!targetPath) return;
                  e.preventDefault();
                  loadPage(targetPath);
                }}
              />
            )}
          </>
        ) : (
          <div className="wiki-empty-state">
            <Empty description="选择左侧页面开始浏览" />
          </div>
        )}

        {/* Feedback popover */}
        {feedbackVisible && (
          <div
            className="feedback-popover"
            style={{
              left: feedbackPos.x,
              top: feedbackPos.y,
              transform: 'translate(-50%, -100%)',
            }}
          >
            <button className="feedback-trigger" onClick={handleOpenDialog}>
              <MessageSquare size={14} /> 添加反馈
            </button>
          </div>
        )}
      </main>

      {/* Right: Page audits */}
      <aside className="wiki-audit-sidebar">
        <div className="wiki-audit-header">
          开放审计 ({pageAudits.length})
        </div>
        {pageAudits.length === 0 ? (
          <p className="wiki-audit-empty">暂无审计</p>
        ) : (
          <div className="wiki-audit-list">
            {pageAudits.map((a) => (
              <div key={a.id} className={`audit-item severity-${a.severity}`}>
                <Tag
                  size="small"
                  color={
                    a.severity === 'error' ? 'red'
                    : a.severity === 'warn' ? 'orange'
                    : a.severity === 'suggest' ? 'blue'
                    : 'gray'
                  }
                >
                  {a.severity}
                </Tag>
                <Tag size="small" color="arcoblue" style={{ marginLeft: 4 }}>
                  {CATEGORY_LABELS[a.category || 'knowledge_data'] || a.category}
                </Tag>
                <div className="audit-item-text">"{a.anchorText}"</div>
                <div className="audit-item-comment">{a.comment}</div>
              </div>
            ))}
          </div>
        )}
      </aside>

      {/* Feedback dialog */}
      <Modal
        title="提交知识页反馈"
        visible={dialogVisible}
        onCancel={() => setDialogVisible(false)}
        onOk={handleSubmitFeedback}
        confirmLoading={submitting}
        okText="提交反馈"
        cancelText="取消"
      >
        <div className="feedback-dialog-body">
          <div className="feedback-field">
            <label>选中文本</label>
            <pre className="feedback-preview">{selText}</pre>
          </div>
          <div className="feedback-field">
            <label>严重程度</label>
            <Radio.Group value={severity} onChange={setSeverity}>
              <Radio value="info">信息</Radio>
              <Radio value="suggest">建议</Radio>
              <Radio value="warn">警告</Radio>
              <Radio value="error">错误</Radio>
            </Radio.Group>
          </div>
          <div className="feedback-field">
            <label>问题分类</label>
            <Radio.Group value={category} onChange={setCategory}>
              <Radio value="knowledge_data">知识数据</Radio>
              <Radio value="knowledge_relation">知识关联</Radio>
              <Radio value="other">其他</Radio>
            </Radio.Group>
          </div>
          <div className="feedback-field">
            <label>评论（支持 Markdown）</label>
            <TextArea
              value={comment}
              onChange={setComment}
              placeholder="说明哪里不对，应该如何修改..."
              autoSize={{ minRows: 3, maxRows: 8 }}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

// ===================== TreeView sub-component =====================

const READABLE_EXTS = new Set([
  'md', 'txt', 'json', 'yml', 'yaml', 'xml', 'csv', 'log',
  'js', 'ts', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php',
  'sql', 'sh', 'bat', 'ini', 'toml', 'html', 'htm', 'css',
]);

function isRawSection(path: string): boolean {
  return path === '__cosroot__' || path === '原始资料' || path.startsWith('__cosroot__');
}

function isWikiSection(path: string): boolean {
  return path === '__wikiroot__' || path.startsWith('wiki/');
}

function isIngestable(name: string): boolean {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return READABLE_EXTS.has(ext);
}

function TreeView({
  node,
  onSelect,
  currentPath,
  depth = 0,
  scope,
  selectedFiles,
  onToggleSelect,
  inRawSection = false,
}: {
  node: TreeNode;
  onSelect: (path: string) => void;
  currentPath: string | null;
  depth?: number;
  scope?: string;
  selectedFiles?: Set<string>;
  onToggleSelect?: (path: string) => void;
  inRawSection?: boolean;
}) {
  const isRaw = inRawSection || node.path === '__cosroot__';
  const isWiki = node.path === '__wikiroot__';
  const [expanded, setExpanded] = useState(depth < 2);

  if (node.kind === 'file') {
    const showCheckbox = scope === 'user' && isRaw && isIngestable(node.name) && onToggleSelect;
    const checked = selectedFiles?.has(node.path) ?? false;
    const isWikiFile = isWikiSection(node.path);

    return (
      <div
        className={`tree-item tree-file ${currentPath === node.path ? 'active' : ''}`}
        style={{ paddingLeft: depth * 16 + 8 }}
        onClick={() => onSelect(node.path)}
      >
        {showCheckbox && (
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => {
              e.stopPropagation();
              onToggleSelect(node.path);
            }}
            onClick={(e) => e.stopPropagation()}
            style={{ marginRight: 4, cursor: 'pointer' }}
          />
        )}
        {isWikiFile ? <BookOpen size={14} style={{ color: '#6366f1' }} /> : <FileText size={14} />}
        <span>{node.name}</span>
      </div>
    );
  }

  const sectionIcon = isWiki
    ? <BookOpen size={14} style={{ color: '#6366f1' }} />
    : isRaw
    ? <Folder size={14} style={{ color: '#f59e0b' }} />
    : <Folder size={14} />;

  return (
    <div>
      <div
        className={`tree-item tree-dir ${isRaw || isWiki ? 'tree-section' : ''}`}
        style={{ paddingLeft: depth * 16 + 8 }}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {sectionIcon}
        <span>{node.name}</span>
        {isWiki && (
          <span className="tree-badge wiki-badge">AI</span>
        )}
      </div>
      {expanded &&
        node.children?.map((child) => (
          <TreeView
            key={child.path}
            node={child}
            onSelect={onSelect}
            currentPath={currentPath}
            depth={depth + 1}
            scope={scope}
            selectedFiles={selectedFiles}
            onToggleSelect={onToggleSelect}
            inRawSection={isRaw}
          />
        ))}
    </div>
  );
}
