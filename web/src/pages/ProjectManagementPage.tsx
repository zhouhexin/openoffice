import { useState, useEffect } from 'react'
import { Card, Button, Input, Modal, Message, Tag, Space, Typography, Table, Form, Descriptions, Popconfirm, Divider, Spin } from '@arco-design/web-react'
import { IconPlus, IconDelete, IconEdit, IconUser, IconCheck, IconRobot } from '@arco-design/web-react/icon'
import { api } from '../lib/api'

const { Title, Text } = Typography
const FormItem = Form.Item

type AgentItem = {
  id: number
  name: string
  icon_text: string
  icon_color: string
  description: string
  type: string
}

type ProjectItem = {
  id: string
  name: string
  description: string
  agent_api_url: string
  agent_api_key: string
  adminUser?: { id: string; username: string; display_name: string; password_plain: string } | null
  userCount: number
  created_at: string
}

type UserItem = {
  id: string
  username: string
  display_name: string
  department: string
  role: string
  project_id: string
  agent_ids: number[]
}

type Props = {
  onProjectActivated?: () => void
}

export default function ProjectManagementPage({ onProjectActivated }: Props) {
  const [projects, setProjects] = useState<ProjectItem[]>([])
  const [loading, setLoading] = useState(false)
  const [createVisible, setCreateVisible] = useState(false)
  const [editVisible, setEditVisible] = useState(false)
  const [detailVisible, setDetailVisible] = useState(false)
  const [selectedProject, setSelectedProject] = useState<ProjectItem | null>(null)
  const [projectUsers, setProjectUsers] = useState<UserItem[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [createForm] = Form.useForm()
  const [editForm] = Form.useForm()
  const [activeProjectId, setActiveProjectId] = useState('')
  const [activating, setActivating] = useState(false)
  const [projectAgents, setProjectAgents] = useState<Record<string, AgentItem[]>>({})
  const [agentsLoading, setAgentsLoading] = useState<Record<string, boolean>>({})

  const loadProjects = async () => {
    setLoading(true)
    try {
      const data = await api<{ projects: ProjectItem[] }>('/api/admin/projects')
      setProjects(data.projects ?? [])
    } catch (e: any) {
      Message.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const loadActiveProject = async () => {
    try {
      const data = await api<{ projectId: string }>('/api/admin/active-project')
      setActiveProjectId(data.projectId || '')
    } catch { /* ignore */ }
  }

  useEffect(() => {
    loadProjects()
    loadActiveProject()
  }, [])

  const loadProjectAgents = async (projectId: string) => {
    if (projectAgents[projectId]) return
    setAgentsLoading(prev => ({ ...prev, [projectId]: true }))
    try {
      const data = await api<{ agents: AgentItem[] }>(`/api/admin/projects/${projectId}/agents`)
      setProjectAgents(prev => ({ ...prev, [projectId]: data.agents || [] }))
    } catch {
      setProjectAgents(prev => ({ ...prev, [projectId]: [] }))
    } finally {
      setAgentsLoading(prev => ({ ...prev, [projectId]: false }))
    }
  }

  const handleActivate = async (projectId: string) => {
    setActivating(true)
    try {
      await api('/api/admin/active-project', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      })
      setActiveProjectId(projectId)
      const proj = projects.find(p => p.id === projectId)
      Message.success(`已激活项目: ${proj?.name || projectId}`)
      onProjectActivated?.()
    } catch (e: any) {
      Message.error(e.message)
    } finally {
      setActivating(false)
    }
  }

  const handleCreate = async () => {
    try {
      const values = await createForm.validate()
      await api('/api/admin/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: values.name,
          description: values.description || '',
          agentApiUrl: values.agentApiUrl || '',
          agentApiKey: values.agentApiKey || '',
          adminUsername: values.adminUsername || '',
          adminPassword: values.adminPassword || '',
          adminDisplayName: values.adminDisplayName || '',
        }),
      })
      Message.success('项目创建成功')
      setCreateVisible(false)
      createForm.resetFields()
      loadProjects()
    } catch (e: any) {
      if (e.message) Message.error(e.message)
    }
  }

  const handleEdit = async () => {
    if (!selectedProject) return
    try {
      const values = await editForm.validate()
      // Update project info
      await api(`/api/admin/projects/${selectedProject.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: values.name,
          description: values.description,
          agentApiUrl: values.agentApiUrl,
          agentApiKey: values.agentApiKey,
        }),
      })
      // Update admin credentials if provided
      if (values.adminUsername || values.adminPassword || values.adminDisplayName) {
        try {
          await api(`/api/admin/projects/${selectedProject.id}/admin`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: values.adminUsername || undefined,
              password: values.adminPassword || undefined,
              displayName: values.adminDisplayName || undefined,
            }),
          })
        } catch (e: any) {
          Message.warning(`项目已更新，但管理员信息更新失败: ${e.message}`)
          setEditVisible(false)
          loadProjects()
          return
        }
      }
      Message.success('项目更新成功')
      setEditVisible(false)
      // Clear cached agents for this project
      setProjectAgents(prev => { const n = { ...prev }; delete n[selectedProject.id]; return n })
      loadProjects()
    } catch (e: any) {
      if (e.message) Message.error(e.message)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await api(`/api/admin/projects/${id}`, { method: 'DELETE' })
      Message.success('项目已删除')
      if (activeProjectId === id) {
        setActiveProjectId('')
        onProjectActivated?.()
      }
      loadProjects()
    } catch (e: any) {
      Message.error(e.message)
    }
  }

  const showDetail = async (project: ProjectItem) => {
    setSelectedProject(project)
    setDetailVisible(true)
    setUsersLoading(true)
    loadProjectAgents(project.id)
    try {
      const data = await api<{ users: UserItem[] }>('/api/admin/users')
      setProjectUsers(data.users.filter(u => u.project_id === project.id))
    } catch {
      setProjectUsers([])
    } finally {
      setUsersLoading(false)
    }
  }

  const openEdit = (project: ProjectItem) => {
    setSelectedProject(project)
    editForm.setFieldsValue({
      name: project.name,
      description: project.description,
      agentApiUrl: project.agent_api_url,
      agentApiKey: project.agent_api_key,
      adminUsername: project.adminUser?.username || '',
      adminPassword: project.adminUser?.password_plain || '',
      adminDisplayName: project.adminUser?.display_name || '',
    })
    setEditVisible(true)
  }

  const columns = [
    {
      title: '项目名称',
      dataIndex: 'name',
      render: (col: string, record: ProjectItem) => (
        <Space size={8}>
          <Button type="text" style={{ padding: 0, fontWeight: 500 }} onClick={() => showDetail(record)}>
            {col}
          </Button>
          {activeProjectId === record.id && <Tag color="green" size="small">已激活</Tag>}
        </Space>
      ),
    },
    {
      title: '项目管理员',
      dataIndex: 'adminUser',
      render: (_: any, record: ProjectItem) =>
        record.adminUser ? (
          <Space size={4}>
            <Tag color="green" size="small">{record.adminUser.display_name}</Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>@{record.adminUser.username}</Text>
          </Space>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>未设置</Text>
        ),
    },
    {
      title: 'API 地址',
      dataIndex: 'agent_api_url',
      render: (val: string) => val ? <Text copyable style={{ fontSize: 12 }}>{val}</Text> : <Text type="secondary">-</Text>,
    },
    {
      title: '用户数',
      dataIndex: 'userCount',
      width: 80,
      render: (val: number) => <Tag>{val}</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      width: 160,
      render: (val: string) => <Text style={{ fontSize: 12 }}>{val}</Text>,
    },
    {
      title: '操作',
      width: 200,
      render: (_: any, record: ProjectItem) => (
        <Space>
          {activeProjectId === record.id ? (
            <Tag color="green" size="small"><IconCheck /> 当前</Tag>
          ) : (
            <Button type="outline" size="small" loading={activating} onClick={() => handleActivate(record.id)}>
              激活
            </Button>
          )}
          <Button type="text" size="small" icon={<IconEdit />} onClick={() => openEdit(record)} />
          <Popconfirm title="确定删除该项目？删除后项目下所有用户也会被删除。" onOk={() => handleDelete(record.id)}>
            <Button type="text" size="small" status="danger" icon={<IconDelete />} />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  const userColumns = [
    { title: '用户名', dataIndex: 'username' },
    { title: '显示名', dataIndex: 'display_name' },
    { title: '部门', dataIndex: 'department', render: (v: string) => v || '-' },
    {
      title: '角色',
      dataIndex: 'role',
      render: (v: string) =>
        v === 'project_admin' ? <Tag color="green">项目管理员</Tag> : <Tag>用户</Tag>,
    },
  ]

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <Title heading={4} style={{ margin: 0 }}>项目管理</Title>
        <Button type="primary" icon={<IconPlus />} onClick={() => { createForm.resetFields(); setCreateVisible(true) }}>
          新建项目
        </Button>
      </div>

      <Card>
        <Table
          columns={columns}
          data={projects}
          rowKey="id"
          loading={loading}
          pagination={false}
          noDataElement={<div style={{ padding: 40, textAlign: 'center', color: '#999' }}>暂无项目，点击"新建项目"开始</div>}
        />
      </Card>

      {/* 新建项目弹窗 */}
      <Modal
        title="新建项目"
        visible={createVisible}
        onOk={handleCreate}
        onCancel={() => setCreateVisible(false)}
        autoFocus={false}
        style={{ width: 520 }}
      >
        <Form form={createForm} layout="vertical">
          <FormItem label="项目名称" field="name" rules={[{ required: true, message: '请输入项目名称' }]}>
            <Input placeholder="如：秦创原创投" />
          </FormItem>
          <FormItem label="项目描述" field="description">
            <Input.TextArea placeholder="项目简介（选填）" />
          </FormItem>
          <FormItem label="智能体 API 地址" field="agentApiUrl">
            <Input placeholder="如：http://localhost:5715" />
          </FormItem>
          <FormItem label="智能体 API Key" field="agentApiKey">
            <Input.Password placeholder="API Key" />
          </FormItem>
          <div style={{ background: '#f7f8fa', borderRadius: 8, padding: 16, marginBottom: 16 }}>
            <Text bold style={{ marginBottom: 8, display: 'block' }}>项目管理员账号（选填）</Text>
            <Text type="secondary" style={{ fontSize: 12, marginBottom: 12, display: 'block' }}>
              创建项目时可同时创建一个项目管理员账号，该管理员可在自己的项目内管理用户。
            </Text>
            <FormItem label="管理员用户名" field="adminUsername" style={{ marginBottom: 12 }}>
              <Input placeholder="管理员登录用户名" />
            </FormItem>
            <FormItem label="管理员密码" field="adminPassword" style={{ marginBottom: 12 }}>
              <Input.Password placeholder="管理员登录密码" />
            </FormItem>
            <FormItem label="管理员显示名称" field="adminDisplayName" style={{ marginBottom: 0 }}>
              <Input placeholder="如：张三（选填）" />
            </FormItem>
          </div>
        </Form>
      </Modal>

      {/* 编辑项目弹窗 */}
      <Modal
        title="编辑项目"
        visible={editVisible}
        onOk={handleEdit}
        onCancel={() => setEditVisible(false)}
        autoFocus={false}
        style={{ width: 520 }}
      >
        <Form form={editForm} layout="vertical">
          <FormItem label="项目名称" field="name" rules={[{ required: true, message: '请输入项目名称' }]}>
            <Input />
          </FormItem>
          <FormItem label="项目描述" field="description">
            <Input.TextArea />
          </FormItem>
          <FormItem label="智能体 API 地址" field="agentApiUrl">
            <Input placeholder="如：http://localhost:5715" />
          </FormItem>
          <FormItem label="智能体 API Key" field="agentApiKey">
            <Input.Password placeholder="API Key" />
          </FormItem>
          <Divider style={{ margin: '8px 0 16px' }} />
          <div style={{ background: '#f7f8fa', borderRadius: 8, padding: 16 }}>
            <Text bold style={{ marginBottom: 4, display: 'block' }}>修改项目管理员账号</Text>
            <Text type="secondary" style={{ fontSize: 12, marginBottom: 12, display: 'block' }}>
              留空表示不修改。当前管理员: {selectedProject?.adminUser ? `${selectedProject.adminUser.display_name} (@${selectedProject.adminUser.username})` : '未设置'}
            </Text>
            <FormItem label="新用户名" field="adminUsername" style={{ marginBottom: 12 }}>
              <Input placeholder="留空不修改" />
            </FormItem>
            <FormItem label="新密码" field="adminPassword" style={{ marginBottom: 12 }}>
              <Input.Password placeholder="留空不修改" />
            </FormItem>
            <FormItem label="新显示名称" field="adminDisplayName" style={{ marginBottom: 0 }}>
              <Input placeholder="留空不修改" />
            </FormItem>
          </div>
        </Form>
      </Modal>

      {/* 项目详情弹窗 */}
      <Modal
        title={selectedProject ? `项目详情 — ${selectedProject.name}` : '项目详情'}
        visible={detailVisible}
        onCancel={() => setDetailVisible(false)}
        footer={null}
        style={{ width: 700 }}
      >
        {selectedProject && (
          <>
            <Descriptions
              column={1}
              data={[
                { label: '项目名称', value: selectedProject.name },
                { label: '项目描述', value: selectedProject.description || '-' },
                { label: 'API 地址', value: selectedProject.agent_api_url || '-' },
                {
                  label: '项目管理员',
                  value: selectedProject.adminUser
                    ? `${selectedProject.adminUser.display_name} (@${selectedProject.adminUser.username})`
                    : '未设置',
                },
                { label: '创建时间', value: selectedProject.created_at },
              ]}
              style={{ marginBottom: 24 }}
            />

            {/* 项目智能体列表 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <IconRobot />
              <Text bold>项目智能体 ({projectAgents[selectedProject.id]?.length || 0})</Text>
            </div>
            {agentsLoading[selectedProject.id] ? (
              <div style={{ textAlign: 'center', padding: 16 }}><Spin /></div>
            ) : (projectAgents[selectedProject.id] || []).length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
                {(projectAgents[selectedProject.id] || []).map(agent => (
                  <Tag key={agent.id} color="arcoblue" size="medium" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span>{agent.icon_text}</span> {agent.name}
                  </Tag>
                ))}
              </div>
            ) : (
              <div style={{ padding: 12, textAlign: 'center', color: '#999', marginBottom: 20 }}>
                暂无智能体，请检查项目 API 配置
              </div>
            )}

            <Divider style={{ margin: '8px 0 16px' }} />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <IconUser />
              <Text bold>项目用户 ({projectUsers.length})</Text>
            </div>
            <Table
              columns={userColumns}
              data={projectUsers}
              rowKey="id"
              loading={usersLoading}
              pagination={false}
              size="small"
              noDataElement={<div style={{ padding: 16, textAlign: 'center', color: '#999' }}>暂无用户</div>}
            />
          </>
        )}
      </Modal>
    </div>
  )
}
