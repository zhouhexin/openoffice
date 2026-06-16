import { Controller, Get, Post, Query, Req, Res, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { WikiService } from './wiki.service';
import { WikiLlmService } from './wiki-llm.service';

@Controller('api/wiki/external')
export class WikiExternalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wikiService: WikiService,
    private readonly wikiLlmService: WikiLlmService,
  ) {}

  private async authenticate(req: Request) {
    const apiKey = (req.headers['x-api-key'] as string) || (req.query.apiKey as string) || '';
    if (!apiKey) throw new HttpException('Missing API Key', HttpStatus.UNAUTHORIZED);
    const keyRecord = await this.prisma.externalApiKey.findUnique({ where: { apiKey } });
    if (!keyRecord) throw new HttpException('Invalid API Key', HttpStatus.UNAUTHORIZED);
    return keyRecord;
  }

  @Post('query')
  async query(@Req() req: Request, @Res() res: Response) {
    try {
      const key = await this.authenticate(req);
      const { question, scope } = req.body as { question?: string; scope?: string };
      if (!question) return res.status(400).json({ error: 'question is required' });

      const answer = await this.wikiLlmService.query(
        key.projectId,
        '',
        scope || 'project',
        question,
      );
      return res.json({ ok: true, answer });
    } catch (e: any) {
      const status = e.status || 500;
      return res.status(status).json({ error: e.message });
    }
  }

  @Post('search')
  async search(@Req() req: Request, @Res() res: Response) {
    try {
      const key = await this.authenticate(req);
      const { keyword, scope, limit } = req.body as { keyword?: string; scope?: string; limit?: number };
      if (!keyword) return res.status(400).json({ error: 'keyword is required' });

      const results = await this.wikiLlmService.searchPages(
        key.projectId,
        '',
        scope || 'project',
        keyword,
        limit || 10,
      );
      return res.json({ ok: true, results });
    } catch (e: any) {
      const status = e.status || 500;
      return res.status(status).json({ error: e.message });
    }
  }

  @Get('page')
  async getPage(
    @Req() req: Request, @Res() res: Response,
    @Query('path') pagePath = '',
    @Query('scope') scope = 'project',
  ) {
    try {
      const key = await this.authenticate(req);
      if (!pagePath) return res.status(400).json({ error: 'path is required' });

      const page = await this.prisma.wikiPage.findFirst({
        where: {
          projectId: key.projectId,
          scope: scope || 'project',
          path: pagePath,
        },
        select: { path: true, title: true, content: true, pageType: true, updatedAt: true },
      });

      if (!page) return res.status(404).json({ error: 'Page not found' });
      return res.json({ ok: true, page });
    } catch (e: any) {
      const status = e.status || 500;
      return res.status(status).json({ error: e.message });
    }
  }

  @Get('pages')
  async listPages(
    @Req() req: Request, @Res() res: Response,
    @Query('scope') scope = 'project',
    @Query('limit') limitStr = '50',
  ) {
    try {
      const key = await this.authenticate(req);
      const limit = Math.min(parseInt(limitStr, 10) || 50, 200);

      const pages = await this.prisma.wikiPage.findMany({
        where: { projectId: key.projectId, scope: scope || 'project' },
        select: { path: true, title: true, pageType: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      });

      return res.json({ ok: true, pages, total: pages.length });
    } catch (e: any) {
      const status = e.status || 500;
      return res.status(status).json({ error: e.message });
    }
  }
}
