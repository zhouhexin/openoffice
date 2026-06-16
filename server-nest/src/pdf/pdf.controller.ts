import { Controller, Post, Body, Res, Req, UseGuards } from '@nestjs/common';
import { Response, Request } from 'express';
import * as jwt from 'jsonwebtoken';

function findChromePath(): string {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ];
  const fs = require('fs');
  return candidates.find((p) => fs.existsSync(p)) || '';
}

@Controller('api/pdf')
export class PdfController {
  @Post('from-html')
  async fromHtml(@Req() req: Request, @Res() res: Response, @Body() body: { html: string; filename?: string }) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) return res.status(401).json({ error: '未登录' });
    try {
      jwt.verify(token, process.env.JWT_SECRET || 'openoffice_secret');
    } catch {
      return res.status(401).json({ error: 'token无效' });
    }

    const chromePath = findChromePath();
    if (!chromePath) {
      return res.status(500).json({ message: '未找到 Chrome/Chromium，无法生成 PDF。请安装 Google Chrome。' });
    }

    try {
      const puppeteer = require('puppeteer-core');
      const browser = await puppeteer.launch({
        executablePath: chromePath,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        headless: true,
      });
      const page = await browser.newPage();
      await page.setContent(body.html || '', { waitUntil: 'networkidle0', timeout: 30000 });
      const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '20mm', bottom: '20mm', left: '15mm', right: '15mm' } });
      await browser.close();

      const filename = body.filename || 'document.pdf';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      return res.send(Buffer.from(pdfBuffer));
    } catch (e: any) {
      return res.status(500).json({ message: `PDF生成失败: ${e.message}` });
    }
  }
}
