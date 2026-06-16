import React, { useState, useEffect, useCallback } from 'react';
import { Input, Button, Select, Message, Spin, Tag, Card, Switch, Alert } from '@arco-design/web-react';
import { BASE } from '../../lib/api';

export interface AsrConfig {
  enabled: boolean;
  provider: string;
  model: string;
  apiKeyMasked: string;
  vocabularyId: string;
}

const ASR_MODELS = [
  { value: 'fun-asr-realtime', label: 'Fun-ASR 实时语音识别（稳定版）' },
  { value: 'fun-asr-realtime-2025-09-15', label: 'Fun-ASR 实时语音识别 2025-09-15' },
  { value: 'fun-asr-realtime-2025-11-07', label: 'Fun-ASR 实时语音识别 2025-11-07' },
  { value: 'fun-asr-realtime-2026-02-28', label: 'Fun-ASR 实时语音识别 2026-02-28' },
];

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token') || '';
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function fetchAsrConfig(): Promise<AsrConfig> {
  const res = await fetch(`${BASE}/api/admin/asr-config`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch ASR config');
  return res.json();
}

async function saveAsrConfig(data: any): Promise<void> {
  const res = await fetch(`${BASE}/api/admin/asr-config`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to save ASR config');
}

interface AsrPanelProps {
  onConfigLoaded?: (config: AsrConfig) => void;
}

export default function AsrConfigPanel({ onConfigLoaded }: AsrPanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<AsrConfig>({
    enabled: false,
    provider: 'dashscope',
    model: 'fun-asr-realtime-2026-02-28',
    apiKeyMasked: '',
    vocabularyId: '',
  });
  const [apiKey, setApiKey] = useState('');

  const loadConfig = useCallback(async () => {
    try {
      const data = await fetchAsrConfig();
      setConfig(data);
      setApiKey('');
      onConfigLoaded?.(data);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    setLoading(true);
    loadConfig().finally(() => setLoading(false));
  }, [loadConfig]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: any = {
        enabled: config.enabled,
        provider: config.provider,
        model: config.model,
        vocabularyId: config.vocabularyId,
      };
      if (apiKey) payload.apiKey = apiKey;
      await saveAsrConfig(payload);
      Message.success('语音识别配置已保存');
      await loadConfig();
    } catch (e: any) {
      Message.error('保存失败: ' + (e.message || '未知错误'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center' }}><Spin size={24} /></div>;
  }

  return (
    <Card
      bordered={false}
      className="presets-card"
      style={{ marginBottom: 0 }}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 16 }}>🎙️</span>
          <span>语音识别 (ASR)</span>
          <Switch
            size="small"
            checked={config.enabled}
            onChange={(val) => setConfig((c) => ({ ...c, enabled: val }))}
          />
          <Tag color={config.enabled ? 'green' : 'gray'} size="small">
            {config.enabled ? '已启用' : '未启用'}
          </Tag>
        </div>
      }
    >
      <p style={{ fontSize: 13, color: '#86909c', marginBottom: 16 }}>
        启用后，知识库问答对话框将支持语音输入，自动将语音转换为文字发送。
      </p>

      <div className="config-form">
        <div className="config-form-item">
          <label className="config-form-label">服务提供商</label>
          <Select
            value={config.provider}
            onChange={(val) => setConfig((c) => ({ ...c, provider: val }))}
            disabled={!config.enabled}
            style={{ width: '100%' }}
          >
            <Select.Option value="dashscope">阿里云 DashScope（百炼）</Select.Option>
          </Select>
        </div>

        <div className="config-form-item">
          <label className="config-form-label">识别模型</label>
          <Select
            value={config.model}
            onChange={(val) => setConfig((c) => ({ ...c, model: val }))}
            disabled={!config.enabled}
            style={{ width: '100%' }}
          >
            {ASR_MODELS.map((m) => (
              <Select.Option key={m.value} value={m.value}>{m.label}</Select.Option>
            ))}
          </Select>
        </div>

        <div className="config-form-item">
          <label className="config-form-label">API Key</label>
          <Input.Password
            value={apiKey}
            onChange={setApiKey}
            disabled={!config.enabled}
            placeholder={config.apiKeyMasked ? `当前: ${config.apiKeyMasked}（输入新值覆盖）` : '输入 DashScope API Key（sk-xxx）'}
            allowClear
          />
          {config.apiKeyMasked && (
            <div style={{ marginTop: 4, fontSize: 12, color: '#86909c' }}>
              当前: <code style={{ background: '#f2f3f5', padding: '1px 4px', borderRadius: 3 }}>{config.apiKeyMasked}</code>
              {' · '}
              <a href="https://bailian.console.aliyun.com/" target="_blank" rel="noreferrer" style={{ color: '#6366f1' }}>
                前往阿里云百炼获取
              </a>
            </div>
          )}
        </div>

        <div className="config-form-item">
          <label className="config-form-label">热词表 ID（可选）</label>
          <Input
            value={config.vocabularyId}
            onChange={(val) => setConfig((c) => ({ ...c, vocabularyId: val }))}
            disabled={!config.enabled}
            placeholder="输入 DashScope 热词表 ID（vocab-xxx），留空则不启用"
            allowClear
          />
          <div style={{ marginTop: 4, fontSize: 12, color: '#86909c' }}>
            配置后可显著提升行业专有词汇（如线路名、景区名）的识别准确率。
          </div>
        </div>

        <Alert
          type="info"
          style={{ marginBottom: 16 }}
          title="使用说明"
          content={
            <ul style={{ margin: '4px 0 0 16px', padding: 0, fontSize: 13, lineHeight: 1.8 }}>
              <li>支持格式：PCM、WAV、MP3、OPUS、AAC、AMR</li>
              <li>采样率：16000 Hz（Fun-ASR 标准）</li>
              <li>支持语种：中文（普通话）、英文</li>
              <li>计费：0.00033 元/秒，新账号赠送 10 小时免费额度</li>
              <li>配置完成后，知识库问答将可使用语音输入</li>
            </ul>
          }
        />

        <Button type="primary" onClick={handleSave} loading={saving} style={{ marginTop: 4 }}>
          保存配置
        </Button>
      </div>
    </Card>
  );
}
