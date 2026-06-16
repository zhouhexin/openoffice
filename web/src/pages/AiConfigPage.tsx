import React, { useState } from 'react';
import { Card, Tag } from '@arco-design/web-react';
import LlmConfigPanel from './wiki/LlmConfigPanel';
import AsrConfigPanel from './wiki/AsrConfigPanel';
import type { PresetRow } from './wiki/wikiApi';
import type { AsrConfig } from './wiki/AsrConfigPanel';

function providerLabel(p: string) {
  return p === 'dashscope' ? 'DashScope' : 'OpenAI 兼容';
}

export default function AiConfigPage() {
  const [activeAnalysis, setActiveAnalysis] = useState<PresetRow | null>(null);
  const [activeVision, setActiveVision] = useState<PresetRow | null>(null);
  const [asrConfig, setAsrConfig] = useState<AsrConfig | null>(null);

  return (
    <div className="ai-config-page" style={{ padding: 24, maxWidth: 1400, margin: '0 auto' }}>
      <div className="page-header" style={{ marginBottom: 20 }}>
        <h2 className="page-title">API 配置</h2>
        <p className="page-desc">
          管理知识库的 AI 模型配置。<strong>分析模型</strong>用于知识学习和问答，<strong>视觉模型</strong>用于扫描件 PDF 的 OCR 识别，<strong>语音识别</strong>用于对话框语音输入。
        </p>
      </div>

      {/* 3 summary cards in a row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
        <SummaryCard
          icon="🧠"
          label="分析模型（学习 & 问答）"
          name={activeAnalysis?.name}
          model={activeAnalysis?.model}
          provider={activeAnalysis ? providerLabel(activeAnalysis.provider) : undefined}
          tagColor="arcoblue"
        />
        <SummaryCard
          icon="👁️"
          label="视觉模型（扫描件 OCR）"
          name={activeVision?.name}
          model={activeVision?.model}
          provider={activeVision ? providerLabel(activeVision.provider) : undefined}
          tagColor="purple"
        />
        <SummaryCard
          icon="🎙️"
          label="语音识别 (ASR)"
          name={asrConfig?.enabled ? '已启用' : undefined}
          model={asrConfig?.enabled ? (ASR_MODEL_LABELS[asrConfig.model] || asrConfig.model) : undefined}
          provider={asrConfig?.enabled ? 'DashScope' : undefined}
          tagColor="green"
        />
      </div>

      {/* 3 detail config cards in a grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, alignItems: 'start' }}>
        <LlmConfigPanel
          scope="project"
          onActiveChange={(a, v) => { setActiveAnalysis(a); setActiveVision(v); }}
        />
        <AsrConfigPanel onConfigLoaded={setAsrConfig} />
      </div>
    </div>
  );
}

const ASR_MODEL_LABELS: Record<string, string> = {
  'fun-asr-realtime': 'Fun-ASR 稳定版',
  'fun-asr-realtime-2025-09-15': 'Fun-ASR 2025-09',
  'fun-asr-realtime-2025-11-07': 'Fun-ASR 2025-11',
  'fun-asr-realtime-2026-02-28': 'Fun-ASR 2026-02',
};

function SummaryCard({ icon, label, name, model, provider, tagColor }: {
  icon: string; label: string; name?: string; model?: string; provider?: string; tagColor: string;
}) {
  return (
    <Card bordered={false} className="active-config-card" bodyStyle={{ padding: '12px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 16 }}>{icon}</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#1d2129' }}>{label}</span>
        {name
          ? <Tag color="green" size="small">{name}</Tag>
          : <Tag color="gray" size="small">未配置</Tag>}
      </div>
      {name ? (
        <div style={{ display: 'flex', gap: 16, fontSize: 12, color: '#86909c' }}>
          {provider && <span>连接: <Tag color="blue" size="small" style={{ fontSize: 11 }}>{provider}</Tag></span>}
          {model && <span>模型: <Tag color={tagColor} size="small" style={{ fontSize: 11 }}>{model}</Tag></span>}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: '#c9cdd4' }}>暂无激活配置</div>
      )}
    </Card>
  );
}
