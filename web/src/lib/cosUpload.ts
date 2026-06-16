import { apiUploadWithProgress, apiUpload, BASE } from './api'

export type CosUploadResult = {
  id: string
  name: string
  size: number
  url: string
  cosKey: string
  mimeType: string
  etag: string
}

export type CosFileRecord = {
  id: string
  user_id: string
  file_name: string
  file_size: number
  file_type: string
  cos_url: string
  space: string
  mime_type: string
  created_at: string
}

/**
 * 上传文件到 COS（通过服务端代理）
 * @param file 要上传的文件
 * @param options 上传选项
 * @returns COS 上传结果，包含 url
 */
export async function cosUpload(
  file: File,
  options?: {
    type?: string
    space?: 'personal' | 'shared'
  },
): Promise<CosUploadResult> {
  const fd = new FormData()
  fd.append('file', file)
  if (options?.type) fd.append('type', options.type)
  if (options?.space) fd.append('space', options.space)

  return apiUpload<CosUploadResult>('/api/cos/upload', fd)
}

/**
 * 上传文件到 COS（带进度回调）
 * @param file 要上传的文件
 * @param onProgress 进度回调 (0-100)
 * @param options 上传选项
 * @returns { promise, abort }
 */
export function cosUploadWithProgress(
  file: File,
  onProgress: (percent: number) => void,
  options?: {
    type?: string
    space?: 'personal' | 'shared'
  },
): { promise: Promise<CosUploadResult>; abort: () => void } {
  const fd = new FormData()
  fd.append('file', file)
  if (options?.type) fd.append('type', options.type)
  if (options?.space) fd.append('space', options.space)

  return apiUploadWithProgress<CosUploadResult>('/api/cos/upload', fd, onProgress)
}

/**
 * 获取 COS 文件列表
 */
export async function cosFileList(options?: {
  space?: string
  type?: string
  page?: number
  pageSize?: number
}): Promise<{ files: CosFileRecord[]; total: number; page: number; pageSize: number }> {
  const params = new URLSearchParams()
  if (options?.space) params.set('space', options.space)
  if (options?.type) params.set('type', options.type)
  if (options?.page) params.set('page', String(options.page))
  if (options?.pageSize) params.set('pageSize', String(options.pageSize))

  const res = await fetch(`${BASE}/api/cos/files?${params}`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `获取文件列表失败 (${res.status})`)
  }
  return res.json()
}

/**
 * 删除 COS 文件
 */
export async function cosFileDelete(fileId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/cos/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `删除失败 (${res.status})`)
  }
}
