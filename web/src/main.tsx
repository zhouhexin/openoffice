import React from 'react'
import ReactDOM from 'react-dom/client'
import '@arco-design/web-react/dist/css/arco.css'
import App from './App'
import './index.css'

// React 19 兼容：告诉 Arco Design 使用 createRoot 代替已废弃的 ReactDOM.render
// @ts-ignore — Arco 内部模块无类型声明
import { setCreateRoot } from '@arco-design/web-react/es/_util/react-dom'
setCreateRoot(ReactDOM.createRoot)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
