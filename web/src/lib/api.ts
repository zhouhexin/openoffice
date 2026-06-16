// 外网访问时使用Nginx路由前缀，本地开发使用Vite代理
const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
const isExternal = hostname !== 'localhost' && hostname !== '127.0.0.1';
export const BASE = hostname === 'agency.huilvyun.com' ? '/openoffice' : isExternal ? '/api/openoffice' : '';

function getToken(): string {
  return localStorage.getItem('token') || '';
}

function headers(extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${getToken()}`,
    ...extra,
  };
}

export async function api<T = any>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...headers(),
      ...(opts?.headers as Record<string, string>),
    },
  });
  let data: any;
  try {
    data = await res.json();
  } catch {
    if (res.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.dispatchEvent(new Event('auth:logout'));
      throw new Error('未登录');
    }
    throw new Error(`请求失败 (${res.status})，响应格式异常`);
  }
  if (res.status === 401) {
    // DingTalk token expiry or upstream DingTalk API 401 — don't redirect to login
    if (data.tokenExpired || data.dingCode) {
      throw new Error(data.error || '钉钉授权已过期');
    }
    // JWT auth failure — redirect to login
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    window.dispatchEvent(new Event('auth:logout'));
    throw new Error('未登录');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data as T;
}

export async function apiUpload<T = any>(path: string, formData: FormData): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: formData,
  });
  if (res.status === 401) {
    try {
      const errData = await res.json();
      if (errData.tokenExpired || errData.dingCode) {
        throw new Error(errData.error || '钉钉授权已过期');
      }
    } catch (e) {
      if (e instanceof Error && e.message !== '未登录') throw e;
    }
    localStorage.removeItem('token');
    window.dispatchEvent(new Event('auth:logout'));
    throw new Error('未登录');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `上传失败`);
  return data as T;
}

export function apiUploadWithProgress<T = any>(
  path: string,
  formData: FormData,
  onProgress: (percent: number) => void,
): { promise: Promise<T>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open('POST', `${BASE}${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status === 401) {
        try {
          const errData = JSON.parse(xhr.responseText);
          if (errData.tokenExpired || errData.dingCode) {
            reject(new Error(errData.error || '钉钉授权已过期'));
            return;
          }
        } catch { /* not JSON, treat as auth failure */ }
        localStorage.removeItem('token');
        window.dispatchEvent(new Event('auth:logout'));
        reject(new Error('未登录'));
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve(data as T);
        } else {
          reject(new Error(data.error || `上传失败 (${xhr.status})`));
        }
      } catch {
        reject(new Error(`上传失败 (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误'));
    xhr.onabort = () => reject(new Error('上传已取消'));
    xhr.send(formData);
  });
  return { promise, abort: () => xhr.abort() };
}

export async function apiStream(
  path: string,
  body: any,
  onChunk: (text: string) => void,
  onDone: () => void,
  signal?: AbortSignal,
) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      ...headers(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    let errMsg = `请求失败 (${res.status})`;
    try { const data = await res.json(); errMsg = data.error || errMsg; } catch { /* ignore */ }
    throw new Error(errMsg);
  }

  const reader = res.body?.getReader();
  if (!reader) { onDone(); return; }

  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    // Parse SSE data lines
    const lines = chunk.split('\n');
    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const payload = line.slice(6);
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) onChunk(delta);
        } catch {
          // not JSON, raw text
          onChunk(payload);
        }
      }
    }
  }
  onDone();
}
