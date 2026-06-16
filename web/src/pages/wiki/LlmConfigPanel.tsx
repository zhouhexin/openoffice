import React, { useState, useEffect, useCallback } from 'react';
import { Input, Button, Select, Message, Spin, Tag, Card, Modal, Radio, Switch, Popconfirm, Empty } from '@arco-design/web-react';
import {
  fetchPresets, createPreset, updatePreset as apiUpdatePreset,
  deletePreset as apiDeletePreset, activatePreset as apiActivatePreset,
  testPresetConnection, fetchRawPreset,
} from './wikiApi';
import type { PresetRow, PresetDto } from './wikiApi';

interface Props {
  scope: string;
  onActiveChange?: (analysis: PresetRow | null, vision: PresetRow | null) => void;
}

const MODEL_OPTIONS = [
  'qwen-max', 'qwen-plus', 'qwen-turbo', 'glm-5.1',
  'claude-opus-4-6', 'claude-sonnet-4-20250514',
  'gpt-4o', 'gpt-4o-mini', 'deepseek-chat', 'deepseek-reasoner',
];

function providerLabel(p: string) {
  return p === 'dashscope' ? 'DashScope' : 'OpenAI 兼容';
}
function providerColor(p: string) {
  return p === 'dashscope' ? 'purple' : 'blue';
}
function providerHint(p: string) {
  return p === 'dashscope'
    ? '适用于阿里云 DashScope 平台'
    : '适用于所有 OpenAI 兼容接口（VectorEngine、DeepSeek、Ollama 等）';
}
function supportsThink(p: PresetRow) {
  return p.model?.includes('qwen') || p.model?.includes('ollama');
}
function getThinkStatus(p: PresetRow) {
  return p.options?.think === true;
}

const EMPTY_FORM = {
  name: '', provider: 'openai_compatible', apiUrl: '', apiKey: '', model: '', think: false, isActive: false, role: 'analysis' as 'analysis' | 'vision',
};

const VISION_MODEL_OPTIONS = [
  'qwen-vl-max', 'qwen-vl-plus', 'qwen-vl-max-latest',
  'gpt-4o', 'gpt-4o-mini', 'claude-sonnet-4-20250514',
];

function roleLabel(r: string) {
  return r === 'vision' ? '视觉模型' : '分析模型';
}
function roleColor(r: string) {
  return r === 'vision' ? 'purple' : 'arcoblue';
}

export default function LlmConfigPanel({ scope, onActiveChange }: Props) {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const isAdmin = user.role === 'admin' || user.role === 'project_admin';

  const [presets, setPresets] = useState<PresetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);

  const activeAnalysis = presets.find((p) => p.is_active && (p.role || 'analysis') === 'analysis') || null;
  const activeVision = presets.find((p) => p.is_active && p.role === 'vision') || null;
  const analysisPresets = presets.filter((p) => (p.role || 'analysis') === 'analysis');
  const visionPresets = presets.filter((p) => p.role === 'vision');

  useEffect(() => {
    onActiveChange?.(activeAnalysis, activeVision);
  }, [presets]);

  const loadPresets = useCallback(async () => {
    try {
      const data = await fetchPresets(scope);
      setPresets(data);
    } catch { /* empty */ }
  }, [scope]);

  useEffect(() => {
    setLoading(true);
    loadPresets().finally(() => setLoading(false));
  }, [loadPresets]);

  // ---- Modal handlers ----

  const handleAdd = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    setFetchedModels([]);
    setModalVisible(true);
  };

  const handleEdit = async (p: PresetRow) => {
    setEditingId(p.id);
    setForm({
      name: p.name,
      provider: p.provider,
      apiUrl: p.api_url,
      apiKey: '',
      model: p.model,
      think: p.options?.think === true,
      isActive: p.is_active,
      role: (p.role as 'analysis' | 'vision') || 'analysis',
    });
    setFetchedModels([]);
    setModalVisible(true);
    try {
      const raw = await fetchRawPreset(p.id);
      setForm((f) => ({ ...f, apiKey: raw.apiKey }));
    } catch { /* ignore */ }
  };

  const handleSave = async () => {
    if (!form.model.trim()) { Message.error('请输入模型名称'); return; }
    if (isAdmin) {
      if (!form.name.trim()) { Message.error('请输入配置名称'); return; }
      if (!form.apiUrl.trim()) { Message.error('请输入 API 地址'); return; }
      if (!editingId && !form.apiKey.trim()) { Message.error('请输入 API Key'); return; }
    }

    setSaving(true);
    try {
      if (editingId && !isAdmin) {
        const update: Partial<PresetDto> = {
          model: form.model,
          options: { think: form.think },
        };
        await apiUpdatePreset(editingId, update);
        Message.success('模型已切换');
      } else if (editingId) {
        const update: Partial<PresetDto> = {
          name: form.name, provider: form.provider, apiUrl: form.apiUrl,
          model: form.model, options: { think: form.think },
        };
        if (form.apiKey) update.apiKey = form.apiKey;
        await apiUpdatePreset(editingId, update);
        Message.success('配置已更新');
      } else {
        const dto: PresetDto = {
          name: form.name, provider: form.provider, apiUrl: form.apiUrl,
          apiKey: form.apiKey, model: form.model,
          options: { think: form.think }, isActive: form.isActive, role: form.role,
        };
        await createPreset(dto, scope);
        Message.success('配置已创建');
      }
      setModalVisible(false);
      await loadPresets();
    } catch {
      Message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: PresetRow) => {
    try {
      await apiDeletePreset(p.id);
      Message.success('已删除');
      await loadPresets();
    } catch {
      Message.error('删除失败');
    }
  };

  const handleActivate = async (p: PresetRow) => {
    try {
      await apiActivatePreset(p.id, scope);
      Message.success(`已激活: ${p.name}`);
      await loadPresets();
    } catch {
      Message.error('激活失败');
    }
  };

  const handleTestPreset = async (p: PresetRow) => {
    setTestingId(p.id);
    try {
      const result = await testPresetConnection({ apiUrl: p.api_url, apiKey: '', presetId: p.id });
      if (result.code === 200) {
        const count = result.data?.models?.length || 0;
        Message.success(`连接成功！获取到 ${count} 个模型`);
      } else {
        Message.error(`连接失败: ${result.message || '未知错误'}`);
      }
    } catch (err: any) {
      Message.error(`测试失败: ${err.message}`);
    } finally {
      setTestingId(null);
    }
  };

  const handleFetchModels = async () => {
    if (!form.apiUrl || !form.apiKey) {
      Message.warning('请先填写 API 地址和 API Key');
      return;
    }
    setFetchingModels(true);
    try {
      const result = await testPresetConnection({ apiUrl: form.apiUrl, apiKey: form.apiKey });
      if (result.code === 200 && result.data?.models) {
        const ids = result.data.models.map((m: any) => m.id || m).filter(Boolean);
        setFetchedModels(ids);
        if (ids.length > 0) {
          Message.success(`获取到 ${ids.length} 个模型`);
          if (!form.model) setForm((f) => ({ ...f, model: ids[0] }));
        } else {
          Message.warning('未获取到模型列表');
        }
      } else {
        Message.error(result.message || '获取模型列表失败');
      }
    } catch (err: any) {
      Message.error(err.message);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleProviderChange = (val: string) => {
    const newForm = { ...form, provider: val };
    if (val === 'dashscope' && !form.apiUrl) {
      newForm.apiUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
    }
    setForm(newForm);
  };

  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center' }}><Spin size={24} /></div>;
  }

  const renderPresetCard = (p: PresetRow) => (
    <div key={p.id} className={`preset-item ${p.is_active ? 'preset-item--active' : ''}`}>
      <div className="preset-item__header">
        <div className="preset-item__name">
          <span className="preset-name-text">{p.name}</span>
          <Tag color={roleColor(p.role)} size="small">{roleLabel(p.role)}</Tag>
          {p.is_active && <Tag color="green" size="small">激活中</Tag>}
        </div>
        <div className="preset-item__actions">
          {!p.is_active && (
            <Button type="text" size="mini" status="success" onClick={() => handleActivate(p)}>激活</Button>
          )}
          <Button type="text" size="mini" loading={testingId === p.id} onClick={() => handleTestPreset(p)}>测试</Button>
          <Button type="text" size="mini" onClick={() => handleEdit(p)}>{isAdmin ? '编辑' : '切换模型'}</Button>
          {isAdmin && !p.is_active && (
            <Popconfirm title="确定要删除该配置吗？" onOk={() => handleDelete(p)}>
              <Button type="text" size="mini" status="danger">删除</Button>
            </Popconfirm>
          )}
        </div>
      </div>
      <div className="preset-item__info">
        <div className="info-row">
          <span className="info-label">连接模式</span>
          <Tag size="small" color={providerColor(p.provider)}>{providerLabel(p.provider)}</Tag>
        </div>
        <div className="info-row">
          <span className="info-label">API 地址</span>
          <span className="info-value">{p.api_url}</span>
        </div>
        <div className="info-row">
          <span className="info-label">模型</span>
          <Tag size="small" color={roleColor(p.role)}>{p.model}</Tag>
        </div>
        <div className="info-row">
          <span className="info-label">API Key</span>
          <span className="info-value info-value--mono">{p.api_key_masked}</span>
        </div>
        {supportsThink(p) && (
          <div className="info-row">
            <span className="info-label">思维链</span>
            <Tag color={getThinkStatus(p) ? 'orange' : 'gray'} size="small">{getThinkStatus(p) ? '开启' : '关闭'}</Tag>
          </div>
        )}
      </div>
    </div>
  );

  const defaultModelOptions = form.role === 'vision' ? VISION_MODEL_OPTIONS : MODEL_OPTIONS;

  return (
    <>
      {/* 分析模型列表 */}
      <Card bordered={false} className="presets-card" style={{ marginBottom: 0 }} title="分析模型配置"
        extra={isAdmin ? <Button type="primary" size="small" onClick={() => { handleAdd(); setForm((f) => ({ ...f, role: 'analysis' })); }}>+ 新增分析模型</Button> : undefined}
      >
        {analysisPresets.length === 0
          ? <div style={{ padding: '20px 0' }}><Empty description="暂无分析模型配置" /></div>
          : <div className="preset-list">{analysisPresets.map(renderPresetCard)}</div>
        }
      </Card>

      {/* 视觉模型列表 */}
      <Card bordered={false} className="presets-card" style={{ marginBottom: 0 }} title="视觉模型配置"
        extra={isAdmin ? <Button type="primary" size="small" onClick={() => { handleAdd(); setForm((f) => ({ ...f, role: 'vision' })); }}>+ 新增视觉模型</Button> : undefined}
      >
        {visionPresets.length === 0
          ? <div style={{ padding: '20px 0' }}><Empty description="暂无视觉模型配置，添加后可用于扫描件 PDF OCR" /></div>
          : <div className="preset-list">{visionPresets.map(renderPresetCard)}</div>
        }
      </Card>

      {/* 新增/编辑弹窗 */}
      <Modal
        title={editingId ? (isAdmin ? '编辑配置' : '切换模型') : '新增 API 配置'}
        visible={modalVisible}
        confirmLoading={saving}
        onOk={handleSave}
        onCancel={() => setModalVisible(false)}
        unmountOnExit
        style={{ maxWidth: 520 }}
      >
        <div className="config-form">
          {isAdmin && !editingId && (
            <div className="config-form-item">
              <label className="config-form-label">模型类型 <span className="required">*</span></label>
              <Radio.Group
                value={form.role}
                type="button"
                onChange={(val: string) => setForm((f) => ({ ...f, role: val as 'analysis' | 'vision', model: '' }))}
              >
                <Radio value="analysis">分析模型</Radio>
                <Radio value="vision">视觉模型</Radio>
              </Radio.Group>
              <div style={{ marginTop: 4, fontSize: 12, color: '#86909c' }}>
                {form.role === 'vision' ? '用于扫描件 PDF 的 OCR 识别（如 qwen-vl-max）' : '用于知识学习和问答分析'}
              </div>
            </div>
          )}
          {editingId && (
            <div className="config-form-item">
              <label className="config-form-label">模型类型</label>
              <Tag color={roleColor(form.role)} size="small">{roleLabel(form.role)}</Tag>
            </div>
          )}
          {isAdmin && (
            <div className="config-form-item">
              <label className="config-form-label">配置名称 <span className="required">*</span></label>
              <Input
                value={form.name}
                onChange={(val) => setForm((f) => ({ ...f, name: val }))}
                placeholder={form.role === 'vision' ? '如：阿里云 VL 视觉模型' : '如：VectorEngine GPT-4o、千问3.5'}
                allowClear
              />
            </div>
          )}
          {isAdmin && (
            <div className="config-form-item">
              <label className="config-form-label">连接模式 <span className="required">*</span></label>
              <Radio.Group
                value={form.provider}
                type="button"
                onChange={(val) => handleProviderChange(val)}
              >
                <Radio value="openai_compatible">OpenAI 兼容</Radio>
                <Radio value="dashscope">DashScope</Radio>
              </Radio.Group>
              <div style={{ marginTop: 4, fontSize: 12, color: '#86909c' }}>
                {providerHint(form.provider)}
              </div>
            </div>
          )}
          {isAdmin && (
            <div className="config-form-item">
              <label className="config-form-label">API 地址 <span className="required">*</span></label>
              <Input
                value={form.apiUrl}
                onChange={(val) => setForm((f) => ({ ...f, apiUrl: val }))}
                placeholder="https://api.openai.com/v1"
                allowClear
              />
            </div>
          )}
          <div className="config-form-item">
            <label className="config-form-label">大模型名称 <span className="required">*</span></label>
            <div style={{ display: 'flex', gap: 8 }}>
              {fetchedModels.length > 0 ? (
                <Select
                  value={form.model}
                  onChange={(val) => setForm((f) => ({ ...f, model: val }))}
                  showSearch
                  allowCreate
                  style={{ flex: 1 }}
                >
                  {fetchedModels.map((m) => (
                    <Select.Option key={m} value={m}>{m}</Select.Option>
                  ))}
                </Select>
              ) : (
                <Select
                  value={form.model}
                  onChange={(val) => setForm((f) => ({ ...f, model: val }))}
                  allowCreate
                  showSearch
                  placeholder={isAdmin ? '填写 API 地址和 Key 后点右侧按钮获取' : '选择或输入模型名称'}
                  style={{ flex: 1 }}
                >
                  {defaultModelOptions.map((m) => (
                    <Select.Option key={m} value={m}>{m}</Select.Option>
                  ))}
                </Select>
              )}
              <Button loading={fetchingModels} onClick={handleFetchModels} title="从 API 获取可用模型列表">
                获取模型
              </Button>
            </div>
          </div>
          {isAdmin && (
            <div className="config-form-item">
              <label className="config-form-label">API Key {!editingId && <span className="required">*</span>}</label>
              <Input.Password
                value={form.apiKey}
                onChange={(val) => setForm((f) => ({ ...f, apiKey: val }))}
                placeholder={editingId ? '留空则不修改' : 'sk-...'}
                allowClear
              />
            </div>
          )}
          <div className="config-form-item">
            <label className="config-form-label">思维链模式</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Switch
                checked={form.think}
                onChange={(val) => setForm((f) => ({ ...f, think: val }))}
                checkedText="开启"
                uncheckedText="关闭"
              />
              <span style={{ fontSize: 12, color: '#86909c' }}>开启后模型会先进行推理思考再输出回答</span>
            </div>
          </div>
          {isAdmin && !editingId && (
            <div className="config-form-item">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                />
                创建后立即激活
              </label>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
