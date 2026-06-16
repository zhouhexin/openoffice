import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Tabs, Button, Card, Input, Message, Modal, Empty, Spin, Tag, Space, Typography, Select, Tooltip } from '@arco-design/web-react';
import { IconPlus, IconEdit, IconDelete, IconSave, IconClose, IconBook, IconMessage, IconSync, IconRobot } from '@arco-design/web-react/icon';
import {
  fetchWikiSkills, createWikiSkill, updateWikiSkill, deleteWikiSkill,
  fetchWikiPrompts, updateWikiPrompt,
  fetchSkillGroups, syncAgentSkills,
} from './wikiApi';
import type { WikiSkill, WikiPrompt, SkillGroup } from './wikiApi';

const { TabPane } = Tabs;
const { TextArea } = Input;
const { Title: ATitle, Text } = Typography;

export default function WikiSkillPage() {
  const [activeTab, setActiveTab] = useState('skills');
  const [skills, setSkills] = useState<WikiSkill[]>([]);
  const [prompts, setPrompts] = useState<WikiPrompt[]>([]);
  const [groups, setGroups] = useState<SkillGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [activeSkillId, setActiveSkillId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editContent, setEditContent] = useState('');
  const [creating, setCreating] = useState(false);
  const [skillFilter, setSkillFilter] = useState<string>('all');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [s, p, g] = await Promise.all([fetchWikiSkills(), fetchWikiPrompts(), fetchSkillGroups()]);
      setSkills(s);
      setPrompts(p);
      setGroups(g);
      if (s.length > 0 && !activeSkillId) setActiveSkillId(s[0].id);
    } finally {
      setLoading(false);
    }
  }, [activeSkillId]);

  useEffect(() => { loadData(); }, []);

  const filteredSkills = useMemo(() => {
    if (skillFilter === 'all') return skills;
    if (skillFilter === 'builtin') return skills.filter(s => s.source === 'builtin' || (s.sortOrder < 10 && !s.agentId));
    if (skillFilter === 'local') return skills.filter(s => s.source !== 'agent' && s.sortOrder >= 10);
    if (skillFilter.startsWith('agent:')) {
      const agentId = skillFilter.split(':')[1];
      return skills.filter(s => s.source === 'agent' && s.agentId === agentId);
    }
    return skills;
  }, [skills, skillFilter]);

  const activeSkill = skills.find(s => s.id === activeSkillId);

  const handleSyncAgent = async (agentId: string, agentName: string) => {
    setSyncing(true);
    try {
      const result = await syncAgentSkills(agentId, agentName);
      Message.success(`已同步 ${result.synced} 个 Skills 来自「${agentName}」`);
      await loadData();
    } catch {
      Message.error('同步失败，请检查 AGENT_API_URL 和 AGENT_API_KEY 配置');
    } finally {
      setSyncing(false);
    }
  };

  const getSourceTag = (skill: WikiSkill) => {
    if (skill.source === 'agent') return <Tag size="small" color="purple"><IconRobot style={{ marginRight: 2 }} />{skill.agentName || '智能体'}</Tag>;
    if (skill.isBuiltin) return <Tag size="small" color="blue">内置</Tag>;
    if (skill.skillType === 'ingest') return <Tag size="small" color="green">学习</Tag>;
    if (skill.skillType === 'query') return <Tag size="small" color="orangered">查询</Tag>;
    return null;
  };

  const handleCreateSkill = async () => {
    if (!editName.trim() || !editContent.trim()) {
      Message.warning('请填写名称和内容');
      return;
    }
    try {
      const skill = await createWikiSkill({ name: editName, content: editContent, sortOrder: skills.length });
      setSkills(prev => [...prev, skill]);
      setActiveSkillId(skill.id);
      setCreating(false);
      setEditName('');
      setEditContent('');
      Message.success('Skill 已创建');
    } catch {
      Message.error('创建失败');
    }
  };

  const handleUpdateSkill = async () => {
    if (!editingId || !editName.trim() || !editContent.trim()) return;
    try {
      const updated = await updateWikiSkill(editingId, { name: editName, content: editContent });
      setSkills(prev => prev.map(s => s.id === editingId ? updated : s));
      setEditingId(null);
      Message.success('已更新');
    } catch {
      Message.error('更新失败');
    }
  };

  const handleDeleteSkill = (id: string, name: string) => {
    Modal.confirm({
      title: '删除 Skill',
      content: `确认删除「${name}」？此操作不可恢复。`,
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await deleteWikiSkill(id);
          setSkills(prev => prev.filter(s => s.id !== id));
          if (activeSkillId === id) setActiveSkillId(skills.find(s => s.id !== id)?.id || null);
          Message.success('已删除');
        } catch {
          Message.error('删除失败');
        }
      },
    });
  };

  const startEdit = (item: WikiSkill | WikiPrompt) => {
    setEditingId(item.id);
    setEditName(item.name);
    setEditContent(item.content);
    setCreating(false);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setCreating(false);
    setEditName('');
    setEditContent('');
  };

  const handleUpdatePrompt = async () => {
    if (!editingId) return;
    try {
      const updated = await updateWikiPrompt(editingId, { name: editName, content: editContent });
      setPrompts(prev => prev.map(p => p.id === editingId ? updated : p));
      setEditingId(null);
      Message.success('提示词已更新');
    } catch {
      Message.error('更新失败');
    }
  };

  const filterOptions = useMemo(() => {
    const opts: { label: string; value: string }[] = [
      { label: `全部 (${skills.length})`, value: 'all' },
      { label: `内置/学习 (${skills.filter(s => s.sortOrder < 10 && !s.agentId).length})`, value: 'builtin' },
      { label: `查询规则 (${skills.filter(s => s.source !== 'agent' && s.sortOrder >= 10).length})`, value: 'local' },
    ];
    const agentGroups = groups.filter(g => g.source === 'agent');
    for (const g of agentGroups) {
      opts.push({ label: `${g.agentName || '智能体'} (${g.count})`, value: `agent:${g.agentId}` });
    }
    return opts;
  }, [skills, groups]);

  const renderSkillsTab = () => (
    <div style={{ display: 'flex', gap: 0, minHeight: 500 }}>
      {/* Left: Skill list */}
      <div style={{ width: 260, borderRight: '1px solid var(--color-border)', padding: '12px 0', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '0 12px 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text bold style={{ fontSize: 13 }}>Skills ({filteredSkills.length})</Text>
          <Space size={4}>
            <Tooltip content="从智能体同步 Skills">
              <Button
                size="mini"
                icon={<IconSync />}
                loading={syncing}
                onClick={() => handleSyncAgent('9', '财务智能体')}
              />
            </Tooltip>
            <Button
              size="mini"
              type="primary"
              icon={<IconPlus />}
              onClick={() => { setCreating(true); setEditingId(null); setEditName(''); setEditContent(''); }}
            />
          </Space>
        </div>
        <div style={{ padding: '0 12px 8px' }}>
          <Select
            size="small"
            value={skillFilter}
            onChange={setSkillFilter}
            style={{ width: '100%' }}
            options={filterOptions}
          />
        </div>
        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {filteredSkills.map(skill => (
            <div
              key={skill.id}
              onClick={() => { setActiveSkillId(skill.id); cancelEdit(); }}
              style={{
                padding: '8px 12px',
                cursor: 'pointer',
                background: activeSkillId === skill.id ? 'var(--color-primary-light-1)' : 'transparent',
                color: activeSkillId === skill.id ? 'rgb(var(--primary-6))' : 'inherit',
                borderRadius: 4,
                margin: '0 4px',
                fontSize: 13,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              {skill.source === 'agent' ? <IconRobot style={{ fontSize: 14 }} /> : <IconBook style={{ fontSize: 14 }} />}
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{skill.name}</span>
              {getSourceTag(skill)}
            </div>
          ))}
          {filteredSkills.length === 0 && <Empty style={{ marginTop: 40 }} description="无匹配 Skills" />}
        </div>
      </div>

      {/* Right: Skill detail */}
      <div style={{ flex: 1, padding: 16 }}>
        {creating ? (
          <div>
            <ATitle heading={6} style={{ marginTop: 0 }}>新建 Skill</ATitle>
            <Input
              placeholder="Skill 名称"
              value={editName}
              onChange={setEditName}
              style={{ marginBottom: 12 }}
            />
            <TextArea
              placeholder="Skill 内容（规则描述）"
              value={editContent}
              onChange={setEditContent}
              autoSize={{ minRows: 10, maxRows: 25 }}
              style={{ marginBottom: 12, fontFamily: 'monospace', fontSize: 13 }}
            />
            <Space>
              <Button type="primary" icon={<IconSave />} onClick={handleCreateSkill}>保存</Button>
              <Button icon={<IconClose />} onClick={cancelEdit}>取消</Button>
            </Space>
          </div>
        ) : editingId && activeSkill && editingId === activeSkillId ? (
          <div>
            <Input
              value={editName}
              onChange={setEditName}
              style={{ marginBottom: 12, fontWeight: 600, fontSize: 15 }}
            />
            <TextArea
              value={editContent}
              onChange={setEditContent}
              autoSize={{ minRows: 10, maxRows: 25 }}
              style={{ marginBottom: 12, fontFamily: 'monospace', fontSize: 13 }}
            />
            <Space>
              <Button type="primary" icon={<IconSave />} onClick={handleUpdateSkill}>保存</Button>
              <Button icon={<IconClose />} onClick={cancelEdit}>取消</Button>
            </Space>
          </div>
        ) : activeSkill ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ATitle heading={5} style={{ margin: 0 }}>{activeSkill.name}</ATitle>
                {getSourceTag(activeSkill)}
              </div>
              <Space>
                <Button size="small" icon={<IconEdit />} onClick={() => startEdit(activeSkill)}>编辑</Button>
                {!activeSkill.isBuiltin && (
                  <Button size="small" status="danger" icon={<IconDelete />} onClick={() => handleDeleteSkill(activeSkill.id, activeSkill.name)}>删除</Button>
                )}
              </Space>
            </div>
            <Card style={{ background: 'var(--color-fill-1)' }}>
              <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0, fontSize: 13, lineHeight: 1.6 }}>{activeSkill.content}</pre>
            </Card>
          </div>
        ) : (
          <Empty description="请选择或创建一个 Skill" />
        )}
      </div>
    </div>
  );

  const renderPromptsTab = () => (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {prompts.length === 0 && <Empty description="暂无提示词配置" />}
      {prompts.map(prompt => (
        <Card key={prompt.id} hoverable style={{ borderRadius: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <IconMessage style={{ fontSize: 16, color: 'rgb(var(--primary-6))' }} />
              {editingId === prompt.id ? (
                <Input value={editName} onChange={setEditName} style={{ width: 300, fontWeight: 600 }} />
              ) : (
                <ATitle heading={6} style={{ margin: 0 }}>{prompt.name}</ATitle>
              )}
              <Tag size="small" color="arcoblue">{prompt.promptKey}</Tag>
              {prompt.isBuiltin && <Tag size="small" color="blue">内置</Tag>}
            </div>
            <Space>
              {editingId === prompt.id ? (
                <>
                  <Button size="small" type="primary" icon={<IconSave />} onClick={handleUpdatePrompt}>保存</Button>
                  <Button size="small" icon={<IconClose />} onClick={cancelEdit}>取消</Button>
                </>
              ) : (
                <Button size="small" icon={<IconEdit />} onClick={() => startEdit(prompt)}>编辑</Button>
              )}
            </Space>
          </div>
          {editingId === prompt.id ? (
            <TextArea
              value={editContent}
              onChange={setEditContent}
              autoSize={{ minRows: 8, maxRows: 25 }}
              style={{ fontFamily: 'monospace', fontSize: 13 }}
            />
          ) : (
            <div style={{ background: 'var(--color-fill-1)', borderRadius: 6, padding: 12 }}>
              <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0, fontSize: 13, lineHeight: 1.6 }}>{prompt.content}</pre>
            </div>
          )}
        </Card>
      ))}
    </div>
  );

  return (
    <div style={{ padding: 24, maxWidth: 1100, margin: '0 auto' }}>
      <ATitle heading={4} style={{ marginBottom: 16 }}>知识库 Skill</ATitle>
      <Text type="secondary" style={{ marginBottom: 20, display: 'block' }}>
        管理知识库学习的提示词和技能规则。Skills 会在 AI 学习时自动注入到提示词中，影响学习效果。
      </Text>

      <Spin loading={loading} style={{ display: 'block' }}>
        <Tabs activeTab={activeTab} onChange={setActiveTab} type="card-gutter">
          <TabPane
            key="skills"
            title={<span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><IconBook /> Skills</span>}
          >
            {renderSkillsTab()}
          </TabPane>
          <TabPane
            key="prompts"
            title={<span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><IconMessage /> 提示词</span>}
          >
            {renderPromptsTab()}
          </TabPane>
        </Tabs>
      </Spin>
    </div>
  );
}
