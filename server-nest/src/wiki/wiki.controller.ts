import { Controller, Get, Post, Put, Delete, Patch, Query, Body, Param, Req, Res, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { WikiService } from './wiki.service';
import { WikiLlmService } from './wiki-llm.service';
import { WikiSkillService } from './wiki-skill.service';
import { WikiWatchService } from './wiki-watch.service';
import { WikiScoringService } from './wiki-scoring.service';
import { WikiSearchIndexService } from './wiki-search-index.service';
import * as jwt from 'jsonwebtoken';

function isProjectAdmin(user: { role: string }) {
  return user.role === 'admin' || user.role === 'project_admin';
}

function canProcessFeedback(user: { userId: string; role: string; projectId: string }, feedback: any) {
  const scope = feedback?.scope || 'project';
  if (scope === 'user') return feedback.userId === user.userId;
  return isProjectAdmin(user) && (!feedback.projectId || feedback.projectId === user.projectId);
}

function getExportScope(req: Request): 'user' | 'project' {
  const scope = (req.query?.scope as string) || (req.body?.scope as string) || 'user';
  return scope === 'project' ? 'project' : 'user';
}

function getUserFromRequest(req: Request): { userId: string; role: string; projectId: string } | null {
  const authHeader = req.headers.authorization;
  const queryToken = (req.query?.token as string) || '';
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;
  if (!token) return null;
  try {
    const secret = process.env.JWT_SECRET || 'openoffice-jwt-secret';
    const payload = jwt.verify(token, secret) as any;
    return {
      userId: payload.userId || payload.id || payload.sub,
      role: payload.role || 'user',
      projectId: payload.projectId || '',
    };
  } catch {
    return null;
  }
}

@Controller('api/wiki')
export class WikiController {
  constructor(
    private readonly wikiService: WikiService,
    private readonly wikiLlmService: WikiLlmService,
    private readonly wikiSkillService: WikiSkillService,
    private readonly wikiWatchService: WikiWatchService,
    private readonly wikiScoringService: WikiScoringService,
    private readonly wikiSearchIndexService: WikiSearchIndexService,
  ) {}

  // ===================== Tree =====================

  @Get('tree')
  async getTree(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const tree = await this.wikiService.getTree(user.projectId, user.userId, scope);
    return res.json(tree);
  }

  // ===================== Page =====================

  @Get('page')
  async getPage(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const path = req.query.path as string;
    const scope = (req.query.scope as string) || 'project';
    if (!path) return res.status(HttpStatus.BAD_REQUEST).json({ error: 'path is required' });

    const page = await this.wikiService.getPage(user.projectId, user.userId, scope, path);
    if (!page) return res.status(HttpStatus.NOT_FOUND).json({ error: 'page not found' });
    return res.json(page);
  }

  @Get('raw')
  async getRaw(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const path = req.query.path as string;
    const scope = (req.query.scope as string) || 'project';
    if (!path) return res.status(HttpStatus.BAD_REQUEST).json({ error: 'path is required' });

    const raw = await this.wikiService.getRaw(user.projectId, user.userId, scope, path);
    if (raw === null) return res.status(HttpStatus.NOT_FOUND).send('not found');
    return res.type('text/markdown').send(raw);
  }

  @Post('page')
  async upsertPage(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { path, content, pageType, scope: bodyScope } = req.body as {
      path?: string;
      content?: string;
      pageType?: string;
      scope?: string;
    };
    const scope = bodyScope || 'project';

    if (!path || !content) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'path and content are required' });
    }

    const page = await this.wikiService.upsertPage(
      user.projectId, user.userId, scope, path, content, pageType,
    );
    return res.json({ ok: true, id: page.id });
  }

  @Get('pages')
  async listPages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const paths = await this.wikiService.listPagePaths(user.projectId, user.userId, scope);
    return res.json({ code: 200, data: paths });
  }

  @Post('pages/delete-batch')
  async deletePages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { paths, scope: bodyScope } = req.body as { paths?: string[]; scope?: string };
    const scope = bodyScope || 'project';
    if (!paths || !Array.isArray(paths) || paths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'paths is required' });
    }

    const result = await this.wikiService.deletePages(user.projectId, user.userId, scope, paths);
    return res.json({ code: 200, deleted: result.count });
  }

  // ===================== Graph =====================

  @Get('graph')
  async getGraph(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const graph = await this.wikiService.getGraph(user.projectId, user.userId, scope);
    return res.json(graph);
  }

  // ===================== Audit =====================

  @Get('audit')
  async getAudits(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const target = req.query.target as string | undefined;
    const mode = (req.query.mode as string) || 'open';
    const audits = await this.wikiService.getAudits(user.projectId, user.userId, target, mode);
    return res.json({ entries: audits });
  }

  @Post('audit')
  async createAudit(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const audit = await this.wikiService.createAudit(user.projectId, user.userId, req.body);
      return res.json({ ok: true, id: audit.id });
    } catch (err) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: String(err) });
    }
  }

  @Patch('audit/:id/resolve')
  async resolveAudit(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const record = await this.wikiService.getAuditRecord(id);
      if (!record) return res.status(HttpStatus.NOT_FOUND).json({ error: 'feedback not found' });
      if (!canProcessFeedback(user, record)) {
        return res.status(HttpStatus.FORBIDDEN).json({ error: '无权限处理该反馈' });
      }
      const { resolution } = req.body as { resolution?: string };
      const audit = await this.wikiService.resolveAudit(id, resolution);
      return res.json({ ok: true, id: audit.id });
    } catch (err) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: String(err) });
    }
  }

  @Post('audit/:id/process')
  async processAuditFeedback(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const record = await this.wikiService.getAuditRecord(id);
      if (!record) return res.status(HttpStatus.NOT_FOUND).json({ error: 'feedback not found' });
      if (!canProcessFeedback(user, record)) {
        return res.status(HttpStatus.FORBIDDEN).json({ error: '无权限处理该反馈' });
      }
      const result = await this.wikiLlmService.processAuditFeedback(user.projectId, user.userId, id, {
        userId: user.userId,
        role: user.role,
      });
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: err.message });
    }
  }

  @Post('audit/:id/ai-fix')
  async generateAuditFix(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const result = await this.wikiLlmService.generateAuditFix(user.projectId, user.userId, id);
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: err.message });
    }
  }

  @Post('audit/:id/apply-fix')
  async applyAuditFix(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const { fixedText } = req.body as { fixedText: string };
      if (!fixedText) return res.status(HttpStatus.BAD_REQUEST).json({ error: 'fixedText is required' });
      const result = await this.wikiLlmService.applyAuditFix(user.projectId, user.userId, id, fixedText);
      return res.json(result);
    } catch (err: any) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: err.message });
    }
  }

  @Post('audit/batch-process')
  async batchProcessAudits(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    try {
      const audits = (await this.wikiService.getAudits(user.projectId, user.userId, undefined, 'open'))
        .filter((audit: any) => (audit.feedbackType || 'wiki_page') === 'wiki_page');
      const results: { auditId: string; status: 'ok' | 'error'; message?: string }[] = [];

      for (const audit of audits) {
        try {
          const fix = await this.wikiLlmService.generateAuditFix(user.projectId, user.userId, audit.id);
          await this.wikiLlmService.applyAuditFix(user.projectId, user.userId, audit.id, fix.fixed);
          results.push({ auditId: audit.id, status: 'ok' });
        } catch (err: any) {
          results.push({ auditId: audit.id, status: 'error', message: err.message });
        }
      }

      return res.json({
        ok: true,
        total: audits.length,
        succeeded: results.filter(r => r.status === 'ok').length,
        failed: results.filter(r => r.status === 'error').length,
        results,
      });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== Logs =====================

  @Get('logs')
  async getLogs(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const operation = req.query.operation as string | undefined;
    const limit = parseInt((req.query.limit as string) || '50', 10);
    const logs = await this.wikiService.getLogs(user.projectId, user.userId, scope, operation, limit);
    return res.json({ logs });
  }

  // ===================== Chat Messages (知识问答历史) =====================

  @Get('chat/messages')
  async getChatMessages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const limit = parseInt((req.query.limit as string) || '20', 10);
    const messages = await this.wikiService.getChatMessages(
      user.projectId,
      user.userId,
      scope,
      limit,
    );
    return res.json({ messages });
  }

  @Delete('chat/messages')
  async clearChatMessages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const result = await this.wikiService.clearChatMessages(
      user.projectId,
      user.userId,
      scope,
    );
    return res.json({ ok: true, ...result });
  }

  // ===================== LLM Preset CRUD =====================

  @Get('llm-presets')
  async listPresets(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'project';
    const data = await this.wikiLlmService.listPresets(user.projectId, user.userId, scope);
    return res.json({ code: 200, data });
  }

  @Post('llm-presets')
  async createPreset(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, name, provider, apiUrl, apiKey, model, options, isActive, role } = req.body;
    const scope = bodyScope || 'project';

    if (!name || !apiUrl || !apiKey || !model) {
      return res.status(HttpStatus.BAD_REQUEST).json({ code: 400, message: '请填写所有必填字段' });
    }

    const preset = await this.wikiLlmService.createPreset(user.projectId, user.userId, scope, {
      name, provider, apiUrl, apiKey, model, options, isActive, role,
    });
    return res.json({ code: 201, data: preset });
  }

  @Post('llm-presets/test')
  async testConnection(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { apiUrl, apiKey, presetId } = req.body;

    let url = apiUrl;
    let key = apiKey;

    if (presetId) {
      const raw = await this.wikiLlmService.getRawPreset(presetId);
      if (!raw) return res.status(404).json({ code: 404, message: '配置不存在' });
      url = url || raw.apiUrl;
      key = key || raw.apiKey;
    }

    if (!url || !key) {
      return res.status(HttpStatus.BAD_REQUEST).json({ code: 400, message: '请提供 API 地址和 API Key' });
    }

    const result = await this.wikiLlmService.testConnection(url, key);
    if (result.ok) {
      return res.json({ code: 200, data: { models: result.models } });
    }
    return res.json({ code: 500, message: result.error || '连接失败' });
  }

  @Get('llm-presets/:id/raw')
  async getRawPreset(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { id } = req.params;
    const raw = await this.wikiLlmService.getRawPreset(id);
    if (!raw) return res.status(404).json({ code: 404, message: '配置不存在' });
    return res.json({ code: 200, data: raw });
  }

  @Put('llm-presets/:id')
  async updatePreset(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { id } = req.params;
    const { name, provider, apiUrl, apiKey, model, options } = req.body;

    const preset = await this.wikiLlmService.updatePreset(id, {
      name, provider, apiUrl, apiKey, model, options,
    });
    return res.json({ code: 200, data: preset });
  }

  @Delete('llm-presets/:id')
  async deletePreset(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { id } = req.params;
    await this.wikiLlmService.deletePreset(id);
    return res.json({ code: 200, message: '已删除' });
  }

  @Put('llm-presets/:id/activate')
  async activatePreset(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { id } = req.params;
    const scope = (req.body?.scope as string) || 'project';
    await this.wikiLlmService.activatePreset(user.projectId, user.userId, scope, id);
    return res.json({ code: 200, message: '已激活' });
  }

  // ===================== Ingest (AI Learning) =====================

  @Get('ingest/learned')
  async getLearnedFiles(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query.scope as string) || 'user';
    const learned = await this.wikiService.getLearnedSourceFiles(user.projectId, user.userId, scope);
    return res.json(learned);
  }

  @Post('ingest')
  async ingest(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, filePaths } = req.body as {
      scope?: string;
      filePaths?: string[];
    };
    const scope = bodyScope || 'user';

    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }

    try {
      const result = await this.wikiLlmService.ingest(user.projectId, user.userId, scope, filePaths);
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('ingest/source-pages')
  async getSourcePages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, filePaths } = req.body as {
      scope?: string;
      filePaths?: string[];
    };
    const scope = bodyScope || 'user';

    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }

    const pagePaths = new Set<string>();
    for (const fp of filePaths) {
      const paths = await this.wikiService.getSourceFilePagePaths(
        user.projectId, user.userId, scope, fp,
      );
      for (const p of paths) pagePaths.add(p);
    }

    return res.json({ paths: [...pagePaths] });
  }

  @Post('ingest/delete-preview')
  async previewDeleteSourceKnowledge(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { scope: bodyScope, filePaths } = req.body as { scope?: string; filePaths?: string[] };
    const scope = bodyScope || 'user';
    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }
    try {
      const result = await this.wikiLlmService.cleanupSourceFileKnowledge(
        user.projectId, user.userId, scope, filePaths, true,
      );
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('ingest/delete-source-knowledge')
  async deleteSourceKnowledge(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { scope: bodyScope, filePaths } = req.body as { scope?: string; filePaths?: string[] };
    const scope = bodyScope || 'user';
    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }
    try {
      const result = await this.wikiLlmService.cleanupSourceFileKnowledge(
        user.projectId, user.userId, scope, filePaths, false,
      );
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Get('ingest/missing-source-preview')
  async previewMissingSourceKnowledge(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query.scope as string) || 'user';
    try {
      const result = await this.wikiLlmService.cleanupMissingSourceFileKnowledge(
        user.projectId, user.userId, scope, true,
      );
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('ingest/cleanup-missing-sources')
  async cleanupMissingSourceKnowledge(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { scope: bodyScope } = req.body as { scope?: string };
    const scope = bodyScope || 'user';
    try {
      const result = await this.wikiLlmService.cleanupMissingSourceFileKnowledge(
        user.projectId, user.userId, scope, false,
      );
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('ingest/plan')
  async createIngestPlan(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { scope: bodyScope, filePaths } = req.body as { scope?: string; filePaths?: string[] };
    const scope = bodyScope || 'user';
    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }
    const plan = await this.wikiLlmService.createIngestPlan(user.projectId, user.userId, scope, filePaths);
    return res.json({ data: plan });
  }

  @Post('ingest/stream')
  async ingestStream(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, filePaths } = req.body as {
      scope?: string;
      filePaths?: string[];
    };
    const scope = bodyScope || 'user';

    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
      for await (const event of this.wikiLlmService.ingestStreaming(user.projectId, user.userId, scope, filePaths)) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', data: { message: err.message } })}\n\n`);
    }

    res.write('data: [DONE]\n\n');
    res.end();
  }

  // ===================== Ingest Tasks =====================

  @Get('ingest/tasks')
  async listIngestTasks(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query as any).scope || 'project';
    const tasks = await this.wikiLlmService.listTasks(user.projectId, user.userId, scope);
    return res.json({ data: tasks });
  }

  @Get('ingest/tasks/active')
  async getActiveIngestTask(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query as any).scope || 'project';
    const task = await this.wikiLlmService.getActiveTask(user.projectId, user.userId, scope);
    return res.json({ data: task });
  }

  @Get('ingest/tasks/:id')
  async getIngestTask(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const task = await this.wikiLlmService.getTaskById(req.params.id);
    if (!task) return res.status(HttpStatus.NOT_FOUND).json({ error: 'task not found' });
    return res.json({ data: task });
  }

  @Post('ingest/tasks')
  async createIngestTask(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { scope: bodyScope, filePaths, cleanOldPages } = req.body as {
      scope?: string; filePaths?: string[]; cleanOldPages?: boolean;
    };
    const scope = bodyScope || 'project';
    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }
    const task = await this.wikiLlmService.createIngestTask(user.projectId, user.userId, scope, filePaths, cleanOldPages);
    return res.json({ data: task });
  }

  @Post('ingest/tasks/:id/resume')
  async resumeIngestTask(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
      for await (const event of this.wikiLlmService.resumeIngestTask(req.params.id)) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', data: { message: err.message } })}\n\n`);
    }
    res.write('data: [DONE]\n\n');
    res.end();
  }

  @Patch('ingest/tasks/:id/pause')
  async pauseIngestTask(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    try {
      await this.wikiLlmService.pauseTask(req.params.id);
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== Query (Knowledge Q&A) =====================

  @Post('query')
  async query(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, question } = req.body as {
      scope?: string;
      question?: string;
    };
    const scope = bodyScope || 'user';

    if (!question) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'question is required' });
    }

    try {
      const answer = await this.wikiLlmService.query(user.projectId, user.userId, scope, question);
      return res.json({ ok: true, answer });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== Search =====================

  @Post('search')
  async search(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, keyword, limit } = req.body as {
      scope?: string;
      keyword?: string;
      limit?: number;
    };
    const scope = bodyScope || 'project';

    if (!keyword) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'keyword is required' });
    }

    try {
      const results = await this.wikiLlmService.searchPages(user.projectId, user.userId, scope, keyword, limit || 10);
      return res.json({ ok: true, results });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('search/rebuild-index')
  async rebuildSearchIndex(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope } = req.body as { scope?: string };
    const scope = bodyScope || 'user';

    try {
      const indexedPages = await this.wikiSearchIndexService.rebuildScope(user.projectId, user.userId, scope);
      return res.json({ ok: true, indexedPages });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== Query Enhanced (SSE streaming) =====================

  @Post('query-enhanced')
  async queryEnhanced(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, question } = req.body as {
      scope?: string;
      question?: string;
    };
    const scope = bodyScope || 'project';

    if (!question) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'question is required' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // 持久化用户提问
    try {
      await this.wikiService.saveChatMessage(
        user.projectId, user.userId, scope, 'user', question,
      );
    } catch (e) {
      // 记录失败不应阻断问答，仅打印
      console.warn('[wiki-chat] save user message failed:', e);
    }

    // 收集回答事件，流结束后持久化 assistant 消息
    let collectedAnswer = '';
    const collectedSteps: any[] = [];
    let collectedReferences: any[] = [];

    try {
      for await (const evt of this.wikiLlmService.queryStreaming(user.projectId, user.userId, scope, question)) {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
        if (evt.type === 'step') {
          collectedSteps.push({ step: evt.data.step, message: evt.data.message, done: false });
        } else if (evt.type === 'references') {
          collectedReferences = evt.data.references || collectedReferences;
        } else if (evt.type === 'answer') {
          collectedAnswer = evt.data.content || '';
          if (evt.data.references) collectedReferences = evt.data.references;
          collectedSteps.forEach(s => { s.done = true; });
        }
      }
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', data: { message: err.message } })}\n\n`);
      collectedAnswer = collectedAnswer || `错误: ${err.message}`;
    }

    // 持久化 assistant 回答
    if (collectedAnswer) {
      try {
        await this.wikiService.saveChatMessage(
          user.projectId, user.userId, scope, 'assistant', collectedAnswer,
          collectedReferences.length > 0 ? collectedReferences : undefined,
          collectedSteps.length > 0 ? collectedSteps : undefined,
        );
      } catch (e) {
        console.warn('[wiki-chat] save assistant message failed:', e);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  }

  // ===================== Compile =====================

  @Post('compile')
  async compile(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.body?.scope as string) || 'user';

    try {
      const result = await this.wikiLlmService.compile(user.projectId, user.userId, scope);
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== Wiki Skills & Prompts =====================

  @Get('export-skills')
  async listExportSkills(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = getExportScope(req);
    const skills = scope === 'project'
      ? await this.wikiSkillService.listProjectExportSkills(user.projectId)
      : await this.wikiSkillService.listUserExportSkills(user.userId);
    return res.json({ code: 200, data: skills, scope, canEdit: scope === 'user' || isProjectAdmin(user) });
  }

  @Post('export-skills')
  async createExportSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = getExportScope(req);
    if (scope === 'project' && !isProjectAdmin(user)) return res.status(HttpStatus.FORBIDDEN).json({ error: 'project skill can only be modified by project admin' });
    const { name, content, sortOrder } = req.body as { name?: string; content?: string; sortOrder?: number };
    if (!name || !content) return res.status(HttpStatus.BAD_REQUEST).json({ error: 'name and content required' });
    const skill = scope === 'project'
      ? await this.wikiSkillService.createProjectExportSkill(user.projectId, { name, content, sortOrder })
      : await this.wikiSkillService.createUserExportSkill(user.userId, { name, content, sortOrder });
    return res.json({ code: 200, data: skill });
  }

  @Put('export-skills/:id')
  async updateExportSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = getExportScope(req);
    if (scope === 'project' && !isProjectAdmin(user)) return res.status(HttpStatus.FORBIDDEN).json({ error: 'project skill can only be modified by project admin' });
    const { name, content, sortOrder } = req.body as { name?: string; content?: string; sortOrder?: number };
    const skill = scope === 'project'
      ? await this.wikiSkillService.updateProjectExportSkill(user.projectId, req.params.id, { name, content, sortOrder })
      : await this.wikiSkillService.updateUserExportSkill(user.userId, req.params.id, { name, content, sortOrder });
    if (!skill) return res.status(HttpStatus.NOT_FOUND).json({ error: 'skill not found' });
    return res.json({ code: 200, data: skill });
  }

  @Delete('export-skills/:id')
  async deleteExportSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = getExportScope(req);
    if (scope === 'project' && !isProjectAdmin(user)) return res.status(HttpStatus.FORBIDDEN).json({ error: 'project skill can only be modified by project admin' });
    const result = scope === 'project'
      ? await this.wikiSkillService.deleteProjectExportSkill(user.projectId, req.params.id)
      : await this.wikiSkillService.deleteUserExportSkill(user.userId, req.params.id);
    return res.json({ code: 200, data: result });
  }

  @Get('skills')
  async listSkills(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const skills = await this.wikiSkillService.listSkills(user.projectId);
    return res.json({ code: 200, data: skills });
  }

  @Get('skills/groups')
  async listSkillGroups(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const groups = await this.wikiSkillService.listSkillGroups(user.projectId);
    return res.json({ code: 200, data: groups });
  }

  @Get('skills/agent')
  async listAgentSkills(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const agentId = req.query.agentId as string | undefined;
    const skills = await this.wikiSkillService.listAgentSkills(user.projectId, agentId);
    return res.json({ code: 200, data: skills });
  }

  @Post('skills')
  async createSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { name, content, sortOrder } = req.body;
    if (!name || !content) return res.status(HttpStatus.BAD_REQUEST).json({ error: 'name and content required' });
    const skill = await this.wikiSkillService.createSkill(user.projectId, { name, content, sortOrder });
    return res.json({ code: 200, data: skill });
  }

  @Post('skills/sync-agent')
  async syncAgentSkills(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { agentId, agentName } = req.body as { agentId?: string; agentName?: string };
    if (!agentId || !agentName) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'agentId and agentName required' });
    }
    const result = await this.wikiSkillService.syncAgentSkills(user.projectId, agentId, agentName);
    return res.json({ code: 200, data: result });
  }

  @Put('skills/:id')
  async updateSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { name, content, sortOrder } = req.body;
    const skill = await this.wikiSkillService.updateSkill(req.params.id, { name, content, sortOrder });
    return res.json({ code: 200, data: skill });
  }

  @Delete('skills/:id')
  async deleteSkill(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    await this.wikiSkillService.deleteSkill(req.params.id);
    return res.json({ code: 200, message: '已删除' });
  }

  @Get('prompts')
  async listPrompts(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const prompts = await this.wikiSkillService.listPrompts(user.projectId);
    return res.json({ code: 200, data: prompts });
  }

  @Put('prompts/:id')
  async updatePrompt(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const { name, content } = req.body;
    const prompt = await this.wikiSkillService.updatePrompt(req.params.id, { name, content });
    return res.json({ code: 200, data: prompt });
  }

  @Post('lint')
  async lint(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.body?.scope as string) || 'user';

    try {
      const result = await this.wikiLlmService.lint(user.projectId, user.userId, scope);
      return res.json({ ok: true, ...result });
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  // ===================== File Watch =====================

  @Post('watch/start')
  async startWatch(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.body?.scope as string) || 'project';
    const intervalMs = parseInt(req.body?.intervalMs as string, 10) || 5 * 60 * 1000;

    try {
      const result = await this.wikiWatchService.startWatch(user.projectId, user.userId, scope, intervalMs);
      return res.json(result);
    } catch (err: any) {
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: err.message });
    }
  }

  @Post('watch/stop')
  async stopWatch(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.body?.scope as string) || 'project';
    const result = this.wikiWatchService.stopWatch(user.projectId, user.userId, scope);
    return res.json(result);
  }

  @Get('watch/status')
  async watchStatus(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const scope = (req.query?.scope as string) || 'project';
    const status = this.wikiWatchService.getStatus(user.projectId, user.userId, scope);
    return res.json({ ok: true, ...status });
  }

  @Post('reingest')
  async reingest(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });

    const { scope: bodyScope, filePaths } = req.body as { scope?: string; filePaths?: string[] };
    const scope = bodyScope || 'project';

    if (!filePaths || filePaths.length === 0) {
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'filePaths is required' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      for await (const evt of this.wikiLlmService.ingestStreaming(user.projectId, user.userId, scope, filePaths)) {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      }
    } catch (err: any) {
      res.write(`data: ${JSON.stringify({ type: 'error', data: { message: err.message } })}\n\n`);
    }

    res.write('data: [DONE]\n\n');
    res.end();
  }

  // ===================== Scoring =====================

  @Post('score')
  async triggerScoring(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query.scope as string) || 'project';
    const result = await this.wikiScoringService.scoreAllPages(user.projectId, user.userId, scope);
    return res.json({ data: result });
  }

  @Get('score/stats')
  async getScoreStats(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query.scope as string) || 'project';
    const stats = await this.wikiScoringService.getScoreStats(user.projectId, user.userId, scope);
    return res.json({ data: stats });
  }

  // ===================== Decay Detection =====================

  @Get('stale-pages')
  async getStalePages(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query.scope as string) || 'project';
    const pages = await this.wikiWatchService.getStalePages(user.projectId, user.userId, scope);
    return res.json({ data: pages });
  }

  @Post('cleanup')
  async cleanupDeprecated(@Req() req: Request, @Res() res: Response) {
    const user = getUserFromRequest(req);
    if (!user) return res.status(HttpStatus.UNAUTHORIZED).json({ error: 'unauthorized' });
    const scope = (req.query.scope as string) || 'project';
    const olderThanDays = Number(req.query.days) || 7;
    const olderThanMs = olderThanDays * 24 * 60 * 60 * 1000;
    const result = await this.wikiService.cleanupDeprecatedPages(user.projectId, user.userId, scope, olderThanMs);
    return res.json({ data: result });
  }
}
