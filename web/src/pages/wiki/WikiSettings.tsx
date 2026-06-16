import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Input, Message, Modal, Select, Space, Spin, Tag, Typography } from '@arco-design/web-react';
import { Bot, FileText, Palette, Pencil, Plus, RefreshCw, Save, Settings, Trash2, X } from 'lucide-react';
import { fetchAgents, fetchAgentSkills, type AgentInfo, type AgentExternalSkill } from '../../lib/agentApi';
import { createWikiExportSkill, deleteWikiExportSkill, fetchWikiExportSkills, updateWikiExportSkill, type WikiExportSkill } from './wikiApi';

const { TextArea } = Input;
const { Title, Text } = Typography;

const exportSkillTemplate = `适用场景：用于知识库问答回答生成资料文件。

输出规则：
- 第一行必须输出 [FILE_GENERATING:html]。
- 使用 <!-- FILE_CONTENT_START --> 与 <!-- FILE_CONTENT_END --> 包裹完整 HTML。
- HTML 必须包含 <!DOCTYPE html>、html、head、body。
- 样式必须写在 <style> 中，不依赖外部 CSS、JS、图片或 CDN。
- 内容必须来自知识库回答和引用来源，不得编造数据。

版式要求：
- 页面应包含标题、统计周期、数据来源、生成日期。
- 重要指标使用卡片展示，详细数据使用表格展示。
- 结论必须尽量绑定具体数字或引用来源。
- 适合后续转换为 PDF 或 Word。`;

const styleGuides = [
  {
    title: '报告结构',
    items: ['标题与统计范围清晰', '先结论后数据', '章节按核心结论、指标总览、趋势分析、建议组织'],
  },
  {
    title: '数据表格',
    items: ['保留表头、单位和合计行', '数字右对齐，文本左对齐', '金额使用千分位，百分比保留 1-2 位'],
  },
  {
    title: '可视化图表',
    items: ['趋势/对比/占比必须生成真实图形', '优先使用内联 SVG 或 CSS 图形', '禁止图表占位文字'],
  },
  {
    title: '导出兼容',
    items: ['固定纸张容器，不依赖外链', '避免复杂交互和固定定位', 'PDF/Word 也先输出 HTML'],
  },
];

const exportRelatedKeywords = ['导出', '输出', '生成', '报告', '报表', '资料', '文档', '汇报', '总结', '分析', '可视化', '图表', '表格', '排版', '版式', 'html', 'pdf', 'word', 'docx', 'office'];

function isExportRelatedSkill(skill: AgentExternalSkill): boolean {
  const text = [skill.name, skill.description, skill.whenToUse, skill.content.slice(0, 1000)].filter(Boolean).join(' ').toLowerCase();
  return exportRelatedKeywords.some((keyword) => text.includes(keyword.toLowerCase()));
}

interface Props {
  scope: 'user' | 'project';
}

export default function WikiSettings({ scope }: Props) {
  const [skills, setSkills] = useState<WikiExportSkill[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<number | undefined>();
  const [editingSkill, setEditingSkill] = useState<WikiExportSkill | null>(null);
  const [creating, setCreating] = useState(false);
  const [editName, setEditName] = useState('');
  const [editContent, setEditContent] = useState('');
  const user = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); }
    catch { return {}; }
  }, []);
  const isProjectScope = scope === 'project';
  const isProjectAdmin = user.role === 'admin' || user.role === 'project_admin';
  const canEdit = !isProjectScope || isProjectAdmin;

  const exportSkills = useMemo(
    () => skills.filter((skill) => skill.skillType === 'export').sort((a, b) => a.sortOrder - b.sortOrder),
    [skills],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [skillRows, agentRows] = await Promise.all([fetchWikiExportSkills(scope), fetchAgents().catch(() => [])]);
      setSkills(skillRows);
      setAgents(agentRows);
      setSelectedAgentId((current) => current || agentRows[0]?.id);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreate = () => {
    if (!canEdit) {
      Message.warning('只有项目管理员可以修改项目知识库导出 Skill');
      return;
    }
    setCreating(true);
    setEditingSkill(null);
    setEditName('自定义报表导出规范');
    setEditContent(exportSkillTemplate);
  };

  const openEdit = (skill: WikiExportSkill) => {
    if (!canEdit) {
      Message.warning('只有项目管理员可以修改项目知识库导出 Skill');
      return;
    }
    setEditingSkill(skill);
    setCreating(false);
    setEditName(skill.name);
    setEditContent(skill.content);
  };

  const closeEditor = () => {
    setCreating(false);
    setEditingSkill(null);
    setEditName('');
    setEditContent('');
  };

  const handleSaveSkill = async () => {
    if (!editName.trim() || !editContent.trim()) {
      Message.warning('请填写 Skill 名称和内容');
      return;
    }
    try {
      if (creating) {
        const created = await createWikiExportSkill({
          name: editName.trim(),
          content: editContent.trim(),
          sortOrder: 200 + exportSkills.length,
        }, scope);
        setSkills((prev) => [...prev, created]);
        Message.success('默认导出 Skill 已创建');
      } else if (editingSkill) {
        const updated = await updateWikiExportSkill(editingSkill.id, {
          name: editName.trim(),
          content: editContent.trim(),
        }, scope);
        setSkills((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        Message.success('默认导出 Skill 已更新');
      }
      closeEditor();
    } catch {
      Message.error('保存失败');
    }
  };

  const handleDeleteSkill = (skill: WikiExportSkill) => {
    if (!canEdit) {
      Message.warning('只有项目管理员可以修改项目知识库导出 Skill');
      return;
    }
    Modal.confirm({
      title: '删除导出 Skill',
      content: `确认删除「${skill.name}」？删除后不会作为默认导出兜底规则。`,
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await deleteWikiExportSkill(skill.id, scope);
          setSkills((prev) => prev.filter((item) => item.id !== skill.id));
          Message.success('已删除');
        } catch {
          Message.error('删除失败');
        }
      },
    });
  };

  const handleImportAgentSkills = async () => {
    if (!canEdit) {
      Message.warning('只有项目管理员可以修改项目知识库导出 Skill');
      return;
    }
    const agent = agents.find((item) => item.id === selectedAgentId);
    if (!agent) {
      Message.warning('请选择要导入的智能体');
      return;
    }
    setSyncing(true);
    try {
      const agentSkills = await fetchAgentSkills(agent.id);
      const matched = agentSkills.filter(isExportRelatedSkill);
      if (!matched.length) {
        Message.warning(`「${agent.name}」没有匹配到导出/报告相关 Skills`);
        return;
      }
      const existingNames = new Set(exportSkills.map((skill) => skill.name));
      const imported = matched.filter((skill) => !existingNames.has(`来自${agent.name}：${skill.name}`));
      for (const [index, skill] of imported.entries()) {
        await createWikiExportSkill({
          name: `来自${agent.name}：${skill.name}`,
          content: skill.content,
          sortOrder: 300 + exportSkills.length + index,
        }, scope);
      }
      Message.success(imported.length ? `已导入 ${imported.length} 个导出相关 Skills` : '相关 Skills 已存在，无需重复导入');
      await loadData();
    } catch {
      Message.error('导入失败，请检查智能体 API 配置');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="wiki-settings">
      <div className="wiki-settings-hero">
        <div>
          <div className="wiki-settings-eyebrow"><Settings size={14} /> 知识库设置</div>
          <Title heading={5} className="wiki-settings-title">{isProjectScope ? '项目默认导出 Skill' : '个人默认导出 Skill'}</Title>
          <Text type="secondary">{isProjectScope ? '这里保存的是项目共享导出规则，项目内成员生成资料时可共同使用；只有项目管理员可以修改。' : '这里保存的是当前登录账号自己的默认导出规则；当所选智能体没有文件输出相关 Skill 时，系统会使用这些个人配置继续生成 HTML/PDF/Word 资料。'}</Text>
        </div>
        <Space className="wiki-settings-hero-actions">
          {isProjectScope && !canEdit && <Tag color="orangered">只读</Tag>}
          <Button type="primary" className="wiki-icon-button" disabled={!canEdit} onClick={openCreate}>
            <Plus size={14} />
            <span>新建导出 Skill</span>
          </Button>
        </Space>
      </div>

      <Spin loading={loading} style={{ display: 'block' }}>
        <div className="wiki-settings-layout">
          <div className="wiki-settings-main">
            <Card className="wiki-settings-card" title="默认导出 Skills">
              {exportSkills.length === 0 ? (
                <Empty description="暂无默认导出 Skill" />
              ) : (
                <div className="wiki-export-skill-list">
                  {exportSkills.map((skill) => (
                    <div className="wiki-export-skill-item" key={skill.id}>
                      <div className="wiki-export-skill-icon"><FileText size={18} /></div>
                      <div className="wiki-export-skill-body">
                        <div className="wiki-export-skill-head">
                          <Text bold>{skill.name}</Text>
                          <Space size={6}>
                            {skill.source === 'user' && <Tag size="small" color="green">个人配置</Tag>}
                            {skill.source === 'project' && <Tag size="small" color="purple">项目共享</Tag>}
                            <Tag size="small" color="arcoblue">export</Tag>
                          </Space>
                        </div>
                        <Text type="secondary" className="wiki-export-skill-desc">
                          {skill.content.split('\n').find(Boolean) || '默认导出规则'}
                        </Text>
                      </div>
                      <Space size={6}>
                        <Button size="mini" className="wiki-icon-button" disabled={!canEdit} onClick={() => openEdit(skill)}>
                          <Pencil size={13} />
                          <span>编辑</span>
                        </Button>
                        <Button size="mini" status="danger" className="wiki-icon-button wiki-icon-button-only" disabled={!canEdit} onClick={() => handleDeleteSkill(skill)}>
                          <Trash2 size={13} />
                        </Button>
                      </Space>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="wiki-settings-card" title="从智能体导入导出规则">
              <Text type="secondary" className="wiki-agent-import-tip">
                可从选中智能体中导入报告、导出、HTML/PDF/Word 等相关 Skills，保存为当前{isProjectScope ? '项目共享' : '个人'}默认导出配置；运行时仍由智能体平台统一按预算和相关性选择。
              </Text>
              <div className="wiki-agent-sync-row">
                <Select
                  value={selectedAgentId}
                  onChange={setSelectedAgentId}
                  placeholder="选择智能体"
                  style={{ width: 320 }}
                  options={agents.map((agent) => ({
                    label: `${agent.name}${agent.skills_count ? `（${agent.skills_count} Skills）` : ''}`,
                    value: agent.id,
                  }))}
                />
                <Button className="wiki-icon-button" loading={syncing} disabled={!canEdit} onClick={handleImportAgentSkills}>
                  <RefreshCw size={14} />
                  <span>导入导出规则</span>
                </Button>
              </div>
              <div className="wiki-agent-list">
                {agents.slice(0, 8).map((agent) => (
                  <div className={`wiki-agent-mini-card ${selectedAgentId === agent.id ? 'is-active' : ''}`} key={agent.id} onClick={() => setSelectedAgentId(agent.id)}>
                    <div className="wiki-agent-mini-icon"><Bot size={16} /></div>
                    <div>
                      <Text bold>{agent.name}</Text>
                      <div><Text type="secondary">{agent.skills_count || 0} Skills · {agent.description || '暂无描述'}</Text></div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="wiki-settings-side">
            <Card className="wiki-settings-card" title={<span className="wiki-style-title"><Palette size={16} /> 报表输出样式规范</span>}>
              <div className="wiki-style-guide-list">
                {styleGuides.map((guide) => (
                  <div className="wiki-style-guide" key={guide.title}>
                    <Text bold>{guide.title}</Text>
                    <ul>
                      {guide.items.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </Spin>

      <Modal
        title={creating ? '新建默认导出 Skill' : '编辑默认导出 Skill'}
        visible={creating || !!editingSkill}
        onCancel={closeEditor}
        footer={null}
        style={{ width: 760 }}
      >
        <Input placeholder="Skill 名称" value={editName} onChange={setEditName} style={{ marginBottom: 12 }} />
        <TextArea
          placeholder="填写导出规则、版式要求、图表规范等"
          value={editContent}
          onChange={setEditContent}
          autoSize={{ minRows: 14, maxRows: 28 }}
          className="wiki-skill-editor"
        />
        <div className="wiki-settings-modal-actions">
          <Button type="primary" className="wiki-icon-button" onClick={handleSaveSkill}>
            <Save size={14} />
            <span>保存</span>
          </Button>
          <Button className="wiki-icon-button" onClick={closeEditor}>
            <X size={14} />
            <span>取消</span>
          </Button>
        </div>
      </Modal>
    </div>
  );
}
