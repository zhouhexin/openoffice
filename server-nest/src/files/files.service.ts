import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as path from 'path';
import * as fs from 'fs';
import * as mime from 'mime-types';
import { v4 as uuid } from 'uuid';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { PdfExtractService } from '../pdf/pdf-extract.service';

@Injectable()
export class FilesService {
  private storageRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfExtractService: PdfExtractService,
  ) {
    this.storageRoot = path.resolve(__dirname, '../../../../storage');
  }

  userDir(userId: string): string {
    const dir = path.join(this.storageRoot, 'users', userId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  resolveItemPath(userId: string, fileId: string, name: string): string {
    const base = this.userDir(userId);
    return path.join(base, name);
  }

  async listFiles(userId: string, parentId = '') {
    const items = await this.prisma.localFile.findMany({
      where: { userId, parentId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    return { items: items.map((f) => this.mapFile(f)) };
  }

  async getFile(userId: string, fileId: string) {
    const f = await this.prisma.localFile.findFirst({ where: { id: fileId, userId } });
    if (!f) return null;
    return this.mapFile(f);
  }

  async createFolder(userId: string, name: string, parentId = '') {
    const existing = await this.prisma.localFile.findFirst({ where: { userId, parentId, name, type: 'folder' } });
    if (existing) return this.mapFile(existing);

    const f = await this.prisma.localFile.create({
      data: { id: uuid(), userId, parentId, name, type: 'folder', format: '', filePath: '', fileSize: 0, mimeType: '' },
    });
    return this.mapFile(f);
  }

  async saveUploadedFile(userId: string, parentId: string, originalName: string, tempPath: string, size: number) {
    const ext = path.extname(originalName).toLowerCase().replace('.', '');
    const mimeType = mime.lookup(originalName) || 'application/octet-stream';
    const destDir = this.userDir(userId);
    const fileName = `${uuid()}_${originalName}`;
    const destPath = path.join(destDir, fileName);
    fs.renameSync(tempPath, destPath);

    const f = await this.prisma.localFile.create({
      data: {
        id: uuid(), userId, parentId: parentId || '', name: originalName,
        type: 'file', format: ext, filePath: destPath,
        fileSize: size, mimeType,
      },
    });
    return this.mapFile(f);
  }

  getFilePath(filePath: string): string | null {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return filePath;
  }

  async getFileRecord(userId: string, fileId: string) {
    return this.prisma.localFile.findFirst({ where: { id: fileId, userId } });
  }

  async renameItem(userId: string, fileId: string, name: string) {
    const f = await this.prisma.localFile.update({
      where: { id: fileId },
      data: { name },
    });
    return this.mapFile(f);
  }

  async moveItem(userId: string, fileId: string, newParentId: string) {
    const f = await this.prisma.localFile.update({
      where: { id: fileId },
      data: { parentId: newParentId },
    });
    return this.mapFile(f);
  }

  async deleteItem(userId: string, fileId: string) {
    const f = await this.prisma.localFile.findFirst({ where: { id: fileId, userId } });
    if (!f) return { ok: false };

    if (f.type === 'file' && f.filePath && fs.existsSync(f.filePath)) {
      fs.unlinkSync(f.filePath);
    }
    if (f.type === 'folder') {
      await this.deleteFolderRecursive(userId, fileId);
    }
    await this.prisma.localFile.delete({ where: { id: fileId } });
    return { ok: true };
  }

  private async deleteFolderRecursive(userId: string, parentId: string) {
    const children = await this.prisma.localFile.findMany({ where: { userId, parentId } });
    for (const child of children) {
      if (child.type === 'file' && child.filePath && fs.existsSync(child.filePath)) {
        fs.unlinkSync(child.filePath);
      }
      if (child.type === 'folder') {
        await this.deleteFolderRecursive(userId, child.id);
      }
      await this.prisma.localFile.delete({ where: { id: child.id } });
    }
  }

  async parseFileContent(userId: string, fileId: string): Promise<{ content: any; ext: string } | null> {
    const record = await this.prisma.localFile.findFirst({ where: { id: fileId, userId } });
    if (!record || record.type === 'folder') return null;

    const filePath = record.filePath;
    if (!filePath || !fs.existsSync(filePath)) return null;

    const ext = record.format?.toLowerCase() || '';

    try {
      if (ext === 'docx') {
        const buf = fs.readFileSync(filePath);
        const result = await mammoth.extractRawText({ buffer: buf });
        return { ext, content: { text: result.value, type: 'docx' } };
      }

      if (ext === 'xlsx' || ext === 'xls') {
        const workbook = XLSX.readFile(filePath);
        const sheets: Record<string, any[][]> = {};
        for (const name of workbook.SheetNames) {
          sheets[name] = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 });
        }
        return { ext, content: { sheets, sheetNames: workbook.SheetNames, type: 'xlsx' } };
      }

      if (ext === 'pptx') {
        const buf = fs.readFileSync(filePath);
        const zip = await JSZip.loadAsync(buf);
        const slides: string[] = [];
        const slideFiles = Object.keys(zip.files)
          .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
          .sort();
        for (const sf of slideFiles) {
          const xml = await zip.files[sf].async('string');
          const text = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          slides.push(text);
        }
        return { ext, content: { slides, type: 'pptx' } };
      }

      if (ext === 'pdf') {
        const buf = fs.readFileSync(filePath);
        const text = await this.pdfExtractService.extractTextFromBuffer(buf, record.name);
        return { ext, content: { text: text || '', type: 'pdf' } };
      }

      if (['txt', 'md', 'html', 'htm', 'json', 'csv', 'xml', 'js', 'ts', 'css'].includes(ext)) {
        const text = fs.readFileSync(filePath, 'utf-8');
        return { ext, content: { text, type: 'text' } };
      }
    } catch (e) {
      return { ext, content: { error: String(e), type: 'error' } };
    }

    return { ext, content: { type: 'binary', message: '该文件类型暂不支持预览' } };
  }

  private mapFile(f: any) {
    return {
      id: f.id, name: f.name, type: f.type, format: f.format,
      fileSize: f.fileSize, mimeType: f.mimeType, parentId: f.parentId,
      createdAt: f.createdAt, updatedAt: f.updatedAt,
    };
  }
}
