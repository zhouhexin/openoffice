import { useState, useEffect, useCallback } from 'react'
import { api } from '../lib/api'
import { getDingTalkStatus, getQrConfig, getTokenStatus } from '../lib/dingtalkApi'

type Employee = {
  userId: string
  unionId: string
  name: string
  title: string
  avatar: string
}

type Props = {
  onStatusChange?: (bound: boolean) => void
}

export default function DingTalkBind({ onStatusChange }: Props) {
  const [bound, setBound] = useState(false)
  const [boundName, setBoundName] = useState('')
  const [unionId, setUnionId] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [tokenInfo, setTokenInfo] = useState<{ hasToken: boolean; expired: boolean | null } | null>(null)

  // 员工列表（备选方案）
  const [showEmployeeList, setShowEmployeeList] = useState(false)
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loadingEmployees, setLoadingEmployees] = useState(false)
  const [searchText, setSearchText] = useState('')

  useEffect(() => {
    loadStatus()
  }, [])

  const loadStatus = async () => {
    try {
      const s = await getDingTalkStatus()
      setBound(s.bound)
      setUnionId(s.unionId || '')
      if (s.bound) {
        // 检查token状态
        try {
          const ts = await getTokenStatus()
          setTokenInfo(ts)
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  const loadEmployees = async () => {
    setLoadingEmployees(true)
    try {
      const res: any = await api('/api/dingtalk/auth/employees')
      setEmployees(res.employees || [])
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoadingEmployees(false)
    }
  }

  // 检测OAuth完成（从钉钉跳转回来后）
  useEffect(() => {
    const raw = localStorage.getItem('dingtalk_oauth_done')
    if (raw) {
      localStorage.removeItem('dingtalk_oauth_done')
      try {
        const result = JSON.parse(raw)
        if (result.success) {
          setSuccess('钉钉授权成功！')
          loadStatus() // 重新加载绑定状态
        } else {
          setError('钉钉授权失败: ' + (result.error || '未知错误'))
        }
      } catch { /* ignore */ }
    }
  }, [])

  // 全页面跳转到钉钉OAuth（避免弹窗QR码失效问题）
  const handleOAuthRedirect = useCallback(async (state: string) => {
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const config = await getQrConfig()
      const redirectUri = `${window.location.origin}/api/dingtalk/auth/callback`
      const params = new URLSearchParams({
        client_id: config.appKey,
        response_type: 'code',
        scope: 'openid',
        redirect_uri: redirectUri,
        prompt: 'consent',
        state: state,
      })
      // 全页面跳转到钉钉登录页
      window.location.href = `https://login.dingtalk.com/oauth2/auth?${params.toString()}`
    } catch (err: any) {
      setError('获取扫码配置失败: ' + (err.message || ''))
      setLoading(false)
    }
  }, [])

  // OAuth扫码绑定（主要方式）——获取用户token
  const handleOAuthBind = useCallback(() => {
    handleOAuthRedirect('bind')
  }, [handleOAuthRedirect])

  // 刷新token（已绑定用户重新扫码）
  const handleRefreshToken = useCallback(() => {
    handleOAuthRedirect('refresh')
  }, [handleOAuthRedirect])

  // 员工列表直接绑定（备选，不获取token）
  const handleDirectBind = async (emp: Employee) => {
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      await api('/api/dingtalk/auth/bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unionId: emp.unionId, name: emp.name }),
      })
      setBound(true)
      setUnionId(emp.unionId)
      setBoundName(emp.name)
      setSuccess(`已绑定为 ${emp.name}（未获取用户Token，部分功能受限）`)
      setTokenInfo({ hasToken: false, expired: null })
      setShowEmployeeList(false)
      onStatusChange?.(true)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleUnbind = async () => {
    if (!confirm('确定解除钉钉绑定？解绑后将无法访问钉钉云盘和知识库。')) return
    setLoading(true)
    try {
      await api('/api/dingtalk/auth/unbind', { method: 'POST' })
      setBound(false)
      setUnionId('')
      setBoundName('')
      setSuccess('')
      setTokenInfo(null)
      onStatusChange?.(false)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const filtered = searchText
    ? employees.filter(e => e.name.includes(searchText) || e.title.includes(searchText))
    : employees

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <h3 className="font-semibold text-gray-800 mb-3">🔗 钉钉账号绑定</h3>

      {bound ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <span className="text-green-600 text-sm font-medium">✅ 已绑定</span>
            {boundName && <span className="text-sm text-gray-600">{boundName}</span>}
            <span className="text-xs text-gray-400 font-mono">{unionId?.slice(0, 12)}...</span>
          </div>

          {/* Token状态 */}
          {tokenInfo && (
            <div className={`text-xs px-2.5 py-1.5 rounded-lg ${
              tokenInfo.hasToken && !tokenInfo.expired 
                ? 'bg-green-50 text-green-700' 
                : 'bg-amber-50 text-amber-700'
            }`}>
              {tokenInfo.hasToken && !tokenInfo.expired 
                ? '🔑 用户Token有效 — 使用个人权限访问钉钉文件'
                : tokenInfo.hasToken && tokenInfo.expired
                ? '⚠️ 用户Token已过期 — 请重新扫码授权'
                : '⚠️ 未获取用户Token — 当前使用应用权限（部分文件可能无法访问）'
              }
            </div>
          )}

          <div className="flex gap-2 flex-wrap">
            {(!tokenInfo?.hasToken || tokenInfo?.expired) && (
              <button
                onClick={handleRefreshToken}
                disabled={loading}
                className="px-3 py-1.5 text-sm bg-blue-600 text-white hover:bg-blue-700 rounded-lg transition disabled:opacity-50"
              >
                {loading ? '扫码中...' : '🔑 扫码授权'}
              </button>
            )}
            <button
              onClick={handleOAuthBind}
              disabled={loading}
              className="px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition disabled:opacity-50"
            >
              换绑其他账号
            </button>
            <button
              onClick={handleUnbind}
              disabled={loading}
              className="px-3 py-1.5 text-sm text-red-500 hover:bg-red-50 rounded-lg transition disabled:opacity-50"
            >
              解除绑定
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-gray-500">绑定钉钉账号后，可以用你的个人权限访问钉钉云盘和知识库文件</p>

          {/* 主要方式：OAuth扫码绑定 */}
          <button
            onClick={handleOAuthBind}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition disabled:opacity-50 shadow-sm"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" /><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5z" /></svg>
            {loading ? '正在扫码...' : '钉钉扫码绑定（推荐）'}
          </button>
          <p className="text-xs text-gray-400 text-center">扫码绑定会获取你的个人授权Token，使用你的权限访问文件</p>

          {/* 备选方式：员工列表 */}
          <div className="border-t border-gray-100 pt-3">
            <button
              onClick={() => {
                setShowEmployeeList(!showEmployeeList)
                if (!showEmployeeList && employees.length === 0) loadEmployees()
              }}
              className="text-sm text-blue-500 hover:text-blue-700 hover:underline transition"
            >
              {showEmployeeList ? '收起' : '▸ 从员工列表选择（不获取Token，功能受限）'}
            </button>

            {showEmployeeList && (
              <div className="mt-2 space-y-2">
                {loadingEmployees ? (
                  <div className="text-sm text-gray-400 py-3 text-center">加载企业通讯录...</div>
                ) : employees.length === 0 ? (
                  <div className="text-sm text-gray-400 py-3 text-center">
                    未获取到员工列表
                    <button onClick={loadEmployees} className="ml-2 text-blue-500 hover:underline">重试</button>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      placeholder="搜索姓名或职位..."
                      value={searchText}
                      onChange={e => setSearchText(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="max-h-48 overflow-y-auto border border-gray-100 rounded-lg divide-y divide-gray-50">
                      {filtered.map(emp => (
                        <button
                          key={emp.userId}
                          onClick={() => handleDirectBind(emp)}
                          disabled={loading}
                          className="w-full flex items-center gap-3 px-3 py-2 hover:bg-blue-50 transition text-left disabled:opacity-50"
                        >
                          <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-xs font-medium shrink-0">
                            {emp.avatar ? (
                              <img src={emp.avatar} className="w-7 h-7 rounded-full" alt="" />
                            ) : (
                              emp.name.slice(-2)
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm text-gray-800">{emp.name}</div>
                            {emp.title && <div className="text-xs text-gray-400">{emp.title}</div>}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
      {success && <p className="text-sm text-green-600 mt-2">{success}</p>}
    </div>
  )
}
