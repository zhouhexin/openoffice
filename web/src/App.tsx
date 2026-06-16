import React, { useState, useEffect, Component } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import LoginPage from './pages/LoginPage'
import MainLayout from './pages/MainLayout'

class RootErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message || '未知错误' }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 32 }}>⚠️</div>
          <div style={{ fontSize: 16, color: '#333' }}>应用发生错误，请刷新页面重试</div>
          <div style={{ fontSize: 12, color: '#999' }}>{this.state.error}</div>
          <button onClick={() => window.location.reload()} style={{ padding: '8px 20px', background: '#165dff', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>刷新页面</button>
        </div>
      )
    }
    return this.props.children
  }
}

function App() {
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'))

  const handleLogin = (newToken: string, user: any) => {
    // Clear layout cache from previous user to avoid stale file references
    localStorage.removeItem('layout_selectedFile')
    localStorage.removeItem('layout_paneSizes')
    localStorage.removeItem('lf_selectedFile')
    localStorage.removeItem('lf_paneSizes')
    localStorage.removeItem('oo_conversations')
    localStorage.removeItem('oo_active_agent_id')
    localStorage.setItem('token', newToken)
    localStorage.setItem('user', JSON.stringify(user))
    setToken(newToken)
  }

  const handleLogout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    localStorage.removeItem('layout_selectedFile')
    localStorage.removeItem('layout_paneSizes')
    localStorage.removeItem('lf_selectedFile')
    localStorage.removeItem('lf_paneSizes')
    localStorage.removeItem('oo_conversations')
    localStorage.removeItem('oo_active_agent_id')
    setToken(null)
  }

  useEffect(() => {
    const onAuthLogout = () => handleLogout()
    window.addEventListener('auth:logout', onAuthLogout)
    return () => window.removeEventListener('auth:logout', onAuthLogout)
  }, [])

  return (
    <RootErrorBoundary>
    <BrowserRouter basename="/openoffice">
      <Routes>
        <Route
          path="/login"
          element={
            token ? <Navigate to="/" replace /> : <LoginPage onLogin={handleLogin} />
          }
        />
        <Route
          path="/*"
          element={
            token ? <MainLayout onLogout={handleLogout} /> : <Navigate to="/login" replace />
          }
        />
      </Routes>
    </BrowserRouter>
    </RootErrorBoundary>
  )
}

export default App
