import React, { useState, useEffect, useCallback } from 'react';
import { Tabs, Spin, Empty, Message, Button } from '@arco-design/web-react';
import { BookOpen, GitBranch, MessageSquare, Clock, Bot, Brain, Settings } from 'lucide-react';
import { fetchTree, fetchGraph, fetchAudits, fetchLogs } from './wikiApi';
import type { TreeNode, GraphData, AuditEntry, WikiLog } from './wikiApi';
import WikiBrowser from './WikiBrowser';
import KnowledgeGraph from './KnowledgeGraph';
import AuditPanel from './AuditPanel';
import LogPanel from './LogPanel';
import WikiChat from './WikiChat';
import WikiSettings from './WikiSettings';
import './wiki.css';

const { TabPane } = Tabs;

export default function WikiPage() {
  const [activeTab, setActiveTab] = useState('browser');
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [logs, setLogs] = useState<WikiLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<'project' | 'user'>('user');
  const [selectedPagePath, setSelectedPagePath] = useState<string | null>(null);
  const [graphReferrer, setGraphReferrer] = useState(false);
  const [chatReferrer, setChatReferrer] = useState(false);
  const [highlightContext, setHighlightContext] = useState<string | null>(null);

  const loadTree = useCallback(async () => {
    try {
      const t = await fetchTree(scope);
      setTree(t);
    } catch { /* empty */ }
  }, [scope]);

  const loadGraph = useCallback(async () => {
    try {
      const g = await fetchGraph(scope);
      setGraph(g);
    } catch { /* empty */ }
  }, [scope]);

  const loadAudits = useCallback(async () => {
    try {
      const { entries } = await fetchAudits(undefined, 'all');
      setAudits(entries);
    } catch { /* empty */ }
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      const { logs: l } = await fetchLogs(scope);
      setLogs(l);
    } catch { /* empty */ }
  }, [scope]);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadTree(), loadGraph(), loadAudits(), loadLogs()]).finally(() =>
      setLoading(false),
    );
  }, [loadTree, loadGraph, loadAudits, loadLogs]);

  useEffect(() => {
    const handleComplete = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string; paths?: string[] }>).detail;
      if (detail?.scope && detail.scope !== scope) return;
      loadTree();
      loadGraph();
      loadLogs();
      const firstPath = detail?.paths?.[0];
      if (firstPath) {
        setSelectedPagePath(firstPath);
        setActiveTab('browser');
      }
    };
    window.addEventListener('ingest:complete', handleComplete);
    return () => window.removeEventListener('ingest:complete', handleComplete);
  }, [loadTree, loadGraph, loadLogs, scope]);

  const handleTabChange = (key: string) => {
    setActiveTab(key);
    if (key === 'graph') loadGraph();
    if (key === 'audit') loadAudits();
    if (key === 'logs') loadLogs();
  };

  return (
    <div className="wiki-page">
      <div className="wiki-header">
        <div className="wiki-header-left">
          <h2 className="wiki-title">知识库</h2>
          <Button
            type="primary"
            size="small"
            onClick={() => window.dispatchEvent(new CustomEvent('ingest:open', { detail: { scope } }))}
            style={{ display: 'flex', alignItems: 'center', gap: 4 }}
          >
            <Brain size={14} /> AI 学习
          </Button>
        </div>
        <div className="wiki-scope-switch">
          <button
            className={`scope-btn ${scope === 'project' ? 'active' : ''}`}
            onClick={() => setScope('project')}
          >
            项目知识库
          </button>
          <button
            className={`scope-btn ${scope === 'user' ? 'active' : ''}`}
            onClick={() => setScope('user')}
          >
            个人知识库
          </button>
        </div>
      </div>

      {loading && !tree ? (
        <div className="wiki-loading">
          <Spin size={32} />
        </div>
      ) : (
        <Tabs activeTab={activeTab} onChange={handleTabChange} type="rounded">
          <TabPane
            key="browser"
            title={
              <span className="tab-label">
                <BookOpen size={16} />
                Wiki 浏览
              </span>
            }
          >
            <WikiBrowser
              tree={tree}
              audits={audits}
              scope={scope}
              initialPath={selectedPagePath}
              onAuditCreated={loadAudits}
              onTreeChanged={loadTree}
              onBackToGraph={graphReferrer ? () => {
                setGraphReferrer(false);
                setSelectedPagePath(null);
                setActiveTab('graph');
              } : undefined}
              onBackToChat={chatReferrer ? () => {
                setChatReferrer(false);
                setSelectedPagePath(null);
                setHighlightContext(null);
                setActiveTab('chat');
              } : undefined}
              highlightContext={highlightContext}
            />
          </TabPane>
          <TabPane
            key="chat"
            title={
              <span className="tab-label">
                <Bot size={16} />
                知识问答
              </span>
            }
          >
            <WikiChat
              scope={scope}
              onFeedbackCreated={loadAudits}
              onNavigate={(path, answerContent) => {
                setSelectedPagePath(path);
                setChatReferrer(true);
                setHighlightContext(answerContent || null);
                setActiveTab('browser');
              }}
            />
          </TabPane>
          <TabPane
            key="graph"
            title={
              <span className="tab-label">
                <GitBranch size={16} />
                知识图谱
              </span>
            }
          >
            <KnowledgeGraph graph={graph} onNodeClick={(path: string) => {
              setSelectedPagePath(path);
              setGraphReferrer(true);
              setActiveTab('browser');
            }} />
          </TabPane>
          <TabPane
            key="audit"
            title={
              <span className="tab-label">
                <MessageSquare size={16} />
                反馈中心
                {audits.filter((a) => a.status === 'open').length > 0 && (
                  <span className="audit-badge">
                    {audits.filter((a) => a.status === 'open').length}
                  </span>
                )}
              </span>
            }
          >
            <AuditPanel audits={audits} onRefresh={loadAudits} />
          </TabPane>
          <TabPane
            key="logs"
            title={
              <span className="tab-label">
                <Clock size={16} />
                操作日志
              </span>
            }
          >
            <LogPanel logs={logs} onRefresh={loadLogs} />
          </TabPane>
          <TabPane
            key="settings"
            title={
              <span className="tab-label">
                <Settings size={16} />
                设置
              </span>
            }
          >
            <WikiSettings scope={scope} />
          </TabPane>
        </Tabs>
      )}
    </div>
  );
}
