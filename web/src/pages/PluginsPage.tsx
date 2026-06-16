import { useState, useEffect } from 'react'
import { Card, Grid, Tag, Typography, Spin, Empty, Modal, Space } from '@arco-design/web-react'
import { api } from '../lib/api'

const { Row, Col } = Grid
const { Title, Text } = Typography

type PluginMeta = {
  id: string
  name: string
  description: string
  commands: { name: string; description: string }[]
  skills: string[]
  enabled: boolean
  readme?: string
}

export default function PluginsPage() {
  const [plugins, setPlugins] = useState<PluginMeta[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedPlugin, setSelectedPlugin] = useState<PluginMeta | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  useEffect(() => {
    loadPlugins()
  }, [])

  const loadPlugins = async () => {
    setLoading(true)
    try {
      const data = await api<{ plugins: PluginMeta[] }>('/api/plugins')
      setPlugins(data.plugins)
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }

  const loadPluginDetail = async (id: string) => {
    setDetailLoading(true)
    try {
      const data = await api<PluginMeta & { readme: string }>(`/api/plugins/${id}`)
      setSelectedPlugin(data)
    } catch {
      // ignore
    } finally {
      setDetailLoading(false)
    }
  }

  const pluginIcons: Record<string, string> = {
    'legal': '⚖️',
    'finance': '💰',
    'customer-support': '🎧',
    'data': '📊',
    'enterprise-search': '🔍',
    'bio-research': '🧬',
    'marketing': '📣',
    'product-management': '📋',
    'productivity': '⚡',
    'sales': '💼',
  }

  return (
    <div className="max-w-4xl mx-auto">
      <Title heading={4} style={{ marginBottom: 4 }}>插件管理</Title>
      <Text type="secondary" style={{ display: 'block', marginBottom: 24 }}>
        管理 AI 工作插件，每个插件提供特定领域的命令和技能。
      </Text>

      {loading ? (
        <div className="flex justify-center py-12"><Spin size={32} tip="加载中..." /></div>
      ) : plugins.length === 0 ? (
        <Card>
          <Empty
            description={
              <div>
                <div>未找到插件</div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  请确认 knowledge-work-plugins 目录中包含有效的插件（含 commands/ 或 skills/ 子目录）
                </Text>
              </div>
            }
          />
        </Card>
      ) : (
        <Row gutter={16}>
          {plugins.map((plugin) => (
            <Col span={12} key={plugin.id} style={{ marginBottom: 16 }}>
              <Card hoverable onClick={() => loadPluginDetail(plugin.id)} style={{ cursor: 'pointer' }}>
                <div className="flex items-start gap-3">
                  <span style={{ fontSize: 28 }}>{pluginIcons[plugin.id] || '🔌'}</span>
                  <div className="flex-1 min-w-0">
                    <Title heading={6} style={{ margin: 0 }}>{plugin.name}</Title>
                    <Text type="secondary" style={{ fontSize: 12, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {plugin.description}
                    </Text>
                    <Space wrap size={4} style={{ marginTop: 8 }}>
                      {plugin.commands.slice(0, 3).map((cmd) => (
                        <Tag key={cmd.name} color="arcoblue" size="small">/{cmd.name}</Tag>
                      ))}
                      {plugin.commands.length > 3 && (
                        <Tag size="small" color="gray">+{plugin.commands.length - 3}</Tag>
                      )}
                    </Space>
                  </div>
                </div>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      {/* Plugin Detail Modal */}
      <Modal
        visible={!!selectedPlugin}
        onCancel={() => setSelectedPlugin(null)}
        title={null}
        footer={null}
        style={{ width: 640 }}
        unmountOnExit
      >
        {detailLoading ? (
          <div className="flex justify-center py-12"><Spin size={32} /></div>
        ) : selectedPlugin ? (
          <>
            <div className="flex items-center gap-3 mb-4">
              <span style={{ fontSize: 32 }}>{pluginIcons[selectedPlugin.id] || '🔌'}</span>
              <div>
                <Title heading={5} style={{ margin: 0 }}>{selectedPlugin.name}</Title>
                <Text type="secondary">{selectedPlugin.description}</Text>
              </div>
            </div>

            {selectedPlugin.commands.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <Title heading={6}>可用命令</Title>
                <div className="space-y-1">
                  {selectedPlugin.commands.map((cmd) => (
                    <div key={cmd.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--color-fill-2)', borderRadius: 8 }}>
                      <Tag color="arcoblue">/{cmd.name}</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>{cmd.description}</Text>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedPlugin.skills.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <Title heading={6}>技能</Title>
                <Space wrap size={4}>
                  {selectedPlugin.skills.map((s) => (
                    <Tag key={s} color="green" size="small">{s}</Tag>
                  ))}
                </Space>
              </div>
            )}

            {selectedPlugin.readme && (
              <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 16, marginTop: 16 }}>
                <Title heading={6}>说明文档</Title>
                <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', background: 'var(--color-fill-2)', padding: 12, borderRadius: 8, maxHeight: 240, overflow: 'auto', margin: 0 }}>
                  {selectedPlugin.readme}
                </pre>
              </div>
            )}
          </>
        ) : null}
      </Modal>
    </div>
  )
}
