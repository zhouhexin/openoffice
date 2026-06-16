import { Controller, Get, Post, Param, Query, Body, Req, Res, UseGuards } from '@nestjs/common';
import { AgentProxyService } from './agent-proxy.service';
import { MemoryService } from '../memory/memory.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';
import { Request, Response } from 'express';

@Controller('api/agent-proxy')
@UseGuards(JwtAuthGuard)
export class AgentProxyController {
  constructor(
    private readonly agentProxyService: AgentProxyService,
    private readonly memoryService: MemoryService,
  ) {}

  private getConfig() {
    return this.agentProxyService.getAgentConfig();
  }

  private async proxyGet(path: string, queryString?: string) {
    const { apiUrl, apiKey } = this.getConfig();
    const url = `${apiUrl}/open/v1${path}${queryString ? '?' + queryString : ''}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok) return { success: false, data: null, message: json?.message || `上游返回 ${resp.status}` };
    return json;
  }

  private async proxyPost(path: string, body: any) {
    const { apiUrl, apiKey } = this.getConfig();
    const resp = await fetch(`${apiUrl}/open/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok) return { success: false, data: null, message: json?.message || `上游返回 ${resp.status}` };
    return json;
  }

  // ── Status ──────────────────────────────────────────────────────────────

  @Get('status')
  async status() {
    const { apiUrl, apiKey } = this.getConfig();
    if (!apiUrl || !apiKey) return { connected: false, error: '未配置 Agent API' };
    try {
      const resp = await fetch(`${apiUrl}/open/v1/agents`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return { connected: false, error: `Agent API 返回 ${resp.status}` };
      return { connected: true, project: { name: 'AI Agent 平台' } };
    } catch (e: any) {
      return { connected: false, error: e.message || '连接失败' };
    }
  }

  // ── Agents ──────────────────────────────────────────────────────────────

  @Get('agents')
  async listAgents() {
    return this.proxyGet('/agents');
  }

  @Get('agents/:id')
  async getAgentDetail(@Param('id') id: string) {
    return this.proxyGet(`/agents/${id}`);
  }

  @Get('agents/:id/skills')
  async getAgentSkills(@Param('id') id: string) {
    return this.proxyGet(`/agents/${id}/skills`);
  }

  // ── Commands ──────────────────────────────────────────────────────────

  @Get('commands')
  async listCommands() {
    return this.proxyGet('/commands');
  }

  @Post('commands/execute')
  async executeCommand(@Body() body: any) {
    return this.proxyPost('/commands/execute', body);
  }

  // ── Chat ────────────────────────────────────────────────────────────────

  @Post('agents/:agentId/chat')
  async chat(
    @Param('agentId') agentId: string,
    @CurrentUser() user: any,
    @Body() body: {
      externalUserId?: string;
      externalUsername?: string;
      message: string;
      conversationId?: number;
      stream?: boolean;
      systemPrompt?: string;
      fileExt?: string;
      fileName?: string;
      activeView?: any;
      externalSkills?: Array<{ name: string; description?: string; content: string; whenToUse?: string; source?: string; sortOrder?: number }>;
    },
    @Res() res: Response,
  ) {
    const { apiUrl, apiKey } = this.getConfig();

    const userMemoryPrompt = await this.memoryService.getMemoryPrompt(user.userId);
    const fileSystemPrompt = this.agentProxyService.buildFileSystemPrompt(body.fileExt, body.fileName);

    const extraParts: string[] = [];
    if (userMemoryPrompt) extraParts.push(userMemoryPrompt);
    if (fileSystemPrompt) extraParts.push(fileSystemPrompt);
    if (body.systemPrompt) extraParts.push(body.systemPrompt);
    if (body.activeView) {
      extraParts.push(`\n## 当前打开的文件\n\n${JSON.stringify(body.activeView, null, 2)}\n`);
    }

    const enrichedMessage = extraParts.length > 0
      ? `${extraParts.join('\n')}\n\n---\n\n${body.message || ''}`
      : (body.message || '');

    const upstream = await fetch(`${apiUrl}/open/v1/agents/${agentId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        externalUserId: body.externalUserId || user.userId?.toString() || 'anonymous',
        externalUsername: body.externalUsername || user.displayName || 'anonymous',
        message: enrichedMessage,
        conversationId: body.conversationId,
        stream: body.stream !== false,
        externalSkills: body.externalSkills,
      }),
    });

    if (!upstream.ok) {
      const err = await upstream.text();
      return res.status(upstream.status).json({ error: err });
    }

    const contentType = upstream.headers.get('content-type') || 'text/event-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');

    if (upstream.body) {
      const reader = upstream.body as any;
      if (typeof reader.pipe === 'function') {
        reader.pipe(res);
      } else {
        const decoder = new TextDecoder();
        try {
          for await (const chunk of reader) {
            res.write(typeof chunk === 'string' ? chunk : decoder.decode(chunk));
          }
        } finally {
          res.end();
        }
      }
    } else {
      const text = await upstream.text();
      res.send(text);
    }
  }

  // ── Conversations ────────────────────────────────────────────────────────

  @Get('conversations')
  async listConversations(@Query() query: Record<string, string>) {
    const qs = new URLSearchParams(query).toString();
    return this.proxyGet('/conversations', qs);
  }

  @Get('conversations/:id')
  async getConversation(@Param('id') id: string) {
    return this.proxyGet(`/conversations/${id}`);
  }

  // ── Abort ────────────────────────────────────────────────────────────────

  @Post('requests/:requestId/abort')
  async abortRequest(@Param('requestId') requestId: string) {
    try {
      await this.proxyPost(`/agents/${requestId}/abort`, {});
    } catch { /* ignore */ }
    return { success: true };
  }

  // ── Icon proxy ───────────────────────────────────────────────────────────

  @Get('icon')
  async proxyIcon(@Query('url') url: string, @Res() res: Response) {
    if (!url) return res.status(400).json({ error: 'missing url' });
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
      const contentType = resp.headers.get('content-type') || 'image/png';
      res.setHeader('Content-Type', contentType);
      const reader = (resp.body as any);
      if (reader && typeof reader.pipe === 'function') {
        reader.pipe(res);
      } else {
        const buf = await resp.arrayBuffer();
        res.send(Buffer.from(buf));
      }
    } catch {
      res.status(404).json({ error: 'icon not found' });
    }
  }

  // ── Speech ───────────────────────────────────────────────────────────────

  @Post('speech/transcribe')
  async speechTranscribe(@Body() body: { audio: string; format?: string; sampleRate?: number }) {
    return this.proxyPost('/asr/transcribe', body);
  }
}
