import { useState, useEffect, useCallback } from 'react'
import { Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom'
import { Layout, Menu, Input, Button, Avatar, Tag, Divider, Typography, Dropdown } from '@arco-design/web-react'
import { IconMenuFold, IconMenuUnfold, IconMessage, IconFolder, IconSettings, IconRobot, IconSearch, IconPoweroff, IconShareInternal, IconBook } from '@arco-design/web-react/icon'
import FileBrowser from './FileBrowser'
import LocalFilesPage from './LocalFilesPage'
import AiChatPage from './AiChatPage'
import PluginsPage from './PluginsPage'
import AdminPage from './AdminPage'
import ProjectManagementPage from './ProjectManagementPage'
import WikiPage from './wiki/WikiPage'
import AgentDetailPage from './AgentDetailPage'
import AiConfigPage from './AiConfigPage'
import WikiSkillPage from './wiki/WikiSkillPage'
import { checkAgentConnection, fetchAgents, type AgentInfo } from '../lib/agentApi'
import { api } from '../lib/api'
import AgentIcon from '../components/AgentIcon'
import IngestModal from './wiki/IngestModal'

const { Sider, Header, Content } = Layout
const { Text } = Typography

type Props = {
  onLogout: () => void
}

const coreNavItems = [
  { icon: <IconMessage />, label: 'AI 助手', path: '/chat' },
  { icon: <IconFolder />, label: '我的文件', path: '/' },
  { icon: <IconShareInternal />, label: '公用文件', path: '/shared' },
  { icon: <IconBook />, label: '知识库', path: '/wiki' },
] as const

export default function MainLayout({ onLogout }: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    const saved = localStorage.getItem('layout_sidebarOpen')
    return saved !== null ? saved === 'true' : true
  })
  const location = useLocation()
  const navigate = useNavigate()
  const user = JSON.parse(localStorage.getItem('user') || '{}')
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [agentApiConnected, setAgentApiConnected] = useState(false)
  const [activeProjectName, setActiveProjectName] = useState('')
  const [ingestVisible, setIngestVisible] = useState(false)
  const [ingestScope, setIngestScope] = useState('user')

  const loadAgents = useCallback(async () => {
    try {
      const list = await fetchAgents()
      setAgents(list ?? [])
      setAgentApiConnected(true)
    } catch {
      setAgentApiConnected(false)
      setAgents([])
    }
  }, [])

  const loadActiveProjectName = useCallback(async () => {
    if (user.role !== 'admin') return
    try {
      const data = await api<{ projectId: string; project: { name: string } | null }>('/api/admin/active-project')
      setActiveProjectName(data.project?.name || '')
    } catch { /* ignore */ }
  }, [user.role])

  useEffect(() => {
    loadAgents()
    loadActiveProjectName()
  }, [loadAgents, loadActiveProjectName])

  useEffect(() => {
    const handleIngestOpen = (e: Event) => {
      const { scope } = (e as CustomEvent).detail
      setIngestScope(scope || 'user')
      setIngestVisible(true)
    }
    window.addEventListener('ingest:open', handleIngestOpen)
    return () => window.removeEventListener('ingest:open', handleIngestOpen)
  }, [])

  // Re-check agents when navigating away from admin/projects (settings may have changed)
  useEffect(() => {
    if (!location.pathname.startsWith('/admin') && !location.pathname.startsWith('/projects')) {
      loadAgents()
    }
  }, [location.pathname, loadAgents])

  const getSelectedKey = () => {
    if (location.pathname === '/') return '/'
    if (location.pathname.startsWith('/shared')) return '/shared'
    if (location.pathname.startsWith('/wiki')) return '/wiki'
    if (location.pathname.startsWith('/chat')) return '/chat'
    if (location.pathname.startsWith('/ai-config')) return '/ai-config'
    if (location.pathname.startsWith('/wiki-skills')) return '/wiki-skills'
    if (location.pathname.startsWith('/admin')) return '/admin'
    if (location.pathname.startsWith('/projects')) return '/projects'
    const agentMatch = location.pathname.match(/^\/agent\/(\d+)/)
    if (agentMatch) return `/agent/${agentMatch[1]}`
    return location.pathname
  }

  return (
    <Layout className="h-screen">
      {/* Top Bar */}
      <Header
        className="flex items-center justify-between shrink-0"
        style={{ height: 56, padding: '0 16px', borderBottom: '1px solid var(--color-border)', background: 'var(--color-bg-2)' }}
      >
        <div className="flex items-center gap-3">
          <Button
            type="text"
            icon={sidebarOpen ? <IconMenuFold /> : <IconMenuUnfold />}
            onClick={() => { const next = !sidebarOpen; setSidebarOpen(next); localStorage.setItem('layout_sidebarOpen', String(next)) }}
          />
          <Link to="/" style={{ textDecoration: 'none' }}>
            <Text bold style={{ fontSize: 18 }}>OpenOffice</Text>
          </Link>
        </div>

        <div className="flex-1 max-w-md mx-4">
          <Input.Search placeholder="搜索文件、命令..." allowClear prefix={<IconSearch />} />
        </div>

        <div className="flex items-center gap-3">
          <Text type="secondary" style={{ fontSize: 13 }}>{user.displayName || user.username}</Text>
          <Tag color="gray" size="small">{user.department || user.role}</Tag>
          <Button type="text" status="danger" icon={<IconPoweroff />} onClick={onLogout} size="small">
            退出
          </Button>
        </div>
      </Header>

      <Layout style={{ flex: 1, overflow: 'hidden' }}>
        {/* Sidebar */}
        {sidebarOpen && (
          <Sider
            width={220}
            style={{ borderRight: '1px solid var(--color-border)', background: 'var(--color-bg-2)' }}
          >
            <div className="flex flex-col h-full">
              <Menu
                selectedKeys={[getSelectedKey()]}
                style={{ flex: 1 }}
                onClickMenuItem={(key) => { /* handled by Link */ }}
              >
                {coreNavItems.map((item) => (
                  <Menu.Item key={item.path as string}>
                    <Link to={item.path as string} className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                      {item.icon}
                      <span>{item.label}</span>
                    </Link>
                  </Menu.Item>
                ))}

                {agents.length > 0 && (
                  <Menu.ItemGroup title="智能体">
                    {agents.map(agent => (
                      <Menu.Item key={`/agent/${agent.id}`}>
                        <Link to={`/agent/${agent.id}`} className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                          <AgentIcon
                            iconText={agent.icon_text}
                            iconColor={agent.icon_color}
                            iconUrl={agent.icon_url}
                            name={agent.name}
                            size={20}
                          />
                          <span className="truncate">{agent.name}</span>
                        </Link>
                      </Menu.Item>
                    ))}
                  </Menu.ItemGroup>
                )}

                {(user.role === 'admin' || user.role === 'project_admin') && (
                  <Menu.ItemGroup title="管理">
                    <Menu.Item key="/admin">
                      <Link to="/admin" className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <IconSettings />
                        <span>系统管理</span>
                      </Link>
                    </Menu.Item>
                    <Menu.Item key="/ai-config">
                      <Link to="/ai-config" className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <IconRobot />
                        <span>AI 配置</span>
                      </Link>
                    </Menu.Item>
                    <Menu.Item key="/wiki-skills">
                      <Link to="/wiki-skills" className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <IconBook />
                        <span>知识库 Skill</span>
                      </Link>
                    </Menu.Item>
                    {user.role === 'admin' && (
                      <Menu.Item key="/projects">
                        <Link to="/projects" className="flex items-center gap-2" style={{ textDecoration: 'none', color: 'inherit' }}>
                          <IconRobot />
                          <span>项目管理</span>
                        </Link>
                      </Menu.Item>
                    )}
                  </Menu.ItemGroup>
                )}
              </Menu>

              <div style={{ padding: '8px 16px', borderTop: '1px solid var(--color-border)' }}>
                {agentApiConnected
                  ? <Text style={{ fontSize: 11, color: 'rgb(var(--green-6))' }}>✓ Agent API 已连接</Text>
                  : <Text type="secondary" style={{ fontSize: 11 }}>Agent API 未连接</Text>
                }
                {user.role === 'admin' && activeProjectName && (
                  <div><Text style={{ fontSize: 11, color: 'rgb(var(--primary-6))' }}>📁 {activeProjectName}</Text></div>
                )}
              </div>
            </div>
          </Sider>
        )}

        {/* Main Content */}
        <Content className={`${location.pathname === '/' || location.pathname.startsWith('/chat') || location.pathname.startsWith('/shared') || location.pathname === '/wiki' ? 'overflow-hidden p-0' : 'overflow-auto p-6'}`} style={{ background: 'var(--color-fill-1)', flex: 1, minHeight: 0 }}>
          <Routes>
            <Route path="/" element={<LocalFilesPage />} />
            <Route path="/shared" element={<LocalFilesPage defaultSpace="shared" />} />
            <Route path="/wiki" element={<WikiPage />} />
            <Route path="/local" element={<FileBrowser space="personal" title="本地文件" />} />
            <Route path="/local-shared" element={<FileBrowser space="shared" title="本地共享" />} />
            <Route path="/chat" element={<AiChatPage />} />
            <Route path="/plugins" element={<PluginsPage />} />
            <Route path="/ai-config" element={<AiConfigPage />} />
            <Route path="/wiki-skills" element={<WikiSkillPage />} />
            <Route path="/admin" element={<AdminPage onAgentConfigChanged={loadAgents} currentUser={{ role: user.role, projectId: user.projectId || '' }} />} />
            <Route path="/projects" element={<ProjectManagementPage onProjectActivated={() => { loadAgents(); loadActiveProjectName() }} />} />
            <Route path="/agent/:agentId" element={<AgentDetailPage />} />
            <Route path="*" element={<FileBrowser space="personal" title="我的文件" />} />
          </Routes>
        </Content>
      </Layout>

      <IngestModal
        visible={ingestVisible}
        scope={ingestScope}
        onClose={() => setIngestVisible(false)}
        onComplete={(detail) => {
          window.dispatchEvent(new CustomEvent('ingest:complete', { detail }))
        }}
        onRestore={() => {
          if (!location.pathname.startsWith('/wiki')) {
            navigate('/wiki')
          }
          setIngestVisible(true)
        }}
      />
    </Layout>
  )
}

