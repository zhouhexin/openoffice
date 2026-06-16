import { useState, useEffect } from 'react'
import { useParams, Link } from 'react-router-dom'
import { Tabs, Card, Tag, Button, Spin, Result, Typography, Empty, Badge, Space } from '@arco-design/web-react'
import { IconLeft } from '@arco-design/web-react/icon'
import { fetchAgentDetail, type AgentDetail } from '../lib/agentApi'
import AgentIcon from '../components/AgentIcon'

const { Title, Text, Paragraph } = Typography
const TabPane = Tabs.TabPane

export default function AgentDetailPage() {
  const { agentId } = useParams<{ agentId: string }>()
  const [agent, setAgent] = useState<AgentDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState('')

  useEffect(() => {
    if (!agentId) return
    loadAgent()
  }, [agentId])

  // Auto-select first available tab when agent loads
  useEffect(() => {
    if (!agent) return
    const hasSkills = agent.skills && agent.skills.length > 0
    const hasMcp = agent.mcpServers && agent.mcpServers.length > 0
    const hasPrompts = agent.prompts && agent.prompts.length > 0
    if (hasSkills) setActiveTab('skills')
    else if (hasMcp) setActiveTab('mcp')
    else if (hasPrompts) setActiveTab('prompts')
    else setActiveTab('')
  }, [agent])

  const loadAgent = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchAgentDetail(Number(agentId))
      setAgent(data)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64"><Spin size={32} tip="加载中..." /></div>
  }

  if (error) {
    return (
      <Result status="warning" title="加载失败" subTitle={error}>
        <Button type="primary" onClick={loadAgent}>重试</Button>
      </Result>
    )
  }

  if (!agent) return null

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 mb-4">
        <Link to="/chat">
          <Button type="text" icon={<IconLeft />} size="small">返回</Button>
        </Link>
        <AgentIcon
          iconText={agent.icon_text}
          iconColor={agent.icon_color}
          iconUrl={agent.icon_url}
          name={agent.name}
          size={40}
          className="rounded-lg"
        />
        <div>
          <Title heading={5} style={{ margin: 0 }}>{agent.name}</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>{agent.description}</Text>
        </div>
      </div>

      {/* Tabs — only show tabs that have data */}
      {activeTab ? (
        <Tabs activeTab={activeTab} onChange={setActiveTab} type="line">
          {agent.skills && agent.skills.length > 0 && (
            <TabPane
              key="skills"
              title={<Badge count={agent.skills.length} dotStyle={{ fontSize: 10 }}>📚 Skills</Badge>}
            >
              <div className="space-y-3 pt-2">
                {agent.skills.map(s => (
                  <Card key={s.id} size="small" hoverable>
                    <Title heading={6} style={{ margin: '0 0 4px' }}>{s.name}</Title>
                    {s.description && <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>{s.description}</Text>}
                    {s.content && <pre style={{ fontSize: 12, background: 'var(--color-fill-2)', padding: 12, borderRadius: 8, overflow: 'auto', maxHeight: 200, whiteSpace: 'pre-wrap', margin: 0 }}>{s.content}</pre>}
                  </Card>
                ))}
              </div>
            </TabPane>
          )}

          {agent.mcpServers && agent.mcpServers.length > 0 && (
            <TabPane
              key="mcp"
              title={<Badge count={agent.mcpServers.length} dotStyle={{ fontSize: 10 }}>🔌 MCP</Badge>}
            >
              <div className="space-y-3 pt-2">
                {agent.mcpServers.map(m => (
                  <Card key={m.id} size="small" hoverable>
                    <Space>
                      <Text bold>{m.name}</Text>
                      <Tag color={m.status ? 'green' : 'gray'} size="small">{m.status ? '启用' : '禁用'}</Tag>
                      <Tag size="small">{m.type}</Tag>
                    </Space>
                    <div style={{ marginTop: 4 }}>
                      <Text type="secondary" style={{ fontSize: 12, fontFamily: 'monospace' }}>{m.url}</Text>
                    </div>
                  </Card>
                ))}
              </div>
            </TabPane>
          )}

          {agent.prompts && agent.prompts.length > 0 && (
            <TabPane
              key="prompts"
              title={<Badge count={agent.prompts.length} dotStyle={{ fontSize: 10 }}>📝 提示词</Badge>}
            >
              <div className="space-y-3 pt-2">
                {agent.prompts.map(p => (
                  <Card key={p.id} size="small" hoverable>
                    <Title heading={6} style={{ margin: '0 0 4px' }}>{p.name}</Title>
                    {p.description && <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>{p.description}</Text>}
                    {p.content && <pre style={{ fontSize: 12, background: 'var(--color-fill-2)', padding: 12, borderRadius: 8, overflow: 'auto', maxHeight: 200, whiteSpace: 'pre-wrap', margin: 0 }}>{p.content}</pre>}
                  </Card>
                ))}
              </div>
            </TabPane>
          )}
        </Tabs>
      ) : (
        <Empty description="该智能体暂无 Skills、MCP 或提示词配置" style={{ marginTop: 40 }} />
      )}
    </div>
  )
}
