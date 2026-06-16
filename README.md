# OpenOffice - AI 协作办公平台

OpenOffice 是一个面向企业办公场景的 AI 协作平台。当前代码形态以 **文件管理、AI 助手、知识库、智能体接入、项目/用户管理** 为主，技术栈是 React 前端、NestJS 后端、Prisma/MySQL、腾讯 COS 和外部 LLM/Agent 平台。

> 注意：当前实际代码已经迁移到 `server-nest/`。根目录 `package.json` 里的 workspace 和脚本仍指向旧的 `server/` 目录，直接执行根目录 `npm run dev` 可能不可用。启动时请优先使用下面的“当前启动方式”。

## 架构概览

```text
用户浏览器
  |
  | HTTP / SSE / Vite dev proxy
  v
web/ React + Vite
  |
  | /api/*
  v
server-nest/ NestJS API 服务 (默认 18791)
  |
  +-- MySQL + Prisma
  |     用户、会话、项目、系统配置、Agent 元数据、聊天记录、知识库页面
  |
  +-- 腾讯 COS
  |     个人文件、共享文件、知识库原始资料
  |
  +-- 外部 OpenAI-compatible LLM
  |     通用 AI 对话、文件生成、知识库学习/问答
  |
  +-- 外部 Agent 平台
  |     智能体列表、智能体对话、技能/MCP/Prompt 代理
  |
  +-- OnlyOffice Document Server
        Office 文件预览/编辑相关能力
```

## 主要目录

```text
openoffice/
├── server-nest/                 # 当前后端，NestJS + Prisma + MySQL
│   ├── src/
│   │   ├── main.ts              # 服务入口，默认监听 18791
│   │   ├── app.module.ts        # Nest 根模块
│   │   ├── auth/                # 登录、注册、JWT、默认管理员
│   │   ├── admin/               # 用户、项目、配置、Agent 管理
│   │   ├── files/               # 文件接口，含 legacy COS 文件接口
│   │   ├── cos/                 # 腾讯 COS 封装
│   │   ├── ai/                  # 通用 LLM 对接
│   │   ├── agent-proxy/         # 外部 Agent 平台代理
│   │   ├── wiki/                # 知识库核心
│   │   ├── memory/              # 用户记忆
│   │   ├── chat/                # 聊天记录
│   │   ├── pdf/                 # PDF 抽取/生成
│   │   └── dingtalk/            # 钉钉登录/绑定基础能力
│   └── prisma/schema.prisma     # MySQL 数据模型
│
├── web/                         # 当前前端，React + Vite + Arco Design
│   ├── src/App.tsx              # 登录态和根路由
│   ├── src/pages/MainLayout.tsx # 主工作台布局
│   ├── src/pages/AiChatPage.tsx # AI 助手
│   ├── src/pages/LocalFilesPage.tsx
│   └── src/pages/wiki/          # 知识库浏览、问答、图谱、配置、审计
│
├── skills/                      # AI 办公文档处理 Skills
│   ├── document-editing/        # Word 编辑
│   ├── spreadsheet-editing/     # Excel 编辑
│   ├── presentation-editing/    # PPT 编辑
│   ├── pdf-processing/          # PDF 处理
│   ├── file-analysis/           # 通用文件分析
│   ├── doc-coauthoring/         # 协作文档写作
│   └── office-toolkit/          # LibreOffice / OOXML 底层工具
│
├── storage/                     # 本地临时目录，主要用于上传缓存/临时文件
└── docker-compose.onlyoffice.yml# OnlyOffice Document Server
```

## 端口

| 服务 | 默认端口 | 说明 |
| --- | ---: | --- |
| NestJS API | 18791 | `server-nest/src/main.ts`，可用 `OPENOFFICE_PORT` 覆盖 |
| Vite Web Dev | 5716 | `web/vite.config.ts` |
| OnlyOffice | 18790 | `docker-compose.onlyoffice.yml` 映射到容器 80 |
| 外部 Agent 平台 | 配置项 | 通过 `AGENT_API_URL` 或管理后台配置 |
| 外部 LLM API | 配置项 | 通过 `AI_API_URL` / `AI_API_KEY` / `AI_MODEL` 或 Wiki LLM Preset 配置 |

## 当前启动方式

### 1. 后端

```bash
cd server-nest
npm install
npm run prisma:generate
npm run dev
```

后端默认监听：

```text
http://127.0.0.1:18791
```

### 2. 前端

```bash
cd web
npm install
npm run dev
```

前端默认监听：

```text
http://127.0.0.1:5716/openoffice/
```

Vite 会把 `/api` 代理到 `http://127.0.0.1:18791`。

### 3. OnlyOffice

```bash
docker compose -f docker-compose.onlyoffice.yml up -d
```

OnlyOffice 默认访问：

```text
http://127.0.0.1:18790
```

## 环境变量

后端主要依赖以下配置：

| 变量 | 用途 |
| --- | --- |
| `DATABASE_URL` | Prisma 连接 MySQL |
| `JWT_SECRET` | JWT 签名密钥 |
| `OPENOFFICE_PORT` | 后端监听端口，默认 `18791` |
| `COS_BUCKET` | 腾讯 COS bucket |
| `COS_REGION` | 腾讯 COS region，默认 `ap-beijing` |
| `COS_SECRET_ID` | 腾讯云 SecretId |
| `COS_SECRET_KEY` | 腾讯云 SecretKey |
| `COS_UPLOAD_DIR` | COS 根目录，默认 `OpenOffice` |
| `AI_API_URL` | 通用 LLM API 地址 |
| `AI_API_KEY` | 通用 LLM API Key |
| `AI_MODEL` | 通用 LLM 模型名 |
| `AGENT_API_URL` | 外部 Agent 平台地址 |
| `AGENT_API_KEY` | 外部 Agent 平台 API Key |

## 核心业务模块

### 认证与权限

- `AuthModule` 负责登录、注册、资料更新、修改密码、登出。
- 登录成功后前端把 `token` 和 `user` 存到 `localStorage`。
- 后端大部分新接口使用 `JwtAuthGuard` 从 `Authorization: Bearer <token>` 解析用户。
- 默认管理员账号会在后端启动时自动创建：`admin / admin123`。

### 文件系统

- 前端文件页面主要调用 `/api/files/*` legacy 接口。
- 真实文件存储在腾讯 COS，不再是 README 旧版描述的本地 `storage/users` 和 `storage/shared`。
- COS 路径按项目和空间隔离：
  - 个人空间：`OpenOffice/{projectId}/users/{userId}/...`
  - 共享空间：`OpenOffice/{projectId}/shared/...`
- 后端仍保留 `storage/` 作为上传临时文件目录。

### AI 助手

- `AiModule` 提供通用 LLM 能力，接口风格接近 OpenAI `/chat/completions`。
- `AgentProxyModule` 代理外部 Agent 平台的 `/open/v1/*` 接口。
- 发起 Agent 对话时，后端会把以下上下文拼到用户消息中：
  - 用户记忆
  - 当前打开文件内容
  - 文件编辑/文件生成系统提示
  - 按文件类型加载的 `skills/*/SKILL.md`

### Office/PDF Skills

`skills/` 目录是给 AI 使用的文档处理能力说明，不是普通页面插件。它告诉模型在 Word、Excel、PPT、PDF 场景下如何分析文件、生成文件、输出结构化编辑指令。

常见输出包括：

```text
file-edit      # 修改当前文件
file-generate  # 生成 docx/xlsx/pptx 等新文件
```

### 知识库

`WikiModule` 是项目里最重的业务模块，包含：

- 原始资料读取：从 COS 读取用户或项目文件。
- 知识学习：调用 LLM 把 Word/Excel/PDF/PPT 等拆成结构化 Markdown Wiki 页面。
- 页面存储：写入 `WikiPage` 表。
- 知识图谱：解析 `[[wikilink]]` 构建节点和边。
- 知识问答：严格基于 Wiki 页面回答问题。
- 搜索索引：`WikiSearchIndexService` 维护搜索能力。
- 质量评分：`WikiScoringService` 评估页面质量。
- 审计反馈：用户可以对页面或问答创建反馈，AI 可以生成/应用修复。
- 学习任务：`WikiIngestTask` 支持长任务、暂停、恢复。
- 文件监听：`WikiWatchService` 可检测源文件变化并触发重学。

### 管理后台

`AdminModule` 提供：

- 用户管理
- 项目管理
- 激活项目配置
- Agent API 配置和连通性检测
- Agent 同步
- 外部 API Key 管理
- ASR 配置
- 系统设置读写

## 数据模型概览

主要模型在 `server-nest/prisma/schema.prisma`：

| 类型 | 模型 |
| --- | --- |
| 用户与会话 | `User`, `Session` |
| 项目与配置 | `Project`, `SystemSetting`, `ExternalApiKey` |
| 聊天与记忆 | `ChatHistory`, `UserMemory`, `UserAnalysis` |
| Agent | `Agent`, `UserAgent`, `AgentSkill`, `AgentMcpServer`, `AgentPrompt` |
| 文件 | `CosFile`, `LocalFile` |
| 知识库 | `WikiPage`, `WikiAudit`, `WikiLog`, `WikiChatMessage`, `WikiLlmConfig`, `WikiSkill`, `WikiPrompt`, `WikiIngestTask` |

## 前端页面

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/login` | `LoginPage` | 登录 |
| `/` | `LocalFilesPage` | 我的文件 |
| `/shared` | `LocalFilesPage` | 公用文件 |
| `/chat` | `AiChatPage` | AI 助手，集成文件树、预览、Agent 对话、文件生成/编辑 |
| `/wiki` | `WikiPage` | 知识库浏览、图谱、问答、审计、设置 |
| `/admin` | `AdminPage` | 系统管理 |
| `/projects` | `ProjectManagementPage` | 项目管理 |
| `/ai-config` | `AiConfigPage` | AI 配置 |
| `/wiki-skills` | `WikiSkillPage` | 知识库 Skill 管理 |
| `/agent/:agentId` | `AgentDetailPage` | Agent 详情 |

## 已知注意事项

- 根目录 `package.json` 仍指向旧 `server/`，和当前 `server-nest/` 不一致。
- README 旧版提到的 `plugins/`、`knowledge-work-plugins/`、Hono 后端在当前目录中不是主线代码。
- `JwtAuthGuard` 当前只校验 JWT 签名，不检查 `Session` 表；登出删除 session 后，旧 token 仍可能在过期前通过签名校验。
- `User.passwordPlain` 当前会保存明文密码，应尽快移除或迁移。
- 前端 `dingtalkApi.ts` 中引用了较多钉钉 Drive/Wiki/Doc API，但当前后端只实现了基础 `api/dingtalk` 登录/绑定相关接口。
