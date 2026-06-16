import { Controller, Get, Query, Req, Res, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import * as mime from 'mime-types';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import { PdfExtractService } from '../pdf/pdf-extract.service';

@Controller('api/external/files')
export class ExternalFilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cosService: CosService,
    private readonly pdfExtractService: PdfExtractService,
  ) {}

  private async authenticate(req: Request) {
    const apiKey = (req.headers['x-api-key'] as string) || (req.query.apiKey as string) || '';
    if (!apiKey) throw new HttpException('Missing API Key', HttpStatus.UNAUTHORIZED);
    const keyRecord = await this.prisma.externalApiKey.findUnique({ where: { apiKey } });
    if (!keyRecord) throw new HttpException('Invalid API Key', HttpStatus.UNAUTHORIZED);
    return keyRecord;
  }

  @Get('list')
  async list(
    @Req() req: Request, @Res() res: Response,
    @Query('scope') scope = 'shared',
    @Query('path') dirPath = '',
  ) {
    try {
      const key = await this.authenticate(req);
      const prefixes = this.resolveScopes(key.projectId, key.scope, scope);
      const allItems: any[] = [];
      for (const prefix of prefixes) {
        const fullPrefix = dirPath ? `${prefix}${dirPath}/` : prefix;
        const items = await this.cosService.listCosPrefix(fullPrefix);
        allItems.push(...items);
      }
      return res.json({ items: allItems });
    } catch (e: any) {
      const status = e.status || 500;
      return res.status(status).json({ error: e.message });
    }
  }

  @Get('content')
  async content(
    @Req() req: Request, @Res() res: Response,
    @Query('scope') scope = 'shared',
    @Query('path') relPath = '',
  ) {
    try {
      const key = await this.authenticate(req);
      if (!relPath) return res.status(400).json({ error: 'Missing path parameter' });
      const cosKey = this.resolveScopeCosKey(key.projectId, key.scope, scope, relPath);
      const buf = await this.cosService.getObjectBuffer(cosKey);
      const ext = (relPath.split('.').pop() || '').toLowerCase();
      if (['txt', 'md', 'json', 'csv', 'html', 'htm', 'xml', 'js', 'ts', 'css'].includes(ext)) {
        return res.json({ text: buf.toString('utf-8'), ext });
      }
      if (ext === 'pdf') {
        const text = await this.pdfExtractService.extractTextFromBuffer(buf, relPath);
        return res.json({ text: text || '', ext });
      }
      const mt = (mime.lookup(relPath) as string) || 'application/octet-stream';
      res.setHeader('Content-Type', mt);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(relPath)}"`);
      return res.send(buf);
    } catch (e: any) {
      const status = e.status || 404;
      return res.status(status).json({ error: e.message || 'File not found' });
    }
  }

  @Get('download')
  async download(
    @Req() req: Request, @Res() res: Response,
    @Query('scope') scope = 'shared',
    @Query('path') relPath = '',
  ) {
    try {
      const key = await this.authenticate(req);
      if (!relPath) return res.status(400).json({ error: 'Missing path parameter' });
      const cosKey = this.resolveScopeCosKey(key.projectId, key.scope, scope, relPath);
      const url = await this.cosService.getPresignedUrl(cosKey);
      return res.redirect(url);
    } catch (e: any) {
      const status = e.status || 404;
      return res.status(status).json({ error: e.message || 'File not found' });
    }
  }

  private resolveScopes(projectId: string, keyScope: string, requestScope: string): string[] {
    const uploadDir = process.env.COS_UPLOAD_DIR || 'OpenOffice';
    if (keyScope === 'all' || requestScope === 'all') {
      return [`${uploadDir}/${projectId}/`];
    }
    if (requestScope.startsWith('user:')) {
      const userId = requestScope.slice(5);
      return [`${uploadDir}/${projectId}/users/${userId}/`];
    }
    // Default: shared only
    return [`${uploadDir}/${projectId}/shared/`];
  }

  private resolveScopeCosKey(projectId: string, keyScope: string, requestScope: string, relPath: string): string {
    const uploadDir = process.env.COS_UPLOAD_DIR || 'OpenOffice';
    if (requestScope.startsWith('user:')) {
      const userId = requestScope.slice(5);
      return `${uploadDir}/${projectId}/users/${userId}/${relPath}`;
    }
    if (requestScope === 'shared') {
      return `${uploadDir}/${projectId}/shared/${relPath}`;
    }
    // For 'all' scope, path must include the sub-prefix
    return `${uploadDir}/${projectId}/${relPath}`;
  }
}
