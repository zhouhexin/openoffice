import React, { useState } from 'react';
import { Table, Tag, Button, Modal, Input, Empty, Message, Select } from '@arco-design/web-react';
import { CheckCircle, Eye, RefreshCw, Wand2 } from 'lucide-react';
import { resolveAudit, generateAuditFix, applyAuditFix, processAuditFeedback } from './wikiApi';
import type { AuditEntry, AuditProcessResult } from './wikiApi';

const { TextArea } = Input;

interface Props {
  audits: AuditEntry[];
  onRefresh: () => void;
}

const SEVERITY_COLORS: Record<string, string> = {
  error: 'red',
  warn: 'orangered',
  suggest: 'arcoblue',
  info: 'gray',
};

const SEVERITY_LABELS: Record<string, string> = {
  error: '错误',
  warn: '警告',
  suggest: '建议',
  info: '信息',
};

const CATEGORY_LABELS: Record<string, string> = {
  knowledge_data: '知识数据',
  knowledge_relation: '知识关联',
  answer_logic: '回答逻辑',
  agent_skill: '智能体 Skill',
  other: '其他',
};

const TYPE_LABELS: Record<string, string> = {
  wiki_page: '知识页',
  qa_answer: '问答回复',
  agent_skill: '智能体 Skill',
  other: '其他',
};

export default function AuditPanel({ audits, onRefresh }: Props) {
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('open');
  const [typeFilter, setTypeFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [resolveId, setResolveId] = useState<string | null>(null);
  const [resolution, setResolution] = useState('');
  const [resolving, setResolving] = useState(false);
  const [fixId, setFixId] = useState<string | null>(null);
  const [fixLoading, setFixLoading] = useState(false);
  const [fixResult, setFixResult] = useState<{ original: string; fixed: string; explanation: string } | null>(null);
  const [applyingFix, setApplyingFix] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [processResult, setProcessResult] = useState<AuditProcessResult | null>(null);
  const [resultRecord, setResultRecord] = useState<AuditEntry | null>(null);

  const filtered = audits.filter((a) => {
    if (filter !== 'all' && a.status !== filter) return false;
    if (typeFilter !== 'all' && (a.feedbackType || 'wiki_page') !== typeFilter) return false;
    if (categoryFilter !== 'all' && (a.category || 'knowledge_data') !== categoryFilter) return false;
    return true;
  });

  const handleResolve = async () => {
    if (!resolveId) return;
    setResolving(true);
    try {
      await resolveAudit(resolveId, resolution);
      Message.success('已标记为已解决');
      setResolveId(null);
      setResolution('');
      onRefresh();
    } catch {
      Message.error('操作失败');
    } finally {
      setResolving(false);
    }
  };

  const handleAiFix = async (id: string) => {
    setFixId(id);
    setFixLoading(true);
    setFixResult(null);
    try {
      const result = await generateAuditFix(id);
      setFixResult({ original: result.original, fixed: result.fixed, explanation: result.explanation });
    } catch {
      Message.error('AI 修正生成失败');
      setFixId(null);
    } finally {
      setFixLoading(false);
    }
  };

  const parseResolution = (resolutionValue?: string | null): AuditProcessResult | null => {
    if (!resolutionValue) return null;
    try {
      const parsed = JSON.parse(resolutionValue);
      if (parsed?.mode === 'ai_feedback_process') return parsed;
    } catch { /* empty */ }
    return null;
  };

  const handleProcessFeedback = async (id: string) => {
    setProcessingId(id);
    setProcessResult(null);
    try {
      const result = await processAuditFeedback(id);
      setProcessResult(result);
      Message.success(result.status === 'needs_manual' ? 'AI已给出人工处理建议' : 'AI已处理反馈');
      onRefresh();
    } catch (err: any) {
      Message.error(err.message || 'AI处理失败');
    } finally {
      setProcessingId(null);
    }
  };

  const handleApplyFix = async () => {
    if (!fixId || !fixResult) return;
    setApplyingFix(true);
    try {
      await applyAuditFix(fixId, fixResult.fixed);
      Message.success('AI 修正已应用');
      setFixId(null);
      setFixResult(null);
      onRefresh();
    } catch {
      Message.error('应用修正失败');
    } finally {
      setApplyingFix(false);
    }
  };

  const columns = [
    {
      title: '严重度',
      dataIndex: 'severity',
      width: 90,
      render: (val: string) => (
        <Tag color={SEVERITY_COLORS[val] || 'gray'} size="small">
          {SEVERITY_LABELS[val] || val}
        </Tag>
      ),
    },
    {
      title: '对象',
      dataIndex: 'feedbackType',
      width: 110,
      render: (_: string, record: AuditEntry) => (
        <Tag color={record.feedbackType === 'qa_answer' ? 'purple' : record.feedbackType === 'agent_skill' ? 'cyan' : 'arcoblue'} size="small">
          {TYPE_LABELS[record.feedbackType || 'wiki_page'] || record.feedbackType}
        </Tag>
      ),
    },
    {
      title: '分类',
      dataIndex: 'category',
      width: 120,
      render: (val: string) => (
        <Tag color="arcoblue" size="small">
          {CATEGORY_LABELS[val || 'knowledge_data'] || val}
        </Tag>
      ),
    },
    {
      title: '评论',
      dataIndex: 'comment',
      ellipsis: true,
      render: (val: string, record: AuditEntry) => (
        <div className="audit-feedback-cell">
          <div>{val}</div>
          {record.question && <div className="audit-feedback-sub">问：{record.question}</div>}
          {record.anchorText && <div className="audit-feedback-sub">定位：{record.anchorText}</div>}
        </div>
      ),
    },
    {
      title: '目标',
      dataIndex: 'target',
      width: 180,
      ellipsis: true,
      render: (val: string, record: AuditEntry) => {
        if (record.targetTitle) return record.targetTitle;
        return val ? val.replace(/^wiki\//, '').replace(/\.md$/, '') : '知识库问答';
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (val: string) => (
        <Tag color={val === 'open' ? 'orange' : 'green'} size="small">
          {val === 'open' ? '待处理' : '已解决'}
        </Tag>
      ),
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 160,
      render: (val: string) => new Date(val).toLocaleString('zh-CN'),
    },
    {
      title: '操作',
      width: 220,
      fixed: 'right' as const,
      render: (_: unknown, record: AuditEntry) =>
        record.status === 'open' ? (
          <div className="audit-action-cell">
            {(record.feedbackType || 'wiki_page') === 'wiki_page' && (
              <Button
                type="outline"
                size="small"
                icon={<Wand2 size={14} />}
                className="audit-action-button"
                onClick={() => handleAiFix(record.id)}
              >
                AI修正
              </Button>
            )}
            <Button
              type="primary"
              size="small"
              icon={<CheckCircle size={14} />}
              className="audit-action-button"
              loading={processingId === record.id}
              onClick={() => handleProcessFeedback(record.id)}
            >
              AI处理
            </Button>
          </div>
        ) : (
          <Button
            type="outline"
            size="small"
            icon={<Eye size={14} />}
            className="audit-action-button"
            onClick={() => setResultRecord(record)}
          >
            查看结果
          </Button>
        ),
    },
  ];

  return (
    <div className="audit-panel">
      <div className="audit-panel-toolbar">
        <div className="audit-panel-filters">
          <Select
            value={filter}
            onChange={(val) => setFilter(val as 'all' | 'open' | 'resolved')}
            style={{ width: 120 }}
            size="small"
          >
            <Select.Option value="open">待处理</Select.Option>
            <Select.Option value="resolved">已解决</Select.Option>
            <Select.Option value="all">全部</Select.Option>
          </Select>
          <Select
            value={typeFilter}
            onChange={(val) => setTypeFilter(val as string)}
            style={{ width: 140 }}
            size="small"
          >
            <Select.Option value="all">全部对象</Select.Option>
            <Select.Option value="wiki_page">知识页</Select.Option>
            <Select.Option value="qa_answer">问答回复</Select.Option>
            <Select.Option value="agent_skill">智能体 Skill</Select.Option>
            <Select.Option value="other">其他</Select.Option>
          </Select>
          <Select
            value={categoryFilter}
            onChange={(val) => setCategoryFilter(val as string)}
            style={{ width: 150 }}
            size="small"
          >
            <Select.Option value="all">全部分类</Select.Option>
            <Select.Option value="knowledge_data">知识数据</Select.Option>
            <Select.Option value="knowledge_relation">知识关联</Select.Option>
            <Select.Option value="answer_logic">回答逻辑</Select.Option>
            <Select.Option value="agent_skill">智能体 Skill</Select.Option>
            <Select.Option value="other">其他</Select.Option>
          </Select>
        </div>
        <div className="audit-panel-actions">
          <Button
            type="outline"
            size="small"
            icon={<RefreshCw size={14} />}
            className="audit-refresh-button"
            onClick={onRefresh}
          >
            刷新列表
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <Empty description="暂无反馈记录" />
      ) : (
        <Table
          columns={columns}
          data={filtered}
          rowKey="id"
          pagination={{ pageSize: 20, simple: true }}
          size="small"
          border={false}
        />
      )}

      <Modal
        title="处理反馈"
        visible={!!resolveId}
        onCancel={() => setResolveId(null)}
        onOk={handleResolve}
        confirmLoading={resolving}
        okText="确认处理"
        cancelText="取消"
      >
        <div className="feedback-field">
          <label>处理说明（可选）</label>
          <TextArea
            value={resolution}
            onChange={setResolution}
            placeholder="描述已修改的数据、关联关系、回答逻辑或智能体 Skill..."
            autoSize={{ minRows: 2, maxRows: 6 }}
          />
        </div>
      </Modal>

      <Modal
        title="AI 修正建议"
        visible={!!fixId}
        onCancel={() => { setFixId(null); setFixResult(null); }}
        onOk={handleApplyFix}
        confirmLoading={applyingFix}
        okText="应用修正"
        cancelText="取消"
        okButtonProps={{ disabled: fixLoading || !fixResult }}
        style={{ width: 680 }}
      >
        {fixLoading ? (
          <div style={{ textAlign: 'center', padding: 24 }}>AI 正在分析并生成修正建议...</div>
        ) : fixResult ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>原始内容</label>
              <pre style={{ background: '#fff1f0', padding: 8, borderRadius: 6, fontSize: 13, whiteSpace: 'pre-wrap', border: '1px solid #ffccc7' }}>
                {fixResult.original}
              </pre>
            </div>
            <div>
              <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>修正后</label>
              <pre style={{ background: '#f6ffed', padding: 8, borderRadius: 6, fontSize: 13, whiteSpace: 'pre-wrap', border: '1px solid #b7eb8f' }}>
                {fixResult.fixed}
              </pre>
            </div>
            <div>
              <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>修正说明</label>
              <p style={{ color: '#666', margin: 0 }}>{fixResult.explanation}</p>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        title="反馈处理结果"
        visible={!!processResult || !!resultRecord}
        onCancel={() => { setProcessResult(null); setResultRecord(null); }}
        footer={null}
        style={{ width: 720 }}
      >
        {(() => {
          const result = processResult || parseResolution(resultRecord?.resolution);
          if (!result) return <Empty description="暂无结构化处理结果" />;
          return (
            <div className="feedback-process-result">
              <div className="feedback-process-summary">
                <Tag color={result.status === 'needs_manual' ? 'orange' : 'green'}>
                  {result.status === 'needs_manual' ? '需人工处理' : '已处理'}
                </Tag>
                {result.model && <Tag color="arcoblue">模型：{result.model}</Tag>}
                {result.actualCategory && <Tag color="purple">AI判断：{CATEGORY_LABELS[result.actualCategory] || result.actualCategory}</Tag>}
                {result.solutionType && <Tag>{result.solutionType}</Tag>}
              </div>
              <div className="feedback-process-section">
                <strong>处理过程</strong>
                {result.process?.length ? (
                  <ol>
                    {result.process.map((step, index) => <li key={`${step}-${index}`}>{step}</li>)}
                  </ol>
                ) : <p>未返回处理步骤</p>}
              </div>
              {result.appliedPages?.length ? (
                <div className="feedback-process-section">
                  <strong>已修改知识页</strong>
                  <ul>
                    {result.appliedPages.map((page) => <li key={page.path}>{page.path}：{page.reason || '已更新'}</li>)}
                  </ul>
                </div>
              ) : null}
              {result.appliedSkills?.length ? (
                <div className="feedback-process-section">
                  <strong>已修改知识库 Skill</strong>
                  <ul>
                    {result.appliedSkills.map((skill) => <li key={skill.id}>{skill.name || skill.id}：{skill.reason || '已更新'}</li>)}
                  </ul>
                </div>
              ) : null}
              <div className="feedback-process-section">
                <strong>处理结果</strong>
                <p>{result.result || 'AI未返回处理结果说明'}</p>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
