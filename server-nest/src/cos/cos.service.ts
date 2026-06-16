import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as COS from 'cos-nodejs-sdk-v5';
import { v4 as uuid } from 'uuid';
import * as path from 'path';
import * as fs from 'fs';
import * as mime from 'mime-types';

export interface CosListItem {
  name: string;
  type: 'file' | 'directory';
  size?: number;
  mimeType?: string;
  modifiedAt?: string;
  cosKey?: string;
  cosUrl?: string;
}

@Injectable()
export class CosService {
  private readonly logger = new Logger(CosService.name);
  private cos: any;
  private bucket: string;
  private region: string;
  private uploadDir: string;

  constructor(private readonly prisma: PrismaService) {
    this.bucket = process.env.COS_BUCKET || '';
    this.region = process.env.COS_REGION || 'ap-beijing';
    this.uploadDir = process.env.COS_UPLOAD_DIR || 'OpenOffice';
    this.cos = new (COS as any)({
      SecretId: process.env.COS_SECRET_ID || '',
      SecretKey: process.env.COS_SECRET_KEY || '',
    });
  }

  buildCosKey(projectId: string, userId: string, space: string, relPath: string): string {
    const prefix = space === 'shared'
      ? `${this.uploadDir}/${projectId}/shared`
      : `${this.uploadDir}/${projectId}/users/${userId}`;
    const clean = relPath.replace(/^\/+/, '');
    return clean ? `${prefix}/${clean}` : prefix;
  }

  buildCosPrefix(projectId: string, userId: string, space: string, dirPath: string): string {
    const key = this.buildCosKey(projectId, userId, space, dirPath);
    return key.endsWith('/') ? key : `${key}/`;
  }

  cosUrl(cosKey: string): string {
    return `https://${this.bucket}.cos.${this.region}.myqcloud.com/${cosKey}`;
  }

  // ── Upload file to COS ────────────────────────────────────────────────
  async uploadToCos(localPath: string, cosKey: string, mimeType?: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.cos.putObject(
        {
          Bucket: this.bucket,
          Region: this.region,
          Key: cosKey,
          Body: fs.createReadStream(localPath),
          ContentLength: fs.statSync(localPath).size,
          ContentType: mimeType || (mime.lookup(cosKey) as string) || 'application/octet-stream',
        },
        (err: any) => {
          if (err) {
            this.logger.error(`uploadToCos failed: ${cosKey}`, err);
            return reject(err);
          }
          resolve(this.cosUrl(cosKey));
        },
      );
    });
  }

  // ── Upload buffer directly to COS ─────────────────────────────────────
  async putBuffer(cosKey: string, buffer: Buffer, mimeType?: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.cos.putObject(
        {
          Bucket: this.bucket,
          Region: this.region,
          Key: cosKey,
          Body: buffer,
          ContentLength: buffer.length,
          ContentType: mimeType || (mime.lookup(cosKey) as string) || 'application/octet-stream',
        },
        (err: any) => {
          if (err) return reject(err);
          resolve(this.cosUrl(cosKey));
        },
      );
    });
  }

  // ── Download object as Buffer ─────────────────────────────────────────
  async getObjectBuffer(cosKey: string): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      this.cos.getObject(
        { Bucket: this.bucket, Region: this.region, Key: cosKey, Output: undefined as any },
        (err: any, data: any) => {
          if (err) return reject(err);
          resolve(data.Body);
        },
      );
    });
  }

  // ── Delete from COS ───────────────────────────────────────────────────
  async deleteFromCos(cosKey: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.cos.deleteObject(
        { Bucket: this.bucket, Region: this.region, Key: cosKey },
        (err: any) => {
          if (err) {
            this.logger.warn(`deleteFromCos failed: ${cosKey}`, err);
            return reject(err);
          }
          resolve();
        },
      );
    });
  }

  // ── Delete all objects under a prefix (recursive) ─────────────────────
  async deletePrefix(prefix: string): Promise<number> {
    let deleted = 0;
    let marker = '';
    while (true) {
      const data: any = await new Promise((resolve, reject) => {
        this.cos.getBucket(
          { Bucket: this.bucket, Region: this.region, Prefix: prefix, MaxKeys: 1000, Marker: marker },
          (err: any, d: any) => (err ? reject(err) : resolve(d)),
        );
      });
      const keys = (data.Contents || []).map((c: any) => ({ Key: c.Key }));
      if (keys.length === 0) break;
      await new Promise<void>((resolve, reject) => {
        this.cos.deleteMultipleObject(
          { Bucket: this.bucket, Region: this.region, Objects: keys, Quiet: true },
          (err: any) => (err ? reject(err) : resolve()),
        );
      });
      deleted += keys.length;
      if (!data.IsTruncated) break;
      marker = data.NextMarker || '';
    }
    return deleted;
  }

  // ── List COS prefix (simulated directory listing) ─────────────────────
  async listCosPrefix(prefix: string): Promise<CosListItem[]> {
    return new Promise<CosListItem[]>((resolve, reject) => {
      this.cos.getBucket(
        {
          Bucket: this.bucket,
          Region: this.region,
          Prefix: prefix,
          Delimiter: '/',
          MaxKeys: 1000,
        },
        (err: any, data: any) => {
          if (err) return reject(err);
          const items: CosListItem[] = [];
          // Sub-directories (CommonPrefixes)
          for (const cp of data.CommonPrefixes || []) {
            const dirName = cp.Prefix.slice(prefix.length).replace(/\/$/, '');
            if (dirName && dirName !== '.keep') {
              items.push({ name: dirName, type: 'directory' });
            }
          }
          // Files (Contents)
          for (const obj of data.Contents || []) {
            const relKey = obj.Key.slice(prefix.length);
            if (!relKey || relKey === '.keep' || relKey.endsWith('/')) continue;
            const mt = (mime.lookup(relKey) as string) || 'application/octet-stream';
            items.push({
              name: relKey,
              type: 'file',
              size: parseInt(obj.Size, 10) || 0,
              mimeType: mt,
              modifiedAt: obj.LastModified,
              cosKey: obj.Key,
              cosUrl: this.cosUrl(obj.Key),
            });
          }
          resolve(items);
        },
      );
    });
  }

  // ── List ALL files under prefix (flat, no delimiter — recursive) ──────
  async listAllFiles(prefix: string, maxKeys = 200): Promise<{ key: string; name: string; size: number }[]> {
    return new Promise((resolve, reject) => {
      this.cos.getBucket(
        { Bucket: this.bucket, Region: this.region, Prefix: prefix, MaxKeys: maxKeys },
        (err: any, data: any) => {
          if (err) return reject(err);
          const files: { key: string; name: string; size: number }[] = [];
          for (const obj of data.Contents || []) {
            const relKey = obj.Key.slice(prefix.length);
            if (!relKey || relKey === '.keep' || relKey.endsWith('/')) continue;
            files.push({ key: obj.Key, name: relKey, size: parseInt(obj.Size, 10) || 0 });
          }
          resolve(files);
        },
      );
    });
  }

  // ── Generate presigned download URL ───────────────────────────────────
  async getPresignedUrl(cosKey: string, expires = 3600): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.cos.getObjectUrl(
        { Bucket: this.bucket, Region: this.region, Key: cosKey, Sign: true, Expires: expires },
        (err: any, data: any) => {
          if (err) return reject(err);
          resolve(data.Url);
        },
      );
    });
  }

  // ── Copy object in COS ────────────────────────────────────────────────
  async copyObject(srcKey: string, destKey: string): Promise<void> {
    const encodedSrcKey = srcKey.split('/').map(s => encodeURIComponent(s)).join('/');
    const copySource = `${this.bucket}.cos.${this.region}.myqcloud.com/${encodedSrcKey}`;
    return new Promise<void>((resolve, reject) => {
      this.cos.putObjectCopy(
        { Bucket: this.bucket, Region: this.region, Key: destKey, CopySource: copySource },
        (err: any) => (err ? reject(err) : resolve()),
      );
    });
  }

  // ── Upload local temp file to COS + save DB record ────────────────────
  async uploadLocalFile(
    userId: string,
    localFilePath: string,
    fileName: string,
    fileSize: number,
    mimeType: string,
    space = 'personal',
    opts?: { projectId?: string; relPath?: string },
  ) {
    const projectId = opts?.projectId || '';
    const relPath = opts?.relPath || fileName;
    const cosKey = this.buildCosKey(projectId, userId, space, relPath);

    let cosUrlResult: string;
    try {
      cosUrlResult = await this.uploadToCos(localFilePath, cosKey, mimeType);
    } finally {
      try { fs.unlinkSync(localFilePath); } catch {}
    }

    const ext = fileName.split('.').pop() || '';
    return this.saveFileRecord(userId, {
      fileName, fileSize, fileType: ext,
      cosKey, cosUrl: cosUrlResult, space, mimeType,
      projectId, relPath,
    });
  }

  // ── Save DB record ────────────────────────────────────────────────────
  async saveFileRecord(userId: string, opts: {
    fileName: string; fileSize: number; fileType: string;
    cosKey: string; cosUrl: string; space?: string; mimeType?: string;
    projectId?: string; relPath?: string;
  }) {
    const f = await this.prisma.cosFile.create({
      data: {
        id: uuid(),
        userId,
        projectId: opts.projectId || '',
        fileName: opts.fileName,
        relPath: opts.relPath || opts.fileName,
        fileSize: opts.fileSize,
        fileType: opts.fileType,
        cosKey: opts.cosKey,
        cosUrl: opts.cosUrl,
        space: opts.space || 'personal',
        mimeType: opts.mimeType || 'application/octet-stream',
      },
    });
    return { id: f.id, fileName: f.fileName, cosUrl: f.cosUrl, fileSize: f.fileSize, createdAt: f.createdAt };
  }

  // ── Delete file (COS + DB) ────────────────────────────────────────────
  async deleteFile(userId: string, fileId: string) {
    const f = await this.prisma.cosFile.findFirst({ where: { id: fileId, userId } });
    if (!f) return { ok: false };
    if (f.cosKey) {
      try { await this.deleteFromCos(f.cosKey); } catch {}
    }
    await this.prisma.cosFile.delete({ where: { id: fileId } });
    return { ok: true };
  }

  // ── Delete file by cosKey (COS + DB) ──────────────────────────────────
  async deleteFileByCosKey(cosKey: string) {
    try { await this.deleteFromCos(cosKey); } catch {}
    await this.prisma.cosFile.deleteMany({ where: { cosKey } });
    return { ok: true };
  }

  // ── Ensure project directory structure in COS ───────────────────────────
  async ensureProjectDirs(projectId: string): Promise<void> {
    if (!projectId) return;
    const dirs = [
      `${this.uploadDir}/${projectId}/shared/.keep`,
      `${this.uploadDir}/${projectId}/users/.keep`,
    ];
    for (const key of dirs) {
      try { await this.putBuffer(key, Buffer.alloc(0)); } catch (e) {
        this.logger.warn(`ensureProjectDirs: failed to create ${key}`, e);
      }
    }
    this.logger.log(`ensureProjectDirs: initialized COS dirs for project ${projectId}`);
  }

  // ── Ensure user personal directory in COS ───────────────────────────────
  async ensureUserDir(projectId: string, userId: string): Promise<void> {
    if (!projectId || !userId) return;
    const key = `${this.uploadDir}/${projectId}/users/${userId}/.keep`;
    try { await this.putBuffer(key, Buffer.alloc(0)); } catch (e) {
      this.logger.warn(`ensureUserDir: failed to create ${key}`, e);
    }
  }
}
