import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

@Injectable()
export class PdfExtractService {
  private readonly logger = new Logger(PdfExtractService.name);
  private nodePackageAvailable: boolean | null = null;
  private cliAvailable: boolean | null = null;

  async extractTextFromBuffer(buf: Buffer, fileName = 'document.pdf'): Promise<string | null> {
    const openDataLoaderText = await this.extractWithOpenDataLoader(buf, fileName);
    if (openDataLoaderText) return openDataLoaderText;
    return this.extractWithPdfJs(buf, fileName);
  }

  async extractWithOpenDataLoader(buf: Buffer, fileName = 'document.pdf'): Promise<string | null> {
    if (process.env.OPENDATALOADER_PDF_ENABLED === 'false') return null;
    if (!buf || buf.length === 0) return null;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openoffice-pdf-'));
    const safeName = this.safePdfName(fileName);
    const pdfPath = path.join(tmpDir, safeName);

    try {
      fs.writeFileSync(pdfPath, buf);
      const packageText = await this.convertWithNodePackage(pdfPath);
      if (packageText) return packageText;
      const cliText = await this.convertWithCli(pdfPath);
      if (cliText) return cliText;
      return null;
    } catch (err: any) {
      this.logger.warn(`OpenDataLoader PDF extraction failed for ${fileName}: ${err.message}`);
      return null;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  async extractWithPdfJs(buf: Buffer, fileName = 'document.pdf'): Promise<string | null> {
    try {
      const pdfjsLib = await this.loadPdfJs();
      const bufCopy = Buffer.from(buf);
      const uint8 = new Uint8Array(bufCopy.buffer, bufCopy.byteOffset, bufCopy.byteLength);
      const pdfDoc = await pdfjsLib.getDocument({ data: uint8, useSystemFonts: true }).promise;
      const parts: string[] = [];
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const tc = await page.getTextContent();
        parts.push(tc.items.map((item: any) => item.str || '').join(' '));
      }
      await pdfDoc.destroy();
      return this.normalizeText(parts.join('\n'));
    } catch (err: any) {
      this.logger.warn(`pdfjs extraction failed for ${fileName}: ${err.message}`);
      return null;
    }
  }

  private async convertWithNodePackage(pdfPath: string): Promise<string | null> {
    if (this.nodePackageAvailable === false) return null;
    let mod: any;
    try {
      mod = await (Function('m', 'return import(m)')('@opendataloader/pdf') as Promise<any>);
      this.nodePackageAvailable = true;
    } catch (err: any) {
      this.nodePackageAvailable = false;
      if (!String(err.message || '').includes('Cannot find')) {
        this.logger.warn(`Failed to load @opendataloader/pdf: ${err.message}`);
      }
      return null;
    }

    try {
      const output = await mod.convert(pdfPath, this.openDataLoaderOptions());
      return this.normalizeText(output);
    } catch (err: any) {
      this.logger.warn(`@opendataloader/pdf conversion failed: ${err.message}`);
      return null;
    }
  }

  private async convertWithCli(pdfPath: string): Promise<string | null> {
    const command = process.env.OPENDATALOADER_PDF_CMD || 'opendataloader-pdf';
    if (!process.env.OPENDATALOADER_PDF_CMD && this.cliAvailable === false) return null;

    try {
      const { stdout } = await execFileAsync(command, this.openDataLoaderArgs(pdfPath), {
        timeout: Number(process.env.OPENDATALOADER_PDF_TIMEOUT_MS || 120000),
        maxBuffer: Number(process.env.OPENDATALOADER_PDF_MAX_BUFFER || 20 * 1024 * 1024),
      });
      this.cliAvailable = true;
      return this.normalizeText(stdout);
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        this.cliAvailable = false;
        return null;
      }
      this.logger.warn(`opendataloader-pdf CLI conversion failed: ${err.message}`);
      return null;
    }
  }

  private openDataLoaderOptions() {
    return {
      format: 'markdown',
      quiet: true,
      toStdout: true,
      imageOutput: 'off',
      useStructTree: true,
      tableMethod: 'cluster',
      readingOrder: 'xycut',
      markdownPageSeparator: '\n\n--- 第 %page-number% 页 ---\n\n',
      threads: process.env.OPENDATALOADER_PDF_THREADS || undefined,
    };
  }

  private openDataLoaderArgs(pdfPath: string): string[] {
    const args = [
      pdfPath,
      '--format', 'markdown',
      '--to-stdout',
      '--quiet',
      '--image-output', 'off',
      '--use-struct-tree',
      '--table-method', 'cluster',
      '--reading-order', 'xycut',
      '--markdown-page-separator', '\n\n--- 第 %page-number% 页 ---\n\n',
    ];
    if (process.env.OPENDATALOADER_PDF_THREADS) {
      args.push('--threads', process.env.OPENDATALOADER_PDF_THREADS);
    }
    return args;
  }

  private async loadPdfJs(): Promise<any> {
    const pdfToImgPath = require.resolve('pdf-to-img');
    const pdfjsPath = path.join(
      path.dirname(pdfToImgPath),
      '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs',
    );
    return Function('p', 'return import(p)')(pdfjsPath) as Promise<any>;
  }

  private normalizeText(text: string): string | null {
    const cleaned = (text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u0000/g, ' ')
      .replace(/--\s*\d+\s+of\s+\d+\s*--/g, '')
      .trim();
    if (cleaned.length < 5) return null;
    return cleaned.slice(0, 200000);
  }

  private safePdfName(fileName: string): string {
    const baseName = path.basename(fileName || 'document.pdf').replace(/[\\/:*?"<>|]/g, '_');
    return baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`;
  }
}
