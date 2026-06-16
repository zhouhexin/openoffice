import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Modal, Button, Progress, Empty, Message, Tag, Notification } from '@arco-design/web-react';
import { ChevronRight, ChevronDown, Folder, FileText, CheckSquare, Square, Minimize2, Pause, Play } from 'lucide-react';
import { fetchTree, fetchLearnedFiles, fetchPresets, testPresetConnection, fetchPagePaths, fetchSourcePages, deletePagesBatch, fetchActiveIngestTask, createIngestTask, resumeIngestTask as resumeIngestTaskApi, pauseIngestTask as pauseIngestTaskApi, previewMissingSourceKnowledge, cleanupMissingSourceKnowledge } from './wikiApi';
import type { TreeNode, PresetRow, IngestTask } from './wikiApi';

interface Props {
  visible: boolean;
  scope: string;
  onClose: () => void;
  onComplete: (detail?: { scope: string; paths?: string[] }) => void;
  onRestore?: () => void;
}

interface LogEntry {
  type: string;
  message: string;
  time: string;
}

const READABLE_EXTS = new Set([
  'md', 'txt', 'json', 'yml', 'yaml', 'xml', 'csv', 'log',
  'js', 'ts', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php',
  'sql', 'sh', 'bat', 'ini', 'toml', 'html', 'htm', 'css',
  'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'pdf',
]);

function isIngestable(name: string): boolean {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return READABLE_EXTS.has(ext);
}

function collectFiles(node: TreeNode): string[] {
  if (node.kind === 'file') return isIngestable(node.name) ? [node.path] : [];
  return (node.children || []).flatMap(collectFiles);
}

function collectRawFiles(node: TreeNode): string[] {
  if (!node.children) return [];
  const rawSection = node.children.find(c => c.path === '__cosroot__');
  if (!rawSection) return collectFiles(node);
  return collectFiles(rawSection);
}

function formatTokens(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function formatEta(ms: number): string {
  if (ms <= 0) return '--';
  const sec = Math.ceil(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const s = sec % 60;
  if (min < 60) return `${min}m${s > 0 ? s + 's' : ''}`;
  return `${Math.floor(min / 60)}h${min % 60}m`;
}

type Phase = 'select' | 'running' | 'paused' | 'done';
type LlmStatus = 'idle' | 'checking' | 'connected' | 'error' | 'timeout' | 'ocr';

export default function IngestModal({ visible, scope, onClose, onComplete, onRestore }: Props) {
  const location = useLocation();
  const prevPathRef = useRef(location.pathname);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [learnedFiles, setLearnedFiles] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>('select');
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [statusText, setStatusText] = useState('');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [totalTokens, setTotalTokens] = useState(0);
  const [ocrTokens, setOcrTokens] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const [eta, setEta] = useState('--');
  const [llmStatus, setLlmStatus] = useState<LlmStatus>('idle');
  const [llmModelName, setLlmModelName] = useState('');
  const [llmError, setLlmError] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const remainingFilesRef = useRef<string[]>([]);
  const startTimeRef = useRef(0);
  const filesProcessedRef = useRef(0);
  const tokenWatchRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oldPagePathsRef = useRef<Set<string>>(new Set());
  const newCreatedPathsRef = useRef<Set<string>>(new Set());
  const taskIdRef = useRef<string | null>(null);
  const [pendingTask, setPendingTask] = useState<IngestTask | null>(null);

  const prevScopeRef = useRef(scope);

  // Auto-minimize when user navigates away or switches scope while learning
  useEffect(() => {
    const routeChanged = prevPathRef.current !== location.pathname;
    const scopeChanged = prevScopeRef.current !== scope;
    prevPathRef.current = location.pathname;
    prevScopeRef.current = scope;
    if ((routeChanged || scopeChanged) && (phase === 'running' || phase === 'paused' || phase === 'done') && !minimized) {
      setMinimized(true);
    }
  }, [location.pathname, scope, phase, minimized]);

  // When user clicks "AI 学习" again while already running, just restore (un-minimize)
  useEffect(() => {
    const handleIngestOpen = () => {
      if ((phase === 'running' || phase === 'paused' || phase === 'done') && minimized) {
        setMinimized(false);
      }
    };
    window.addEventListener('ingest:open', handleIngestOpen);
    return () => window.removeEventListener('ingest:open', handleIngestOpen);
  }, [phase, minimized]);

  const loadTree = useCallback(async () => {
    setLoading(true);
    try {
      const [t, learned] = await Promise.all([
        fetchTree(scope),
        fetchLearnedFiles(scope),
      ]);
      setTree(t);
      const learnedSet = new Set(Object.keys(learned));
      setLearnedFiles(learnedSet);
      const allFiles = collectRawFiles(t);
      const unlearned = allFiles.filter(f => !learnedSet.has(f));
      setSelected(new Set(unlearned));
    } catch {
      Message.error('加载文件树失败');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  const checkMissingSourceKnowledge = useCallback(async () => {
    try {
      const preview = await previewMissingSourceKnowledge(scope);
      if (!preview.missingSourceFiles?.length || !preview.deletedPages.length) return;
      Modal.confirm({
        title: '检测到原始资料已删除',
        content: `知识库中有 ${preview.missingSourceFiles.length} 个已学习原始资料已不存在，将删除 ${preview.deletedPages.length} 个由这些资料生成的 Wiki 知识页，并清理 ${preview.relatedPagesUpdated.length} 个关联页面。是否立即更新知识库？`,
        okText: '更新知识库',
        cancelText: '稍后处理',
        onOk: async () => {
          const result = await cleanupMissingSourceKnowledge(scope);
          Message.success(`知识库已更新：删除 ${result.deletedPages.length} 个知识页，清理 ${result.relatedPagesUpdated.length} 个关联页面，AI 修正 ${result.llmPagesUpdated.length} 个页面`);
          await loadTree();
          onComplete({ scope });
        },
      });
    } catch (err: any) {
      Message.warning(err.message || '检查已删除原始资料失败');
    }
  }, [scope, loadTree, onComplete]);

  useEffect(() => {
    if (visible && phase === 'select') {
      loadTree();
      checkMissingSourceKnowledge();
      setLogs([]);
      setProgress({ current: 0, total: 0 });
      setStatusText('');
      setTotalTokens(0);
      setOcrTokens(0);
      setEta('--');
      setMinimized(false);
      setLlmStatus('idle');
      setLlmModelName('');
      setLlmError('');
      fetchActiveIngestTask(scope).then(task => {
        if (task && (task.status === 'paused' || task.status === 'running' || task.status === 'pending')) {
          setPendingTask(task);
        } else {
          setPendingTask(null);
        }
      }).catch(() => setPendingTask(null));
    }
  }, [visible, loadTree, checkMissingSourceKnowledge, phase, scope]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  const toggleFile = (path: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleDir = (node: TreeNode) => {
    const files = collectFiles(node);
    setSelected(prev => {
      const next = new Set(prev);
      const allSelected = files.every(f => next.has(f));
      if (allSelected) {
        files.forEach(f => next.delete(f));
      } else {
        files.forEach(f => next.add(f));
      }
      return next;
    });
  };

  const selectAll = () => {
    if (!tree) return;
    const allFiles = collectRawFiles(tree);
    setSelected(new Set(allFiles));
  };

  const selectNone = () => setSelected(new Set());

  const checkLlmConnection = async (): Promise<boolean> => {
    setLlmStatus('checking');
    setLlmError('');
    try {
      let presets = await fetchPresets(scope);
      let active = presets.find(p => p.is_active);
      if (!active && scope === 'user') {
        presets = await fetchPresets('project');
        active = presets.find(p => p.is_active);
      }
      if (!active) {
        setLlmStatus('error');
        setLlmError('未配置激活的 AI 模型，请先在 AI 配置中设置');
        return false;
      }
      setLlmModelName(`${active.name} (${active.model})`);
      const result = await testPresetConnection({ presetId: active.id });
      if (result.code === 200) {
        setLlmStatus('connected');
        return true;
      } else {
        setLlmStatus('error');
        setLlmError(result.message || '模型连接失败');
        return false;
      }
    } catch (e: any) {
      setLlmStatus('error');
      setLlmError(e.message || '连接检测失败');
      return false;
    }
  };

  const runTaskStream = async (taskId: string, totalFiles: number, alreadyProcessed: number) => {
    const controller = new AbortController();
    abortRef.current = controller;
    const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

    const resetTokenWatch = () => {
      if (tokenWatchRef.current) clearTimeout(tokenWatchRef.current);
      tokenWatchRef.current = setTimeout(() => {
        setTotalTokens(prev => {
          if (prev === 0) setLlmStatus(cur => cur === 'ocr' ? cur : 'timeout');
          return prev;
        });
      }, 30000);
    };

    try {
      const result = await resumeIngestTaskApi(taskId, (event) => {
        const { type, data } = event;
        if (data.current !== undefined) {
          setProgress({ current: data.current, total: data.total || totalFiles });
        }
        setStatusText(data.message || '');
        resetTokenWatch();
        if (type === 'ocr_progress') {
          if (data.ocrTokens !== undefined && data.ocrTokens > 0) setOcrTokens(data.ocrTokens);
          setLlmStatus('ocr');
          if (tokenWatchRef.current) { clearTimeout(tokenWatchRef.current); tokenWatchRef.current = null; }
          return;
        }
        if (data.totalTokens !== undefined) {
          setTotalTokens(data.totalTokens);
          if (data.totalTokens > 0) {
            setLlmStatus('connected');
            if (tokenWatchRef.current) { clearTimeout(tokenWatchRef.current); tokenWatchRef.current = null; }
          }
        }
        if (type === 'page' && data.pagePath) newCreatedPathsRef.current.add(data.pagePath);
        if (type === 'done' || type === 'skip' || type === 'file_error') {
          filesProcessedRef.current = data.current || 0;
          const elapsed = Date.now() - startTimeRef.current;
          const avgPerFile = elapsed / (data.current || 1);
          const remaining = (data.total || totalFiles) - (data.current || 0);
          setEta(formatEta(avgPerFile * remaining));
        }
        if (type === 'paused') {
          setPhase('paused');
          setStatusText('已暂停');
          return;
        }
        const logType = type === 'error' || type === 'file_error' ? 'error'
          : type === 'page' ? 'success'
          : type === 'complete' ? 'complete'
          : type === 'skip' ? 'warning'
          : 'info';
        setLogs(prev => [...prev, { type: logType, message: data.message, time: now() }]);
      }, controller.signal);
      return result;
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setLogs(prev => [...prev, { type: 'warning', message: '学习已暂停，已生成的知识页面已保存', time: now() }]);
        return { hasError: false, aborted: true };
      }
      throw err;
    }
  };

  const doStartIngest = async (shouldCleanOld: boolean) => {
    const filePaths = Array.from(selected);
    const totalFiles = filePaths.length;
    remainingFilesRef.current = filePaths;
    filesProcessedRef.current = 0;
    startTimeRef.current = Date.now();

    if (shouldCleanOld) {
      const relearningFiles = filePaths.filter(f => learnedFiles.has(f));
      if (relearningFiles.length > 0) {
        const oldPaths = await fetchSourcePages(relearningFiles, scope);
        oldPagePathsRef.current = new Set(oldPaths);
      } else {
        oldPagePathsRef.current = new Set();
      }
    } else {
      oldPagePathsRef.current = new Set();
    }
    newCreatedPathsRef.current = new Set();

    setPhase('running');
    setLogs([]);
    setProgress({ current: 0, total: totalFiles });
    setStatusText('准备开始...');
    setTotalTokens(0);
    setOcrTokens(0);
    setEta('--');

    if (tokenWatchRef.current) clearTimeout(tokenWatchRef.current);
    tokenWatchRef.current = setTimeout(() => {
      setTotalTokens(prev => {
        if (prev === 0) setLlmStatus(cur => cur === 'ocr' ? cur : 'timeout');
        return prev;
      });
    }, 30000);

    const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

    try {
      const task = await createIngestTask(filePaths, scope, shouldCleanOld);
      taskIdRef.current = task.id;

      const result = await runTaskStream(task.id, totalFiles, 0);
      if (result && !(result as any).aborted) {
        if (shouldCleanOld && oldPagePathsRef.current.size > 0 && newCreatedPathsRef.current.size > 0) {
          const stalePaths = [...oldPagePathsRef.current].filter(p =>
            !newCreatedPathsRef.current.has(p) && !p.startsWith('wiki/concepts/'),
          );
          if (stalePaths.length > 0) {
            try {
              const deleted = await deletePagesBatch(stalePaths, scope);
              setLogs(prev => [...prev, { type: 'info', message: `已清理 ${deleted} 个旧知识页面（新模型生成了 ${newCreatedPathsRef.current.size} 个页面）`, time: now() }]);
            } catch {
              setLogs(prev => [...prev, { type: 'warning', message: '清理旧页面失败，请手动删除', time: now() }]);
            }
          } else {
            setLogs(prev => [...prev, { type: 'info', message: '新旧页面路径完全一致，无需清理', time: now() }]);
          }
        }

        if (result.hasError) {
          Message.warning('AI 学习完成（部分文件处理失败）');
        } else {
          Message.success('AI 学习完成');
        }
        if (minimized) {
          Notification.success({ title: 'AI 学习完成', content: '所有文件学习已结束，知识页面已生成。' });
        }
        onComplete({ scope, paths: [...newCreatedPathsRef.current] });
        setPhase('done');
        setLlmStatus('connected');
        taskIdRef.current = null;
        setPendingTask(null);
      }
    } catch (err: any) {
      Message.error(err.message || 'AI 学习失败');
      setLogs(prev => [...prev, { type: 'error', message: err.message || '学习失败', time: now() }]);
      setPhase('done');
      setLlmStatus('error');
      setLlmError(err.message || '学习失败');
    } finally {
      if (tokenWatchRef.current) clearTimeout(tokenWatchRef.current);
    }
  };

  const handleStart = async () => {
    if (selected.size === 0) {
      Message.warning('请至少选择一个文件');
      return;
    }

    const ok = await checkLlmConnection();
    if (!ok) return;

    const relearningFiles = Array.from(selected).filter(f => learnedFiles.has(f));
    if (relearningFiles.length > 0) {
      Modal.confirm({
        title: '检测到已学习文件',
        content: `选中的 ${selected.size} 个文件中有 ${relearningFiles.length} 个已学习过。是否清除旧的知识页面？（新学习完成后才会删除旧页面，确保数据安全）`,
        okText: '清除旧资料并重新学习',
        cancelText: '保留旧资料直接学习',
        onOk: () => { doStartIngest(true); },
        onCancel: () => { doStartIngest(false); },
      });
    } else {
      doStartIngest(false);
    }
  };

  const handlePause = async () => {
    if (taskIdRef.current) {
      try { await pauseIngestTaskApi(taskIdRef.current); } catch { /* ignore */ }
    }
    abortRef.current?.abort();
    if (tokenWatchRef.current) { clearTimeout(tokenWatchRef.current); tokenWatchRef.current = null; }
    setPhase('paused');
    setStatusText('已暂停');
    setLlmStatus(prev => prev === 'timeout' ? 'idle' : prev);
  };

  const handleResume = async () => {
    const tid = taskIdRef.current || pendingTask?.id;
    if (!tid) {
      setPhase('done');
      return;
    }

    setPhase('running');
    setStatusText('继续学习...');
    startTimeRef.current = Date.now();

    const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

    try {
      const result = await runTaskStream(tid, progress.total || 0, filesProcessedRef.current);
      if (result && !(result as any).aborted) {
        if (result.hasError) {
          Message.warning('AI 学习完成（部分文件处理失败）');
        } else {
          Message.success('AI 学习完成');
        }
        if (minimized) {
          Notification.success({ title: 'AI 学习完成', content: '所有文件学习已结束，知识页面已生成。' });
        }
        onComplete({ scope, paths: [...newCreatedPathsRef.current] });
        setPhase('done');
        taskIdRef.current = null;
        setPendingTask(null);
      }
    } catch (err: any) {
      Message.error(err.message || 'AI 学习失败');
      setLogs(prev => [...prev, { type: 'error', message: err.message || '学习失败', time: now() }]);
      setPhase('done');
    }
  };

  const handleResumeTask = async (task: IngestTask) => {
    taskIdRef.current = task.id;
    const totalFiles = task.totalFiles;
    const processed = task.processedFiles;
    filesProcessedRef.current = processed;
    startTimeRef.current = Date.now();
    newCreatedPathsRef.current = new Set();

    setPhase('running');
    setLogs([{ type: 'info', message: `恢复之前的学习任务 (${processed}/${totalFiles} 已完成)`, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) }]);
    setProgress({ current: processed, total: totalFiles });
    setStatusText('恢复学习中...');
    setTotalTokens(task.totalTokens || 0);
    setOcrTokens(0);
    setEta('--');
    setLlmStatus('connected');
    setPendingTask(null);

    const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

    try {
      const result = await runTaskStream(task.id, totalFiles, processed);
      if (result && !(result as any).aborted) {
        if (result.hasError) {
          Message.warning('AI 学习完成（部分文件处理失败）');
        } else {
          Message.success('AI 学习完成');
        }
        if (minimized) {
          Notification.success({ title: 'AI 学习完成', content: '所有文件学习已结束，知识页面已生成。' });
        }
        onComplete({ scope, paths: [...newCreatedPathsRef.current] });
        setPhase('done');
        taskIdRef.current = null;
        setPendingTask(null);
      }
    } catch (err: any) {
      Message.error(err.message || 'AI 学习失败');
      setLogs(prev => [...prev, { type: 'error', message: err.message || '学习失败', time: now() }]);
      setPhase('done');
    }
  };

  const handleMinimize = () => setMinimized(true);
  const handleRestore = () => {
    onRestore?.();
    setMinimized(false);
  };

  const handleClose = () => {
    if (phase === 'running') {
      abortRef.current?.abort();
    }
    setPhase('select');
    setMinimized(false);
    onClose();
  };

  const rawPct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
  const pct = phase === 'running' && statusText.includes('AI 正在分析') ? Math.min(rawPct, 95) : rawPct;
  const isRunningOrPaused = phase === 'running' || phase === 'paused';
  const isActive = phase === 'running' || phase === 'paused' || phase === 'done';

  // Show floating indicator for all active phases (running, paused, done)
  if (minimized && isActive) {
    return (
      <div className="ingest-float-indicator" onClick={handleRestore}>
        <div className="ingest-float-inner">
          <span className="ingest-float-icon">
            {phase === 'done' ? '✅' : phase === 'paused' ? '⏸' : '🧠'}
          </span>
          <span className="ingest-float-text">
            {phase === 'done' ? 'AI 学习完成' : `AI 学习 ${pct}%`}
          </span>
          {phase !== 'done' && (
            <Progress percent={pct} size="mini" style={{ width: 80 }} animation={phase === 'running'} />
          )}
        </div>
      </div>
    );
  }

  return (
    <Modal
      title={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
          <span>AI 学习</span>
          {isActive && (
            <Button size="mini" type="text" onClick={handleMinimize} style={{ marginRight: 24 }}>
              <Minimize2 size={14} />
            </Button>
          )}
        </div>
      }
      visible={visible && !minimized}
      onCancel={isRunningOrPaused ? undefined : handleClose}
      footer={null}
      style={{ width: 640 }}
      maskClosable={!isRunningOrPaused}
      closable={!isRunningOrPaused}
    >
      {phase === 'select' ? (
        <>
          {pendingTask && (
            <div style={{ padding: '10px 14px', marginBottom: 12, background: '#e6f7ff', border: '1px solid #91d5ff', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 13 }}>
                <b>发现未完成的学习任务</b>
                <span style={{ color: '#86909c', marginLeft: 8 }}>
                  {pendingTask.processedFiles}/{pendingTask.totalFiles} 个文件已处理
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button size="small" type="primary" icon={<Play size={12} />} onClick={() => handleResumeTask(pendingTask)}>
                  继续学习
                </Button>
                <Button size="small" onClick={() => setPendingTask(null)}>忽略</Button>
              </div>
            </div>
          )}
          <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, color: '#86909c' }}>
              选择要学习的文件（已选 <b>{selected.size}</b> 个）
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="mini" onClick={selectAll}>全选</Button>
              <Button size="mini" onClick={() => {
                if (!tree) return;
                const allFiles = collectRawFiles(tree);
                const unlearned = allFiles.filter(f => !learnedFiles.has(f));
                setSelected(new Set(unlearned));
              }}>只选未学习</Button>
              <Button size="mini" onClick={selectNone}>清空</Button>
            </div>
          </div>

          <div className="ingest-tree-container">
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#86909c' }}>加载文件列表...</div>
            ) : tree ? (
              <FileTreeSelect node={tree} selected={selected} learnedFiles={learnedFiles} onToggleFile={toggleFile} onToggleDir={toggleDir} />
            ) : (
              <Empty description="暂无文件" />
            )}
          </div>

          {llmStatus === 'error' && (
            <div style={{ padding: '8px 12px', marginTop: 8, background: '#fff1f0', border: '1px solid #ffccc7', borderRadius: 4, fontSize: 13, color: '#cf1322' }}>
              ✗ {llmError || '模型连接失败，请先在 AI 配置中检查设置'}
            </div>
          )}
          {llmStatus === 'checking' && (
            <div style={{ padding: '8px 12px', marginTop: 8, background: '#e6f7ff', borderRadius: 4, fontSize: 13, color: '#1890ff' }}>
              🔄 正在检测大模型连接...
            </div>
          )}

          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={handleClose}>取消</Button>
            <Button type="primary" disabled={selected.size === 0 || llmStatus === 'checking'} onClick={handleStart}>
              开始学习 ({selected.size} 个文件)
            </Button>
          </div>
        </>
      ) : (
        <>
          <div style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>{statusText}</span>
              <span style={{ fontSize: 12, color: '#86909c' }}>{progress.current}/{progress.total}</span>
            </div>
            <Progress percent={pct} animation={phase === 'running'} />
          </div>

          <div className="ingest-stats-bar">
            <span title="Token 消耗">🔤 {formatTokens(totalTokens + ocrTokens)} tokens{ocrTokens > 0 && totalTokens === 0 ? ' (OCR)' : ''}</span>
            <span title="预计剩余时间">⏱ 剩余 {eta}</span>
            <span title="已用时间">⏳ {formatEta(Date.now() - (startTimeRef.current || Date.now()))}</span>
            <span title="模型状态" style={{ marginLeft: 'auto' }}>
              {llmStatus === 'checking' && <Tag color='blue' size='small'>🔄 检测中...</Tag>}
              {llmStatus === 'connected' && <Tag color='green' size='small'>✓ {llmModelName || '已连接'}</Tag>}
              {llmStatus === 'ocr' && <Tag color='arcoblue' size='small'>🔍 OCR扫描中 (视觉模型)</Tag>}
              {llmStatus === 'timeout' && <Tag color='orangered' size='small'>⚠ 模型响应超时</Tag>}
              {llmStatus === 'error' && <Tag color='red' size='small'>✗ {llmError || '连接失败'}</Tag>}
            </span>
          </div>
          {llmStatus === 'timeout' && (
            <div style={{ padding: '6px 12px', marginBottom: 8, background: '#fff7e6', borderRadius: 4, fontSize: 12, color: '#d46b08' }}>
              ⚠ Token 消耗持续为 0，大模型可能未响应。请检查 AI 配置中的模型连接是否正常，或尝试切换其他模型。
            </div>
          )}

          <div className="ingest-log-container" ref={logRef}>
            {logs.map((log, i) => (
              <div key={i} className={`ingest-log-item ingest-log--${log.type}`}>
                <span className="ingest-log-time">{log.time}</span>
                <span className="ingest-log-msg">{log.message}</span>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {phase === 'running' && (
              <>
                <Button onClick={handlePause} icon={<Pause size={14} />}>暂停</Button>
                <Button type="text" onClick={handleMinimize} icon={<Minimize2 size={14} />}>最小化</Button>
              </>
            )}
            {phase === 'paused' && (
              <>
                <Button type="primary" onClick={handleResume} icon={<Play size={14} />}>
                  继续学习 ({remainingFilesRef.current.length} 个文件)
                </Button>
                <Button onClick={handleClose}>结束</Button>
              </>
            )}
            {phase === 'done' && (
              <>
                <Tag color="green" size="large">✓ 学习完成 | {formatTokens(totalTokens + ocrTokens)} tokens</Tag>
                <Button type="primary" onClick={handleClose}>完成</Button>
              </>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

// ===================== File Tree Select =====================

function FileTreeSelect({
  node,
  selected,
  learnedFiles,
  onToggleFile,
  onToggleDir,
  depth = 0,
  inRaw = false,
}: {
  node: TreeNode;
  selected: Set<string>;
  learnedFiles: Set<string>;
  onToggleFile: (path: string) => void;
  onToggleDir: (node: TreeNode) => void;
  depth?: number;
  inRaw?: boolean;
}) {
  const isRawRoot = node.path === '__cosroot__';
  const isWikiRoot = node.path === '__wikiroot__';
  const isRaw = inRaw || isRawRoot;
  const [expanded, setExpanded] = useState(depth < 3);

  if (isWikiRoot) return null;

  if (node.kind === 'file') {
    if (!isIngestable(node.name)) return null;
    const checked = selected.has(node.path);
    const isLearned = learnedFiles.has(node.path);
    return (
      <div
        className={`ingest-tree-item ${checked ? 'ingest-tree-item--selected' : ''}`}
        style={{ paddingLeft: depth * 18 + 8 }}
        onClick={() => onToggleFile(node.path)}
      >
        {checked
          ? <CheckSquare size={14} style={{ color: '#165dff', flexShrink: 0 }} />
          : <Square size={14} style={{ color: '#c9cdd4', flexShrink: 0 }} />
        }
        <FileText size={14} style={{ flexShrink: 0 }} />
        <span className="ingest-tree-name">{node.name}</span>
        {isLearned && (
          <span style={{ fontSize: 10, color: '#00b42a', background: '#e8ffea', padding: '1px 6px', borderRadius: 4, marginLeft: 6, flexShrink: 0 }}>已学习</span>
        )}
      </div>
    );
  }

  const childFiles = collectFiles(node);
  if (childFiles.length === 0 && !isRawRoot) return null;

  const checkedCount = childFiles.filter(f => selected.has(f)).length;
  const allChecked = childFiles.length > 0 && checkedCount === childFiles.length;
  const someChecked = checkedCount > 0 && !allChecked;

  return (
    <div>
      <div
        className="ingest-tree-item ingest-tree-dir"
        style={{ paddingLeft: depth * 18 + 8 }}
      >
        <span onClick={() => setExpanded(!expanded)} style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
        <span onClick={() => onToggleDir(node)} style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', flex: 1 }}>
          {allChecked
            ? <CheckSquare size={14} style={{ color: '#165dff' }} />
            : someChecked
            ? <CheckSquare size={14} style={{ color: '#94bfff' }} />
            : <Square size={14} style={{ color: '#c9cdd4' }} />
          }
          <Folder size={14} style={{ color: isRaw ? '#f59e0b' : undefined }} />
          <span className="ingest-tree-name">{node.name}</span>
          {childFiles.length > 0 && (
            <span style={{ fontSize: 11, color: '#86909c', marginLeft: 4 }}>
              ({checkedCount}/{childFiles.length})
            </span>
          )}
        </span>
      </div>
      {expanded && node.children?.map(child => (
        <FileTreeSelect
          key={child.path}
          node={child}
          selected={selected}
          learnedFiles={learnedFiles}
          onToggleFile={onToggleFile}
          onToggleDir={onToggleDir}
          depth={depth + 1}
          inRaw={isRaw}
        />
      ))}
    </div>
  );
}
