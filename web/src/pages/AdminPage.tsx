import { useState, useEffect } from 'react'
import { Card, Grid, Statistic, Button, Input, Select, Tag, Avatar, Space, Typography, Alert, Modal, Message, Checkbox, Tabs } from '@arco-design/web-react'
import { IconPlus, IconSync, IconRefresh, IconDelete, IconRobot, IconEdit, IconSearch, IconCopy } from '@arco-design/web-react/icon'
import { api } from '../lib/api'
import { checkAgentConnection } from '../lib/agentApi'

const { Row, Col } = Grid
const { Title, Text } = Typography
const Option = Select.Option

type AgentItem = {
  id: number
  agent_key: string
  name: string
  icon_text: string
  icon_color: string
  description: string
}

type UserInfo = {
  id: string
  uid: string
  username: string
  display_name: string
  department: string
  role: string
  project_id: string
  created_at: string
  agent_ids: number[]
}

type ProjectItem = {
  id: string
  name: string
  description: string
}

type SystemStatus = {
  users: number
  activeSessions: number
  chatMessages: number
  uptime: number
  memory: { rss: number; heapUsed: number; heapTotal: number }
  version: string
}

type ApiKeyItem = {
  id: string
  name: string
  apiKey: string
  projectId: string
  scope: string
  createdBy: string
  createdAt: string
}

type AdminProps = {
  onAgentConfigChanged?: () => void
  currentUser?: { role: string; projectId: string }
}

type UserRowProps = {
  u: UserInfo
  agents: AgentItem[]
  editingUserId: string | null
  setEditingUserId: (id: string | null) => void
  editAgentIds: number[]
  setEditAgentIds: (fn: (prev: number[]) => number[]) => void
  savingAgents: boolean
  saveUserAgents: (userId: string, agentIds: number[]) => void
  openEditUser: (u: UserInfo) => void
  deleteUser: (id: string, username: string) => void
  canManageUser: boolean
}

function UserRow({ u, agents, editingUserId, setEditingUserId, editAgentIds, setEditAgentIds, savingAgents, saveUserAgents, openEditUser, deleteUser, canManageUser }: UserRowProps) {
  return (
    <div style={{ padding: '12px 0', borderBottom: '1px solid var(--color-border)' }}>
      <div className="flex items-center justify-between">
        <Space>
          <Avatar size={32} style={{ backgroundColor: u.role === 'project_admin' ? 'rgb(var(--green-6))' : 'rgb(var(--primary-6))' }}>
            {(u.display_name || u.username).charAt(0).toUpperCase()}
          </Avatar>
          <div>
            <div>
              <Text bold style={{ fontSize: 14 }}>{u.display_name || u.username}</Text>
              <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>@{u.username}</Text>
              {u.uid && <Text type="secondary" style={{ marginLeft: 8, fontSize: 11, fontFamily: 'monospace' }}>uid: {u.uid}</Text>}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {u.department && <span style={{ marginRight: 8 }}>{u.department}</span>}
              {u.created_at}
            </Text>
          </div>
        </Space>
        <Space>
          <Tag color={u.role === 'admin' ? 'red' : u.role === 'project_admin' ? 'green' : 'gray'} size="small">
            {u.role === 'admin' ? '管理员' : u.role === 'project_admin' ? '项目管理员' : '用户'}
          </Tag>
          {canManageUser && (
            <Button type="text" size="mini" icon={<IconEdit />} onClick={() => openEditUser(u)}>编辑账号</Button>
          )}
          {u.role === 'user' && canManageUser && (
            <>
              <Button
                type="text"
                size="mini"
                onClick={() => {
                  if (editingUserId === u.id) {
                    setEditingUserId(null)
                  } else {
                    setEditingUserId(u.id)
                    setEditAgentIds(() => [...(u.agent_ids || [])])
                  }
                }}
              >
                {editingUserId === u.id ? '收起' : '分配智能体'}
              </Button>
              <Button type="text" status="danger" size="mini" icon={<IconDelete />} onClick={() => deleteUser(u.id, u.username)}>
                删除
              </Button>
            </>
          )}
        </Space>
      </div>
      {u.role !== 'admin' && (u.agent_ids || []).length > 0 && editingUserId !== u.id && (
        <div style={{ marginTop: 8, marginLeft: 44 }}>
          <Space wrap size={4}>
            {(u.agent_ids || []).map((aid) => {
              const agent = agents.find(a => a.id === aid)
              return agent ? <Tag key={aid} color="arcoblue" size="small">{agent.name}</Tag> : null
            })}
          </Space>
        </div>
      )}
      {(u.role === 'admin' || u.role === 'project_admin') && (
        <div style={{ marginTop: 4, marginLeft: 44 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {u.role === 'admin' ? '超级管理员可访问全部智能体' : '项目管理员可访问项目内全部智能体'}
          </Text>
        </div>
      )}
      {editingUserId === u.id && (
        <div style={{ marginTop: 12, marginLeft: 44, padding: 12, background: 'var(--color-fill-2)', borderRadius: 8 }}>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>选择该用户可访问的智能体：</Text>
          {agents.length === 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>暂无可分配的智能体，请先同步</Text>
          ) : (
            <div style={{ marginBottom: 12 }}>
              <Space wrap>
                {agents.map((agent) => (
                  <Checkbox
                    key={agent.id}
                    checked={editAgentIds.includes(agent.id)}
                    onChange={() =>
                      setEditAgentIds(prev =>
                        prev.includes(agent.id)
                          ? prev.filter(id => id !== agent.id)
                          : [...prev, agent.id]
                      )
                    }
                  >
                    {agent.name}
                  </Checkbox>
                ))}
              </Space>
            </div>
          )}
          <Space>
            <Button type="primary" size="small" loading={savingAgents} onClick={() => saveUserAgents(u.id, editAgentIds)}>
              保存
            </Button>
            <Button size="small" onClick={() => setEditingUserId(null)}>取消</Button>
          </Space>
        </div>
      )}
    </div>
  )
}

export default function AdminPage({ onAgentConfigChanged, currentUser }: AdminProps) {
  const isSuperAdmin = currentUser?.role === 'admin'
  const [users, setUsers] = useState<UserInfo[]>([])
  const [projects, setProjects] = useState<ProjectItem[]>([])
  const [activeTabKey, setActiveTabKey] = useState('__global__')
  const [searchQuery, setSearchQuery] = useState('')
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const [showAddUser, setShowAddUser] = useState(false)
  const [newUser, setNewUser] = useState({ username: '', password: '', displayName: '', department: '', role: 'user', agentIds: [] as number[] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Agent assignment
  const [agents, setAgents] = useState<AgentItem[]>([])
  const [editingUserId, setEditingUserId] = useState<string | null>(null)
  const [editAgentIds, setEditAgentIds] = useState<number[]>([])
  const [savingAgents, setSavingAgents] = useState(false)

  // Edit user credentials modal
  const [editUserVisible, setEditUserVisible] = useState(false)
  const [editingUser, setEditingUser] = useState<UserInfo | null>(null)
  const [editUserForm, setEditUserForm] = useState({ username: '', password: '', displayName: '', department: '' })
  const [savingUser, setSavingUser] = useState(false)

  // API Keys
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([])
  const [showAddKey, setShowAddKey] = useState(false)
  const [newKeyName, setNewKeyName] = useState('')
  const [newKeyScope, setNewKeyScope] = useState('shared')
  const [creatingKey, setCreatingKey] = useState(false)

  // Agent API settings (server-side proxy)
  const [agentConnected, setAgentConnected] = useState(false)
  const [agentProjectName, setAgentProjectName] = useState('')
  const [agentError, setAgentError] = useState('')
  const [agentApiUrl, setAgentApiUrl] = useState('')
  const [agentApiKey, setAgentApiKey] = useState('')
  const [savingConfig, setSavingConfig] = useState(false)

  const loadApiKeys = async () => {
    try {
      const data = await api<{ keys: ApiKeyItem[] }>('/api/admin/api-keys')
      setApiKeys(data.keys || [])
    } catch { /* ignore */ }
  }

  const createApiKey = async () => {
    if (!newKeyName.trim()) return
    setCreatingKey(true)
    try {
      const result = await api<{ ok: boolean; apiKey: string }>('/api/admin/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newKeyName.trim(), projectId: currentUser?.projectId || '', scope: newKeyScope }),
      })
      if (result.apiKey) {
        await navigator.clipboard.writeText(result.apiKey).catch(() => {})
        Message.success(`API Key 已创建并复制到剪贴板`)
      }
      setNewKeyName('')
      setShowAddKey(false)
      await loadApiKeys()
    } catch (err: any) {
      Message.error(err.message)
    } finally {
      setCreatingKey(false)
    }
  }

  const deleteApiKey = async (id: string, name: string) => {
    Modal.confirm({
      title: '确认删除',
      content: `确定删除 API Key「${name}」？删除后使用该 Key 的外部服务将无法访问。`,
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await api(`/api/admin/api-keys/${id}`, { method: 'DELETE' })
          await loadApiKeys()
          Message.success('API Key 已删除')
        } catch (err: any) {
          Message.error(err.message)
        }
      },
    })
  }

  const copyKey = (key: string) => {
    navigator.clipboard.writeText(key).then(() => Message.success('已复制')).catch(() => Message.error('复制失败'))
  }

  useEffect(() => {
    loadData()
    loadAgents()
    loadAgentConfig()
    loadApiKeys()
    // Check server-side agent proxy connection
    checkAgentConnection()
      .then(result => {
        setAgentConnected(result.connected)
        if (result.project?.name) setAgentProjectName(result.project.name)
        if (result.error) setAgentError(result.error)
        if (result.connected) onAgentConfigChanged?.()
      })
      .catch(() => setAgentConnected(false))
  }, [])

  const loadAgentConfig = async () => {
    try {
      const data = await api<{ apiUrl: string; apiKey: string }>('/api/admin/agent-config')
      setAgentApiUrl(data.apiUrl)
      setAgentApiKey(data.apiKey)
    } catch { /* ignore */ }
  }

  const saveAgentConfig = async () => {
    setSavingConfig(true)
    try {
      await api('/api/admin/agent-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiUrl: agentApiUrl, apiKey: agentApiKey }),
      })
      Message.success('Agent API 配置已保存')
      // Re-check connection with new config
      const result = await checkAgentConnection()
      setAgentConnected(result.connected)
      if (result.project?.name) setAgentProjectName(result.project.name)
      if (result.error) setAgentError(result.error)
      if (result.connected) onAgentConfigChanged?.()
    } catch (err: any) {
      Message.error(err.message)
    } finally {
      setSavingConfig(false)
    }
  }

  const loadData = async () => {
    try {
      const calls: Promise<any>[] = [
        api<{ users: UserInfo[] }>('/api/admin/users'),
        api<SystemStatus>('/api/admin/status'),
      ]
      if (isSuperAdmin) calls.push(api<{ projects: ProjectItem[] }>('/api/admin/projects'))
      const [usersData, statusData, projectsData] = await Promise.all(calls)
      setUsers(usersData.users)
      setStatus(statusData)
      if (projectsData) setProjects(projectsData.projects || [])
      setError('')
    } catch (err: any) {
      setError(err.message)
    }
  }

  const loadAgents = async () => {
    try {
      const data = await api<{ agents: AgentItem[] }>('/api/admin/agents')
      setAgents(data.agents || [])
    } catch {
      // agents may not be synced yet
    }
  }

  const syncAgents = async () => {
    try {
      await api('/api/admin/sync-agents', { method: 'POST' })
      await loadAgents()
      Message.success('智能体同步成功')
    } catch (err: any) {
      Message.error(err.message)
    }
  }

  const addUser = async () => {
    if (!newUser.username || !newUser.password) return
    setLoading(true)
    try {
      const targetProjectId = isSuperAdmin
        ? (activeTabKey === '__global__' ? '' : activeTabKey)
        : (currentUser?.projectId || '')
      const result = await api<{ ok?: boolean; id?: string }>('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newUser, projectId: targetProjectId }),
      })
      if (!result.ok || !result.id) throw new Error('用户创建失败，后端未返回创建结果')
      setNewUser({ username: '', password: '', displayName: '', department: '', role: 'user', agentIds: [] })
      setShowAddUser(false)
      await loadData()
      Message.success('用户创建成功')
    } catch (err: any) {
      Message.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  const openEditUser = (u: UserInfo) => {
    setEditingUser(u)
    setEditUserForm({ username: u.username, password: '', displayName: u.display_name, department: u.department })
    setEditUserVisible(true)
  }

  const saveEditUser = async () => {
    if (!editingUser) return
    setSavingUser(true)
    try {
      await api(`/api/admin/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: editUserForm.username !== editingUser.username ? editUserForm.username : undefined,
          password: editUserForm.password || undefined,
          displayName: editUserForm.displayName,
          department: editUserForm.department,
        }),
      })
      Message.success('用户信息已更新')
      setEditUserVisible(false)
      await loadData()
    } catch (err: any) {
      Message.error(err.message)
    } finally {
      setSavingUser(false)
    }
  }

  const deleteUser = async (id: string, username: string) => {
    Modal.confirm({
      title: '确认删除',
      content: `确定删除用户 ${username}？此操作不可撤销。`,
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await api(`/api/admin/users/${id}`, { method: 'DELETE' })
          await loadData()
          Message.success('用户已删除')
        } catch (err: any) {
          Message.error(err.message)
        }
      },
    })
  }

  const toggleNewUserAgent = (agentId: number) => {
    setNewUser(prev => ({
      ...prev,
      agentIds: prev.agentIds.includes(agentId)
        ? prev.agentIds.filter(id => id !== agentId)
        : [...prev.agentIds, agentId],
    }))
  }

  const saveUserAgents = async (userId: string, agentIds: number[]) => {
    setSavingAgents(true)
    try {
      await api(`/api/admin/users/${userId}/agents`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentIds }),
      })
      setEditingUserId(null)
      await loadData()
      Message.success('智能体权限已保存')
    } catch (err: any) {
      Message.error(err.message)
    } finally {
      setSavingAgents(false)
    }
  }

  const formatUptime = (seconds: number) => {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    return `${h}小时${m}分钟`
  }

  const canManageUser = (u: UserInfo) => {
    if (isSuperAdmin) return true
    return u.role === 'user' && u.project_id === (currentUser?.projectId || '')
  }

  const formatBytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

  if (error === '需要管理员权限') {
    return (
      <div className="max-w-2xl mx-auto mt-12 text-center">
        <div className="text-4xl mb-4">🔒</div>
        <Title heading={4}>需要管理员权限</Title>
        <Text type="secondary">此页面仅管理员可访问</Text>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto">
      <Title heading={4} style={{ marginBottom: 24 }}>系统管理</Title>

      {error && <Alert type="error" content={error} closable style={{ marginBottom: 16 }} onClose={() => setError('')} />}

      {/* System Status */}
      {status && (
        <Row gutter={16} style={{ marginBottom: 24 }}>
          <Col span={6}>
            <Card>
              <Statistic title="注册用户" value={status.users} groupSeparator={false} styleValue={{ color: 'rgb(var(--primary-6))' }} />
            </Card>
          </Col>
          <Col span={6}>
            <Card>
              <Statistic title="近1小时活跃" value={status.activeSessions} groupSeparator={false} styleValue={{ color: 'rgb(var(--green-6))' }} />
            </Card>
          </Col>
          <Col span={6}>
            <Card>
              <Statistic title="对话消息" value={status.chatMessages} groupSeparator={false} styleValue={{ color: 'rgb(var(--purple-6))' }} />
            </Card>
          </Col>
          <Col span={6}>
            <Card>
              <Text bold>{formatUptime(status.uptime)}</Text>
              <div><Text type="secondary" style={{ fontSize: 12 }}>运行时间</Text></div>
              {status.memory && <div><Text type="secondary" style={{ fontSize: 11 }}>内存: {formatBytes(status.memory.heapUsed)} / {formatBytes(status.memory.heapTotal)}</Text></div>}
            </Card>
          </Col>
        </Row>
      )}

      {/* Agent API Connection — super admin only */}
      {isSuperAdmin && <Card
        title={
          <Space>
            <IconRobot />
            <span>智能体 API 连接</span>
            <Tag color={agentConnected ? 'green' : 'red'} size="small">
              {agentConnected ? `已连接 · ${agentProjectName}` : '未连接'}
            </Tag>
          </Space>
        }
        extra={
          <Space>
            <Button type="primary" size="small" icon={<IconSync />} onClick={syncAgents}>同步智能体</Button>
            <Button size="small" icon={<IconRefresh />} onClick={async () => {
              setAgentError('')
              try {
                const result = await checkAgentConnection()
                setAgentConnected(result.connected)
                if (result.project?.name) setAgentProjectName(result.project.name)
                if (result.error) setAgentError(result.error)
                if (result.connected) onAgentConfigChanged?.()
              } catch {
                setAgentConnected(false)
              }
            }}>刷新状态</Button>
          </Space>
        }
        style={{ marginBottom: 24 }}
      >
        <Row gutter={12} style={{ marginBottom: 12 }}>
          <Col span={12}>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>平台地址 (Agent API URL)</Text>
            <Input
              placeholder="例如: http://localhost:5715"
              value={agentApiUrl}
              onChange={(v) => setAgentApiUrl(v)}
            />
          </Col>
          <Col span={12}>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>API Key</Text>
            <Input.Password
              placeholder="输入 API Key"
              value={agentApiKey}
              onChange={(v) => setAgentApiKey(v)}
            />
          </Col>
        </Row>
        <Space>
          <Button type="primary" size="small" loading={savingConfig} onClick={saveAgentConfig}>
            保存配置
          </Button>
        </Space>
        {agentError && <Alert type="error" content={agentError} style={{ marginTop: 12 }} />}
      </Card>}

      {/* Users */}
      <Card
        title="用户管理"
        extra={
          <Space>
            <Input
              placeholder="搜索用户名…"
              prefix={<IconSearch />}
              value={searchQuery}
              onChange={(v) => setSearchQuery(v)}
              allowClear
              style={{ width: 200 }}
            />
            <Button type="primary" size="small" icon={<IconPlus />} onClick={() => setShowAddUser(!showAddUser)}>
              添加用户
            </Button>
          </Space>
        }
      >
        {showAddUser && (
          <div style={{ padding: 16, marginBottom: 16, background: 'var(--color-fill-2)', borderRadius: 8 }}>
            <Row gutter={12} style={{ marginBottom: 12 }}>
              <Col span={12}>
                <Input placeholder="用户名 *" value={newUser.username} onChange={(v) => setNewUser({ ...newUser, username: v })} style={{ background: 'white' }} />
              </Col>
              <Col span={12}>
                <Input.Password placeholder="密码 *" value={newUser.password} onChange={(v) => setNewUser({ ...newUser, password: v })} style={{ background: 'white' }} />
              </Col>
            </Row>
            <Row gutter={12} style={{ marginBottom: 12 }}>
              <Col span={12}>
                <Input placeholder="显示名称" value={newUser.displayName} onChange={(v) => setNewUser({ ...newUser, displayName: v })} style={{ background: 'white' }} />
              </Col>
              <Col span={12}>
                <Input placeholder="部门" value={newUser.department} onChange={(v) => setNewUser({ ...newUser, department: v })} style={{ background: 'white' }} />
              </Col>
            </Row>
            {isSuperAdmin && (
              <div style={{ marginBottom: 12 }}>
                <Select value={newUser.role} onChange={(v) => setNewUser({ ...newUser, role: v })} style={{ width: 160 }}>
                  <Option value="user">普通用户</Option>
                  <Option value="admin">管理员</Option>
                </Select>
              </div>
            )}
            {newUser.role !== 'admin' && agents.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>分配智能体（管理员默认可访问全部）</Text>
                <Space wrap>
                  {agents.map((agent) => (
                    <Checkbox
                      key={agent.id}
                      checked={newUser.agentIds.includes(agent.id)}
                      onChange={() => toggleNewUserAgent(agent.id)}
                    >
                      {agent.name}
                    </Checkbox>
                  ))}
                </Space>
              </div>
            )}
            <Space>
              <Button type="primary" loading={loading} disabled={!newUser.username || !newUser.password} onClick={addUser}>
                创建用户
              </Button>
              <Button onClick={() => setShowAddUser(false)}>取消</Button>
            </Space>
          </div>
        )}

        {isSuperAdmin ? (
          <Tabs
            activeTab={activeTabKey}
            onChange={(key) => setActiveTabKey(key)}
            style={{ marginTop: 8 }}
          >
            {projects.map((proj) => {
              const projUsers = users.filter((u) => u.project_id === proj.id)
              const filtered = searchQuery
                ? projUsers.filter((u) =>
                    u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    (u.display_name || '').toLowerCase().includes(searchQuery.toLowerCase())
                  )
                : projUsers
              const admins = filtered.filter((u) => u.role === 'project_admin')
              const normals = filtered.filter((u) => u.role !== 'project_admin')
              const sorted = [...admins, ...normals]
              return (
                <Tabs.TabPane key={proj.id} title={`${proj.name} (${projUsers.length})`}>
                  {sorted.length === 0 ? (
                    <Text type="secondary" style={{ display: 'block', padding: '16px 0', textAlign: 'center' }}>
                      {searchQuery ? '无匹配用户' : '暂无用户'}
                    </Text>
                  ) : (
                    sorted.map((u) => <UserRow key={u.id} u={u} agents={agents} editingUserId={editingUserId} setEditingUserId={setEditingUserId} editAgentIds={editAgentIds} setEditAgentIds={setEditAgentIds} savingAgents={savingAgents} saveUserAgents={saveUserAgents} openEditUser={openEditUser} deleteUser={deleteUser} canManageUser={canManageUser(u)} />)
                  )}
                </Tabs.TabPane>
              )
            })}
            <Tabs.TabPane
              key="__global__"
              title={`全局 (${users.filter((u) => !u.project_id).length})`}
            >
              {(() => {
                const globalUsers = users.filter((u) => !u.project_id)
                const filtered = searchQuery
                  ? globalUsers.filter((u) =>
                      u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      (u.display_name || '').toLowerCase().includes(searchQuery.toLowerCase())
                    )
                  : globalUsers
                return filtered.length === 0 ? (
                  <Text type="secondary" style={{ display: 'block', padding: '16px 0', textAlign: 'center' }}>
                    {searchQuery ? '无匹配用户' : '暂无全局用户'}
                  </Text>
                ) : (
                  filtered.map((u) => <UserRow key={u.id} u={u} agents={agents} editingUserId={editingUserId} setEditingUserId={setEditingUserId} editAgentIds={editAgentIds} setEditAgentIds={setEditAgentIds} savingAgents={savingAgents} saveUserAgents={saveUserAgents} openEditUser={openEditUser} deleteUser={deleteUser} canManageUser={canManageUser(u)} />)
                )
              })()}
            </Tabs.TabPane>
          </Tabs>
        ) : (
          (() => {
            const filtered = searchQuery
              ? users.filter((u) =>
                  u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
                  (u.display_name || '').toLowerCase().includes(searchQuery.toLowerCase())
                )
              : users
            const admins = filtered.filter((u) => u.role === 'project_admin')
            const normals = filtered.filter((u) => u.role !== 'project_admin')
            return [...admins, ...normals].map((u) => (
              <UserRow key={u.id} u={u} agents={agents} editingUserId={editingUserId} setEditingUserId={setEditingUserId} editAgentIds={editAgentIds} setEditAgentIds={setEditAgentIds} savingAgents={savingAgents} saveUserAgents={saveUserAgents} openEditUser={openEditUser} deleteUser={deleteUser} canManageUser={canManageUser(u)} />
            ))
          })()
        )}
      </Card>

      {/* External API Keys — super admin only */}
      {isSuperAdmin && (
        <Card
          title={
            <Space>
              <span>🔑</span>
              <span>外部 API Key 管理</span>
              <Tag color="blue" size="small">{apiKeys.length} 个</Tag>
            </Space>
          }
          extra={
            <Button type="primary" size="small" icon={<IconPlus />} onClick={() => setShowAddKey(!showAddKey)}>
              新建 Key
            </Button>
          }
          style={{ marginBottom: 24, marginTop: 24 }}
        >
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 12 }}>
            外部 API Key 用于 AI Agent 等外部服务访问文件系统。每个 Key 关联一个项目和权限范围。
          </Text>

          {showAddKey && (
            <div style={{ padding: 16, marginBottom: 16, background: 'var(--color-fill-2)', borderRadius: 8 }}>
              <Row gutter={12} style={{ marginBottom: 12 }}>
                <Col span={12}>
                  <Input placeholder="Key 名称（如: AI Agent 文件访问）" value={newKeyName} onChange={(v) => setNewKeyName(v)} style={{ background: 'white' }} />
                </Col>
                <Col span={12}>
                  <Select value={newKeyScope} onChange={(v) => setNewKeyScope(v)} style={{ width: '100%' }}>
                    <Option value="shared">共享文件 (shared)</Option>
                    <Option value="all">全部文件 (all)</Option>
                  </Select>
                </Col>
              </Row>
              <Space>
                <Button type="primary" size="small" loading={creatingKey} disabled={!newKeyName.trim()} onClick={createApiKey}>
                  创建
                </Button>
                <Button size="small" onClick={() => setShowAddKey(false)}>取消</Button>
              </Space>
            </div>
          )}

          {apiKeys.length === 0 ? (
            <Text type="secondary" style={{ display: 'block', padding: '16px 0', textAlign: 'center' }}>暂无 API Key</Text>
          ) : (
            apiKeys.map((k) => (
              <div key={k.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--color-border)' }}>
                <div className="flex items-center justify-between">
                  <Space>
                    <div>
                      <Text bold style={{ fontSize: 14 }}>{k.name}</Text>
                      <Tag color={k.scope === 'all' ? 'orange' : 'blue'} size="small" style={{ marginLeft: 8 }}>
                        {k.scope === 'all' ? '全部文件' : '共享文件'}
                      </Tag>
                    </div>
                  </Space>
                  <Space size={4}>
                    <Button type="text" size="mini" icon={<IconCopy />} onClick={() => copyKey(k.apiKey)}>复制</Button>
                    <Button type="text" status="danger" size="mini" icon={<IconDelete />} onClick={() => deleteApiKey(k.id, k.name)}>删除</Button>
                  </Space>
                </div>
                <div style={{ marginTop: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                    {k.apiKey.slice(0, 12)}{'•'.repeat(20)}{k.apiKey.slice(-6)}
                  </Text>
                  <Text type="secondary" style={{ fontSize: 11, marginLeft: 12 }}>
                    创建于 {new Date(k.createdAt).toLocaleDateString()}
                  </Text>
                </div>
              </div>
            ))
          )}
        </Card>
      )}

      {/* Edit user credentials modal */}
      <Modal
        title={`编辑账号 — ${editingUser?.display_name || editingUser?.username}`}
        visible={editUserVisible}
        onOk={saveEditUser}
        onCancel={() => setEditUserVisible(false)}
        okText="保存"
        cancelText="取消"
        confirmLoading={savingUser}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>用户名</Text>
            <Input value={editUserForm.username} onChange={(v) => setEditUserForm(f => ({ ...f, username: v }))} />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>新密码（留空不修改）</Text>
            <Input.Password
              placeholder="留空不修改"
              value={editUserForm.password}
              onChange={(v) => setEditUserForm(f => ({ ...f, password: v }))}
            />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>显示名称</Text>
            <Input value={editUserForm.displayName} onChange={(v) => setEditUserForm(f => ({ ...f, displayName: v }))} />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>部门</Text>
            <Input value={editUserForm.department} onChange={(v) => setEditUserForm(f => ({ ...f, department: v }))} />
          </div>
        </div>
      </Modal>
    </div>
  )
}
