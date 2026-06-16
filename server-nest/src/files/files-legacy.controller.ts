import {
  Controller, Get, Post, Delete, Query, Body, Req, Res,
  UseInterceptors, UploadedFiles,
} from '@nestjs/common';
import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import * as JSZip from 'jszip';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { Request, Response } from 'express';
import * as path from 'path';
import * as fs from 'fs';
import * as mime from 'mime-types';
import * as jwt from 'jsonwebtoken';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import { PdfExtractService } from '../pdf/pdf-extract.service';

const STORAGE_ROOT = path.resolve(__dirname, '../../../../storage');

function getUserFromRequest(req: Request): { userId: string; role: string; projectId: string } | null {
  const authHeader = req.headers.authorization;
  const queryToken = (req.query?.token as string) || '';
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;
  if (!token) return null;
  try {
    const secret = process.env.JWT_SECRET || 'openoffice_secret';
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

@Controller('api/files')
export class FilesLegacyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cosService: CosService,
    private readonly pdfExtractService: PdfExtractService,
  ) {}

  private async resolveUser(req: Request): Promise<{ userId: string; role: string; projectId: string } | null> {
    const user = getUserFromRequest(req);
    if (!user) return null;
    if (!user.projectId) {
      const s = await this.prisma.systemSetting.findUnique({ where: { key: 'active_project_id' } }).catch(() => null);
      user.projectId = s?.value || '';
    }
    return user;
  }

  private resolveRequestFileName(relPath: string, cosUrl: string): string {
    if (relPath) return path.basename(relPath);
    try {
      const pathname = new URL(cosUrl).pathname;
      return decodeURIComponent(path.basename(pathname));
    } catch {
      return 'file';
    }
  }

  private async fetchUrlBuffer(url: string, redirects = 5): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const mod: any = url.startsWith('https') ? require('https') : require('http');
      mod.get(url, (upstream: any) => {
        const status: number = upstream.statusCode || 200;
        if ([301, 302, 307, 308].includes(status) && upstream.headers.location && redirects > 0) {
          upstream.resume();
          this.fetchUrlBuffer(upstream.headers.location, redirects - 1).then(resolve, reject);
          return;
        }
        if (status >= 400) {
          upstream.resume();
          reject(new Error(`文件下载失败: ${status}`));
          return;
        }
        const chunks: Buffer[] = [];
        upstream.on('data', (chunk: Buffer) => chunks.push(chunk));
        upstream.on('end', () => resolve(Buffer.concat(chunks)));
        upstream.on('error', reject);
      }).on('error', reject);
    });
  }

  private async loadReadableBuffer(
    user: { userId: string; projectId: string },
    space: string,
    relPath: string,
    cosUrl: string,
  ): Promise<Buffer> {
    if (cosUrl) return this.fetchUrlBuffer(cosUrl);
    const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
    return this.cosService.getObjectBuffer(cosKey);
  }

  @Get('list')
  async list(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') dirPath = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    try {
      const prefix = this.cosService.buildCosPrefix(user.projectId, user.userId, space, dirPath);
      const items = await this.cosService.listCosPrefix(prefix);
      return res.json({ items });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('mkdir')
  async mkdir(@Req() req: Request, @Res() res: Response, @Body() body: { path: string; name: string }, @Query('space') space = 'personal') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    try {
      const relPath = body.path ? `${body.path}/${body.name}` : body.name;
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, `${relPath}/.keep`);
      await this.cosService.putBuffer(cosKey, Buffer.alloc(0));
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('upload')
  @UseInterceptors(FilesInterceptor('file', 20, {
    storage: diskStorage({
      destination: (_req: any, _file, cb) => {
        const tmpDir = path.join(STORAGE_ROOT, 'tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        cb(null, tmpDir);
      },
      filename: (_req, file, cb) => {
        const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
        cb(null, `${Date.now()}_${decoded}`);
      },
    }),
  }))
  async upload(@Req() req: Request, @Res() res: Response, @UploadedFiles() files: Express.Multer.File[], @Query('space') space = 'personal', @Query('path') dirPath = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    try {
      const uploaded = [];
      for (const file of files || []) {
        const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const relPath = dirPath ? `${dirPath}/${originalName}` : originalName;
        await this.cosService.uploadLocalFile(
          user.userId, file.path, originalName, file.size,
          file.mimetype || 'application/octet-stream', space,
          { projectId: user.projectId, relPath },
        );
        uploaded.push({ name: originalName, size: file.size });
      }
      return res.json({ ok: true, files: uploaded });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Delete('delete')
  async deleteFile(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') relPath = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!relPath) return res.status(400).json({ error: '缺少路径参数' });
    try {
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
      // Check if it's a directory (delete prefix)
      const prefix = cosKey.endsWith('/') ? cosKey : `${cosKey}/`;
      const children = await this.cosService.listCosPrefix(prefix);
      if (children.length > 0) {
        await this.cosService.deletePrefix(prefix);
      }
      // Also delete the file itself
      await this.cosService.deleteFileByCosKey(cosKey);
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('batch-delete')
  async batchDelete(@Req() req: Request, @Res() res: Response, @Body() body: { space?: string; paths: string[] }) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    const space = body.space || 'personal';
    const paths = body.paths || [];
    if (paths.length === 0) return res.status(400).json({ error: '缺少文件路径' });
    const results: { path: string; ok: boolean; error?: string }[] = [];
    for (const relPath of paths) {
      try {
        const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
        const prefix = `${cosKey}/`;
        const children = await this.cosService.listCosPrefix(prefix);
        if (children.length > 0) {
          await this.cosService.deletePrefix(prefix);
        }
        await this.cosService.deleteFileByCosKey(cosKey);
        results.push({ path: relPath, ok: true });
      } catch (e: any) {
        results.push({ path: relPath, ok: false, error: e.message });
      }
    }
    return res.json({ ok: true, results });
  }

  @Get('download')
  async download(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') relPath = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!relPath) return res.status(400).json({ error: '缺少路径参数' });
    try {
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
      const cosUrl = await this.cosService.getPresignedUrl(cosKey);
      const fileName = relPath.split('/').pop() || 'download';
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      res.setHeader('Access-Control-Allow-Origin', '*');
      const fetchUrl = (url: string, redirects = 5) => {
        const mod: any = url.startsWith('https') ? require('https') : require('http');
        mod.get(url, (upstream: any) => {
          const status: number = upstream.statusCode || 200;
          if ([301, 302, 307, 308].includes(status) && upstream.headers.location && redirects > 0) {
            upstream.resume();
            return fetchUrl(upstream.headers.location, redirects - 1);
          }
          if (!res.headersSent) {
            res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/octet-stream');
            if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
          }
          res.on('close', () => { try { upstream.destroy(); } catch {} });
          upstream.pipe(res);
          upstream.on('error', () => { try { if (!res.writableEnded) res.end(); } catch {} });
        }).on('error', () => { try { if (!res.headersSent) res.status(502).end(); else if (!res.writableEnded) res.end(); } catch {} });
      };
      fetchUrl(cosUrl);
    } catch (e: any) {
      return res.status(404).json({ error: '文件不存在' });
    }
  }

  @Get('preview')
  async preview(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') relPath = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!relPath) return res.status(400).json({ error: '缺少路径参数' });
    try {
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
      const cosUrl = await this.cosService.getPresignedUrl(cosKey);
      res.setHeader('Access-Control-Allow-Origin', '*');
      const fetchUrl = (url: string, redirects = 5) => {
        const mod: any = url.startsWith('https') ? require('https') : require('http');
        mod.get(url, (upstream: any) => {
          const status: number = upstream.statusCode || 200;
          if ([301, 302, 307, 308].includes(status) && upstream.headers.location && redirects > 0) {
            upstream.resume();
            return fetchUrl(upstream.headers.location, redirects - 1);
          }
          if (!res.headersSent) {
            res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/octet-stream');
            if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
          }
          res.on('close', () => { try { upstream.destroy(); } catch {} });
          upstream.pipe(res);
          upstream.on('error', () => { try { if (!res.writableEnded) res.end(); } catch {} });
        }).on('error', () => { try { if (!res.headersSent) res.status(502).end(); else if (!res.writableEnded) res.end(); } catch {} });
      };
      fetchUrl(cosUrl);
    } catch (e: any) {
      return res.status(404).json({ error: '文件不存在' });
    }
  }

  @Post('rename')
  async rename(@Req() req: Request, @Res() res: Response, @Body() body: { space: string; path: string; newName: string }) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    const space = body.space || 'personal';
    try {
      const oldCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, body.path);
      const parentDir = body.path.includes('/') ? body.path.substring(0, body.path.lastIndexOf('/')) : '';
      const newRelPath = parentDir ? `${parentDir}/${body.newName}` : body.newName;
      const newCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, newRelPath);
      await this.cosService.copyObject(oldCosKey, newCosKey);
      await this.cosService.deleteFromCos(oldCosKey);
      // Update DB record
      await this.prisma.cosFile.updateMany({
        where: { cosKey: oldCosKey },
        data: { cosKey: newCosKey, fileName: body.newName, relPath: newRelPath, cosUrl: this.cosService.cosUrl(newCosKey) },
      });
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('copy')
  async copy(@Req() req: Request, @Res() res: Response, @Body() body: { space: string; src: string; dest: string }) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    const space = body.space || 'personal';
    try {
      const srcCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, body.src);
      const baseName = path.basename(body.src);
      const destDir = body.dest || '';
      const destRelPath = destDir ? `${destDir}/${baseName}` : baseName;
      const destCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, destRelPath);
      await this.cosService.copyObject(srcCosKey, destCosKey);
      return res.json({ ok: true, dest: destRelPath });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('move')
  async move(@Req() req: Request, @Res() res: Response, @Body() body: { space: string; src: string; dest: string }) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    const space = body.space || 'personal';
    try {
      const srcCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, body.src);
      const baseName = path.basename(body.src);
      const destDir = body.dest || '';
      const destRelPath = destDir ? `${destDir}/${baseName}` : baseName;
      const destCosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, destRelPath);
      console.log('[move] src=%s dest=%s srcKey=%s destKey=%s', body.src, body.dest, srcCosKey, destCosKey);
      await this.cosService.copyObject(srcCosKey, destCosKey);
      await this.cosService.deleteFromCos(srcCosKey);
      // Update DB record
      await this.prisma.cosFile.updateMany({
        where: { cosKey: srcCosKey },
        data: { cosKey: destCosKey, relPath: destRelPath, cosUrl: this.cosService.cosUrl(destCosKey) },
      });
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Post('save-content')
  async saveContent(@Req() req: Request, @Res() res: Response, @Body() body: { name: string; content: string; path?: string }, @Query('space') space = 'personal') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    try {
      const safeName = path.basename(body.name || 'content.txt');
      const relPath = body.path ? `${body.path}/${safeName}` : safeName;
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
      const buffer = Buffer.from(body.content || '', 'utf-8');
      const mimeType = (mime.lookup(safeName) || 'text/plain') as string;
      const cosUrl = await this.cosService.putBuffer(cosKey, buffer, mimeType);
      // Update or create DB record
      const ext = safeName.split('.').pop() || 'txt';
      const existing = await this.prisma.cosFile.findFirst({ where: { cosKey } });
      if (existing) {
        await this.prisma.cosFile.update({
          where: { id: existing.id },
          data: { fileSize: buffer.length, mimeType, cosUrl },
        });
      } else {
        await this.cosService.saveFileRecord(user.userId, {
          fileName: safeName, fileSize: buffer.length, fileType: ext,
          cosKey, cosUrl, space, mimeType,
          projectId: user.projectId, relPath,
        });
      }
      return res.json({ ok: true, path: relPath });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  }

  @Get('content')
  async readContent(
    @Req() req: Request, @Res() res: Response,
    @Query('space') space = 'personal',
    @Query('path') relPath = '',
    @Query('cosUrl') cosUrl = '',
  ) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!relPath && !cosUrl) return res.status(400).json({ error: '缺少路径参数' });
    try {
      const fileName = this.resolveRequestFileName(relPath, cosUrl);
      const ext = (fileName.split('.').pop() || '').toLowerCase();
      const buf = await this.loadReadableBuffer(user, space, relPath, cosUrl);
      if (ext === 'pdf') {
        const text = await this.pdfExtractService.extractTextFromBuffer(buf, fileName);
        return res.json({ text: text || '', ext });
      }
      return res.json({ text: buf.toString('utf-8') });
    } catch (e: any) {
      return res.status(404).json({ error: '文件不存在' });
    }
  }

  @Get('structured-content')
  async structuredContent(
    @Req() req: Request, @Res() res: Response,
    @Query('space') space = 'personal',
    @Query('path') relPath = '',
    @Query('cosUrl') cosUrl = '',
  ) {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!relPath && !cosUrl) return res.status(400).json({ error: '缺少路径参数' });

    const fileName = this.resolveRequestFileName(relPath, cosUrl);
    const fileExt = (fileName.split('.').pop() || '').toLowerCase();

    let fileBuffer: Buffer;
    try {
      fileBuffer = await this.loadReadableBuffer(user, space, relPath, cosUrl);
    } catch (e: any) {
      return res.status(404).json({ error: '文件不存在' });
    }

    try {
      let text = '';
      if (fileExt === 'docx') {
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        text = result.value;
      } else if (fileExt === 'doc') {
        const rawStr = fileBuffer.toString('utf-8', 0, Math.min(500, fileBuffer.length));
        const isHtmlDoc = rawStr.trimStart().startsWith('<') || rawStr.includes('<html') || rawStr.includes('<HTML') || rawStr.includes('<body');
        if (isHtmlDoc) {
          text = fileBuffer.toString('utf-8')
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/\s{2,}/g, '\n').trim();
        } else {
          const os = require('os');
          const tmpPath = path.join(os.tmpdir(), `oo_doc_${Date.now()}.doc`);
          fs.writeFileSync(tmpPath, fileBuffer);
          try {
            const WordExtractor = require('word-extractor');
            const extractor = new WordExtractor();
            const extracted = await extractor.extract(tmpPath);
            text = extracted.getBody();
          } finally {
            try { fs.unlinkSync(tmpPath); } catch {}
          }
        }
      } else if (['xlsx', 'xls'].includes(fileExt)) {
        const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
        const parts: string[] = [];
        for (const sheetName of workbook.SheetNames) {
          parts.push(`【Sheet: ${sheetName}】`);
          parts.push(XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]));
        }
        text = parts.join('\n');
      } else if (['pptx', 'ppt'].includes(fileExt)) {
        const zip = await (JSZip as any).loadAsync(fileBuffer);
        const slideFiles = Object.keys(zip.files)
          .filter((f: string) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort();
        const parts: string[] = [];
        for (const sf of slideFiles) {
          const xml: string = await zip.files[sf].async('string');
          const texts = (xml.match(/<a:t>([^<]*)<\/a:t>/g) || []).map((t: string) => t.replace(/<[^>]+>/g, ''));
          if (texts.length) parts.push(texts.join(' '));
        }
        text = parts.join('\n');
      } else if (fileExt === 'pdf') {
        const extracted = await this.pdfExtractService.extractTextFromBuffer(fileBuffer, fileName);
        text = extracted || '';
      } else if (['csv', 'txt', 'md', 'html', 'htm', 'json', 'xml', 'js', 'ts', 'css'].includes(fileExt)) {
        text = fileBuffer.toString('utf-8').slice(0, 50000);
        if (['html', 'htm'].includes(fileExt)) {
          text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, '\n').trim();
        }
      } else {
        text = fileBuffer.toString('utf-8').slice(0, 50000);
      }
      return res.json({ text: text.trim(), ext: fileExt });
    } catch (e: any) {
      return res.status(500).json({ error: '内容提取失败: ' + e.message });
    }
  }

  @Get('editor-config')
  async editorConfig(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') relPath = '', @Query('mode') mode = 'view') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });

    const fileName = path.basename(relPath) || relPath;
    const fileExt = (fileName.split('.').pop() || '').toLowerCase();
    const docTypeMap: Record<string, string> = {
      doc: 'word', docx: 'word',
      xls: 'cell', xlsx: 'cell',
      ppt: 'slide', pptx: 'slide',
    };
    const documentType = docTypeMap[fileExt] || 'word';
    const onlyofficeUrl = process.env.ONLYOFFICE_URL || 'http://localhost:18790';
    const apiJsUrl = `${onlyofficeUrl}/web-apps/apps/api/documents/api.js`;
    const jwtSecret = process.env.ONLYOFFICE_JWT_SECRET || '';

    // All files are now in COS - generate presigned URL via oo-proxy
    const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, space, relPath);
    let cosUrl: string;
    try {
      cosUrl = await this.cosService.getPresignedUrl(cosKey);
    } catch {
      return res.status(404).json({ error: '文件不存在' });
    }

    const port = process.env.OPENOFFICE_PORT || '18791';
    const callbackHost = process.env.ONLYOFFICE_CALLBACK_HOST || `http://host.docker.internal:${port}`;
    const sig = crypto.createHmac('sha256', jwtSecret || 'oo-proxy-sig').update(cosUrl).digest('hex').slice(0, 32);
    const documentUrl = `${callbackHost}/api/files/oo-proxy?url=${encodeURIComponent(cosUrl)}&sig=${sig}`;
    const docKey = crypto.createHash('md5').update(`cos|${user.userId}|${cosKey}|${Date.now()}`).digest('hex').slice(0, 20);

    const isEditMode = mode === 'edit';
    const authHeader = req.headers.authorization;
    const queryToken = (req.query?.token as string) || '';
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;
    const encodedPath = encodeURIComponent(relPath);
    const callbackUrl = `${callbackHost}/api/files/editor-callback?space=${space}&path=${encodedPath}&token=${token}`;

    const config: any = {
      document: { fileType: fileExt, key: docKey, title: fileName, url: documentUrl,
        permissions: { edit: isEditMode, download: true, print: true, review: false, comment: false },
      },
      documentType,
      editorConfig: {
        mode: isEditMode ? 'edit' : 'view',
        ...(isEditMode ? { callbackUrl } : {}),
        lang: 'zh-CN',
        user: { id: user.userId, name: 'User' },
        customization: { download: true, forcesave: false },
      },
    };
    if (jwtSecret) config.token = jwt.sign(config, jwtSecret);
    return res.json({ apiJsUrl, config });
  }

  @Get('preview-config')
  async previewConfig(@Res() res: Response) {
    const mode = process.env.OFFICE_PREVIEW_MODE || 'msviewer';
    return res.json({ mode });
  }

  @Get('oo-proxy')
  async ooProxy(@Req() req: Request, @Res() res: Response, @Query('url') cosUrl = '', @Query('sig') sig = '') {
    const jwtSecret = process.env.ONLYOFFICE_JWT_SECRET || 'oo-proxy-sig';
    const expected = crypto.createHmac('sha256', jwtSecret).update(cosUrl || '').digest('hex').slice(0, 32);
    console.log('[oo-proxy] request cosUrl:', cosUrl?.slice(0, 80), 'sig_ok:', sig === expected);
    if (!cosUrl || sig !== expected) {
      console.warn('[oo-proxy] sig mismatch, expected:', expected, 'got:', sig);
      return res.status(403).end('Forbidden');
    }
    const fetchUrl = (url: string, redirects = 5) => {
      const mod: any = url.startsWith('https') ? require('https') : require('http');
      mod.get(url, (upstream: any) => {
        const status: number = upstream.statusCode || 200;
        if ([301, 302, 307, 308].includes(status) && upstream.headers.location && redirects > 0) {
          upstream.resume();
          console.log('[oo-proxy] redirect ->', upstream.headers.location);
          return fetchUrl(upstream.headers.location, redirects - 1);
        }
        console.log('[oo-proxy] COS status:', status, 'content-type:', upstream.headers['content-type']);
        if (!res.headersSent) {
          res.status(status);
          res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/octet-stream');
          if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
        res.on('close', () => { try { upstream.destroy(); } catch {} });
        upstream.pipe(res);
        upstream.on('error', (e: any) => {
          console.error('[oo-proxy] upstream error:', e.message);
          try { if (!res.writableEnded) res.end(); } catch {}
        });
      }).on('error', (e: any) => {
        console.error('[oo-proxy] request error:', e.message);
        try {
          if (!res.headersSent) res.status(502).end();
          else if (!res.writableEnded) res.end();
        } catch {}
      });
    };
    fetchUrl(cosUrl);
  }

  @Get('cos-proxy')
  async cosProxy(@Req() req: Request, @Res() res: Response, @Query('url') cosUrl = '') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });
    if (!cosUrl) return res.status(400).json({ error: '缺少url参数' });
    const fetchUrl = (url: string, redirects = 5) => {
      const mod: any = url.startsWith('https') ? require('https') : require('http');
      mod.get(url, (upstream: any) => {
        const status: number = upstream.statusCode || 200;
        if ([301, 302, 307, 308].includes(status) && upstream.headers.location && redirects > 0) {
          upstream.resume();
          return fetchUrl(upstream.headers.location, redirects - 1);
        }
        if (!res.headersSent) {
          res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/octet-stream');
          if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.setHeader('Access-Control-Allow-Origin', '*');
        }
        res.on('close', () => { try { upstream.destroy(); } catch {} });
        upstream.pipe(res);
        upstream.on('error', () => { try { if (!res.writableEnded) res.end(); } catch {} });
      }).on('error', () => { try { if (!res.headersSent) res.status(502).end(); else if (!res.writableEnded) res.end(); } catch {} });
    };
    try {
      fetchUrl(cosUrl);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  }

  @Post('convert-html')
  async convertHtml(@Req() req: Request, @Res() res: Response, @Body() body: { html: string; format: string; fileName?: string; space?: string; path?: string }, @Query('space') space = 'personal') {
    const user = await this.resolveUser(req);
    if (!user) return res.status(401).json({ error: '未登录' });

    const { html = '', format = 'word', fileName: clientFileName } = body;
    const targetSpace = body.space || space || 'personal';
    const targetPath = body.path || '';
    const timestamp = Date.now();

    try {
      let fileBuffer: Buffer;
      let fileName: string;
      let mimeType: string;

      const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
      const bodyContent = bodyMatch ? bodyMatch[1].trim() : html;

      const resolveUniqueName = async (candidate: string): Promise<string> => {
        const m = candidate.match(/^(.+_\d{8})_(\d{3})(\.[^.]+)$/);
        if (!m) return candidate;
        const [, base, , ext] = m;
        let counter = parseInt(m[2], 10);
        let name = candidate;
        while (true) {
          const exists = await this.prisma.cosFile.findFirst({ where: { userId: user.userId, fileName: name } });
          if (!exists) return name;
          counter++;
          name = `${base}_${String(counter).padStart(3, '0')}${ext}`;
        }
      };

      if (format === 'word') {
        const styleBlocks: string[] = [];
        const styleRe = /<style[^>]*>[\s\S]*?<\/style>/gi;
        let sm: RegExpExecArray | null;
        while ((sm = styleRe.exec(html)) !== null) styleBlocks.push(sm[0]);
        const inlineStyles = styleBlocks.join('\n');
        const officeHtml = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word'><head><meta charset='utf-8'>${inlineStyles}<style>body{font-family:'微软雅黑',Arial,sans-serif;font-size:12pt;line-height:1.8;margin:2cm;}</style></head><body>${bodyContent}</body></html>`;
        fileBuffer = Buffer.from(officeHtml, 'utf-8');
        fileName = await resolveUniqueName(clientFileName || `文档_${timestamp}.doc`);
        mimeType = 'application/msword';
      } else if (format === 'html') {
        fileBuffer = Buffer.from(html, 'utf-8');
        fileName = await resolveUniqueName(clientFileName || `页面_${timestamp}.html`);
        mimeType = 'text/html';
      } else if (format === 'pdf') {
        const candidates = [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/usr/bin/google-chrome',
          '/usr/bin/chromium-browser',
          '/usr/bin/chromium',
        ];
        const chromePath = candidates.find((p) => fs.existsSync(p)) || '';
        if (!chromePath) {
          return res.json({ ok: false, error: '未找到 Chrome/Chromium，无法生成 PDF' });
        }
        const puppeteer = require('puppeteer-core');
        const browser = await puppeteer.launch({
          executablePath: chromePath,
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
          headless: true,
        });
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 });
        const pdfBuf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '20mm', bottom: '20mm', left: '15mm', right: '15mm' } });
        await browser.close();
        fileBuffer = Buffer.from(pdfBuf);
        fileName = await resolveUniqueName(clientFileName || `文档_${timestamp}.pdf`);
        mimeType = 'application/pdf';
      } else {
        return res.json({ ok: false, error: `不支持的格式: ${format}` });
      }

      fileName = path.basename(fileName);
      const relPath = targetPath ? `${targetPath}/${fileName}` : fileName;
      const cosKey = this.cosService.buildCosKey(user.projectId, user.userId, targetSpace, relPath);
      const cosUrl = await this.cosService.putBuffer(cosKey, fileBuffer, mimeType);
      const ext = fileName.split('.').pop() || '';
      await this.cosService.saveFileRecord(user.userId, {
        fileName, fileSize: fileBuffer.length, fileType: ext,
        cosKey, cosUrl, space: targetSpace, mimeType,
        projectId: user.projectId, relPath,
      });

      return res.json({ ok: true, fileName, size: fileBuffer.length, cosUrl, path: relPath, space: targetSpace });
    } catch (e: any) {
      return res.json({ ok: false, error: e.message });
    }
  }

  @Post('editor-callback')
  async editorCallback(@Req() req: Request, @Res() res: Response, @Query('space') space = 'personal', @Query('path') relPath = '', @Body() body: any) {
    console.log('[editor-callback] status=%s key=%s url=%s', body?.status, body?.key, body?.url);
    if (body?.status !== 2 && body?.status !== 6) {
      return res.json({ error: 0 });
    }
    const queryToken = (req.query?.token as string) || '';
    let user: { userId: string; projectId: string } | null = null;
    try { user = queryToken ? jwt.verify(queryToken, process.env.JWT_SECRET || 'openoffice-jwt-secret') as any : null; } catch (e: any) { console.error('[editor-callback] JWT verify failed:', e.message); user = null; }
    if (!user) { console.error('[editor-callback] No user resolved, returning error=1'); return res.json({ error: 1 }); }
    try {
      let fileUrl: string = body.url;
      try {
        const onlyofficeBase = process.env.ONLYOFFICE_URL || 'http://localhost:18790';
        const internal = new URL(fileUrl);
        const external = new URL(onlyofficeBase);
        internal.protocol = external.protocol;
        internal.hostname = external.hostname;
        internal.port = external.port;
        fileUrl = internal.toString();
      } catch { /* keep original if URL parsing fails */ }

      // Download edited file from OnlyOffice and upload to COS
      const fileBuffer = await new Promise<Buffer>((resolve, reject) => {
        const mod: any = fileUrl.startsWith('https') ? require('https') : require('http');
        mod.get(fileUrl, (upstream: any) => {
          const chunks: Buffer[] = [];
          upstream.on('data', (c: Buffer) => chunks.push(c));
          upstream.on('end', () => resolve(Buffer.concat(chunks)));
          upstream.on('error', reject);
        }).on('error', reject);
      });

      const cosKey = this.cosService.buildCosKey(user.projectId || '', user.userId, space, relPath);
      const mt = (mime.lookup(relPath) as string) || 'application/octet-stream';
      console.log('[editor-callback] Saving to COS: key=%s size=%d mime=%s', cosKey, fileBuffer.length, mt);
      await this.cosService.putBuffer(cosKey, fileBuffer, mt);
      console.log('[editor-callback] COS save success');

      // Update DB record size
      await this.prisma.cosFile.updateMany({
        where: { cosKey },
        data: { fileSize: fileBuffer.length },
      });

      return res.json({ error: 0 });
    } catch (err: any) {
      console.error('[editor-callback] error:', err.message);
      return res.json({ error: 1 });
    }
  }
}
