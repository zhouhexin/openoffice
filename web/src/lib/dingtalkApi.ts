import { api, BASE } from './api'

/** 钉钉绑定状态 */
export async function getDingTalkStatus(): Promise<{ bound: boolean; unionId: string | null }> {
  return api('/api/dingtalk/auth/status')
}

/** 获取扫码登录配置 */
export async function getDingTalkQrConfig(): Promise<{ appKey: string; corpId: string }> {
  return api('/api/dingtalk/auth/qr-config')
}

/** 用 authCode 绑定钉钉账号 */
export async function bindDingTalk(authCode: string): Promise<{ success: boolean; dingtalk: { unionId: string; nick: string; avatarUrl: string } }> {
  return api('/api/dingtalk/auth/bind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authCode }),
  })
}

/** 钉钉扫码登录（无需 Bearer token） */
export async function loginWithDingTalk(authCode: string): Promise<{ token: string; user: any }> {
  const res = await fetch(`${BASE}/api/dingtalk/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authCode }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '钉钉登录失败')
  return data
}

// ─── 云盘（我的文件） ───

export type DriveSpace = { spaceId: string; spaceName: string; spaceType: string }
export type DriveFile = {
  fileId: string
  fileName: string
  fileType: string
  fileSize?: number
  contentType?: string
  createdTime?: string
  modifiedTime?: string
  creator?: string
}

export async function getDriveSpaces(): Promise<{ spaces: DriveSpace[] }> {
  return api('/api/dingtalk/drive/spaces')
}

export async function getDriveFiles(spaceId: string, parentId = '0', nextToken = ''): Promise<{ files: DriveFile[]; nextToken?: string }> {
  const params = new URLSearchParams({ spaceId, parentId, maxResults: '50' })
  if (nextToken) params.set('nextToken', nextToken)
  return api(`/api/dingtalk/drive/files?${params}`)
}

export async function getDriveFileInfo(spaceId: string, fileId: string): Promise<DriveFile> {
  return api(`/api/dingtalk/drive/file-info?spaceId=${spaceId}&fileId=${fileId}`)
}

export async function getDriveDownloadUrl(spaceId: string, fileId: string): Promise<{ downloadUrl: string }> {
  return api(`/api/dingtalk/drive/download?spaceId=${spaceId}&fileId=${fileId}`)
}

export async function createDriveFolder(spaceId: string, parentId: string, name: string) {
  return api('/api/dingtalk/drive/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, parentId, name }),
  })
}

export async function deleteDriveFile(spaceId: string, fileId: string) {
  return api(`/api/dingtalk/drive/file?spaceId=${spaceId}&fileId=${fileId}`, { method: 'DELETE' })
}

// ─── 知识库（公共文档） ───

export type WikiTeam = {
  id: string
  name: string
  url?: string
  icon?: string
  description?: string
}

export type WikiNode = {
  nodeId: string
  name: string
  type: string
  url?: string
  docId?: string
  hasChildren?: boolean
  createdTime?: string
  modifiedTime?: string
  creator?: { name: string; unionId: string }
}

export async function getWikiTeams(): Promise<any> {
  return api('/api/dingtalk/wiki/teams')
}

export async function getWikiNodes(parentNodeId: string, nextToken = ''): Promise<any> {
  const params = new URLSearchParams({ parentNodeId, maxResults: '50' })
  if (nextToken) params.set('nextToken', nextToken)
  return api(`/api/dingtalk/wiki/nodes?${params}`)
}

export async function getWikiNode(nodeId: string): Promise<WikiNode> {
  return api(`/api/dingtalk/wiki/node?nodeId=${nodeId}`)
}

export async function getWikiNodeContent(nodeId: string): Promise<any> {
  return api(`/api/dingtalk/wiki/node-content?nodeId=${nodeId}`)
}

export async function scanForToken(authCode: string): Promise<any> {
  return api('/api/dingtalk/auth/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authCode }),
  })
}

export async function getTokenStatus(): Promise<any> {
  return api('/api/dingtalk/auth/token-status')
}

export async function getQrConfig(): Promise<any> {
  return api('/api/dingtalk/auth/qr-config')
}

export async function createWikiDoc(workspaceId: string, name: string, parentNodeId?: string, docType = 'alidoc'): Promise<any> {
  return api('/api/dingtalk/wiki/create-doc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspaceId, name, parentNodeId, docType }),
  })
}

// ─── 文档内容 ───

export async function getDocContent(docId: string): Promise<any> {
  return api(`/api/dingtalk/doc/content?docId=${docId}`)
}

export async function updateDocContent(docId: string, content: string): Promise<any> {
  return api('/api/dingtalk/doc/content', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docId, content }),
  })
}

export async function appendDocContent(docId: string, content: string): Promise<any> {
  return api('/api/dingtalk/doc/append', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docId, content }),
  })
}

// ─── AI文档编辑（Document 2.0 API） ───

export async function editDocContent(dentryUuid: string, content: string, sourceFormat = 'markdown'): Promise<any> {
  return api('/api/dingtalk/doc/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dentryUuid, content, sourceFormat }),
  })
}

// ─── 公开链接解析 ───

export async function parseDingTalkLink(url: string): Promise<any> {
  return api('/api/dingtalk/doc/parse-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}
