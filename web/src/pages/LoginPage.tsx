import { useState } from 'react'
import { Form, Input, Button, Select, Message, Card, Typography, Space, Alert } from '@arco-design/web-react'
import { IconUser, IconLock } from '@arco-design/web-react/icon'
import { BASE } from '../lib/api'

const { Title, Text } = Typography
const FormItem = Form.Item
const Option = Select.Option

type Props = {
  onLogin: (token: string, user: any) => void
}

export default function LoginPage({ onLogin }: Props) {
  const [loading, setLoading] = useState(false)
  const [isRegister, setIsRegister] = useState(false)
  const [form] = Form.useForm()

  const handleSubmit = async (values: any) => {
    setLoading(true)

    try {
      const endpoint = isRegister ? `${BASE}/api/auth/register` : `${BASE}/api/auth/login`
      const body: any = { username: String(values.username || '').trim(), password: values.password }
      if (isRegister) {
        body.displayName = values.displayName || values.username
        body.department = values.department
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const data = await res.json()
      if (!res.ok) {
        Message.error(data.message || data.error || '操作失败')
        return
      }

      onLogin(data.token, data.user)
    } catch {
      Message.error('网络连接失败，请检查服务器')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div style={{ width: 400 }}>
        <div className="text-center" style={{ marginBottom: 32 }}>
          <Title heading={2} style={{ marginBottom: 4 }}>OpenOffice</Title>
          <Text type="secondary">AI 协作工作平台</Text>
        </div>

        <Card hoverable style={{ borderRadius: 16 }}>
          <Title heading={5} style={{ marginBottom: 24 }}>
            {isRegister ? '注册账号' : '登录'}
          </Title>

          <Form
            form={form}
            layout="vertical"
            onSubmit={handleSubmit}
            autoComplete="off"
          >
            <FormItem label="用户名" field="username" rules={[{ required: true, message: '请输入用户名' }]}>
              <Input prefix={<IconUser />} placeholder="请输入用户名" size="large" />
            </FormItem>

            <FormItem label="密码" field="password" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password prefix={<IconLock />} placeholder="请输入密码" size="large" />
            </FormItem>

            {isRegister && (
              <>
                <FormItem label="显示名称" field="displayName">
                  <Input placeholder="您的姓名" size="large" />
                </FormItem>
                <FormItem label="部门" field="department">
                  <Select placeholder="请选择部门" size="large" allowClear>
                    <Option value="法务部">法务部</Option>
                    <Option value="财务部">财务部</Option>
                    <Option value="人事部">人事部</Option>
                    <Option value="技术部">技术部</Option>
                    <Option value="市场部">市场部</Option>
                    <Option value="销售部">销售部</Option>
                    <Option value="管理部">管理部</Option>
                  </Select>
                </FormItem>
              </>
            )}

            <FormItem>
              <Button type="primary" htmlType="submit" long size="large" loading={loading}>
                {isRegister ? '注册' : '登录'}
              </Button>
            </FormItem>
          </Form>

          <div className="text-center">
            <Button type="text" onClick={() => { setIsRegister(!isRegister); form.clearFields() }}>
              {isRegister ? '已有账号？去登录' : '没有账号？注册一个'}
            </Button>
          </div>

        </Card>
      </div>
    </div>
  )
}
