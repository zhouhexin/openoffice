import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import { WikiLlmService } from './wiki-llm.service';
import { WikiService } from './wiki.service';

interface WatchConfig {
  projectId: string;
  userId: string;
  scope: string;
  space: string;
  intervalMs: number;
}

interface FileChangeRecord {
  filePath: string;
  previousModified: string | null;
  currentModified: string;
  status: 'pending' | 'relearning' | 'done' | 'error';
}

@Injectable()
export class WikiWatchService {
  private readonly logger = new Logger(WikiWatchService.name);
  private timers = new Map<string, NodeJS.Timeout>();
  private fileModifiedCache = new Map<string, Map<string, string>>(); // watchKey → (filePath → lastModified)
  private changeLog: FileChangeRecord[] = [];

  constructor(
    private prisma: PrismaService,
    private cosService: CosService,
    private wikiLlmService: WikiLlmService,
    private wikiService: WikiService,
  ) {}

  private watchKey(cfg: WatchConfig): string {
    return `${cfg.projectId}:${cfg.userId}:${cfg.scope}`;
  }

  isWatching(projectId: string, userId: string, scope: string): boolean {
    return this.timers.has(`${projectId}:${userId}:${scope}`);
  }

  getStatus(projectId: string, userId: string, scope: string): {
    watching: boolean;
    lastCheck: string | null;
    pendingChanges: number;
    recentChanges: FileChangeRecord[];
  } {
    const key = `${projectId}:${userId}:${scope}`;
    const watching = this.timers.has(key);
    const recent = this.changeLog
      .filter(c => c.filePath.includes(projectId) || watching)
      .slice(-20);
    const pending = recent.filter(c => c.status === 'pending').length;
    return { watching, lastCheck: null, pendingChanges: pending, recentChanges: recent };
  }

  async startWatch(
    projectId: string,
    userId: string,
    scope: string,
    intervalMs = 5 * 60 * 1000,
  ): Promise<{ ok: boolean; message: string }> {
    const space = scope === 'user' ? 'personal' : 'shared';
    const cfg: WatchConfig = { projectId, userId, scope, space, intervalMs };
    const key = this.watchKey(cfg);

    if (this.timers.has(key)) {
      return { ok: true, message: '文件监听已在运行中' };
    }

    // Initialize cache with current file state
    await this.refreshFileCache(cfg);

    // Start polling
    const timer = setInterval(() => this.pollForChanges(cfg), intervalMs);
    this.timers.set(key, timer);

    this.logger.log(`Started file watch for ${key}, interval=${intervalMs}ms`);
    return { ok: true, message: `文件监听已启动，每 ${Math.round(intervalMs / 1000)} 秒检查一次` };
  }

  stopWatch(projectId: string, userId: string, scope: string): { ok: boolean; message: string } {
    const key = `${projectId}:${userId}:${scope}`;
    const timer = this.timers.get(key);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(key);
      this.logger.log(`Stopped file watch for ${key}`);
      return { ok: true, message: '文件监听已停止' };
    }
    return { ok: true, message: '文件监听未运行' };
  }

  async manualReingest(
    projectId: string,
    userId: string,
    scope: string,
    filePaths: string[],
  ): Promise<AsyncGenerator<{ type: string; data: any }>> {
    return this.wikiLlmService.ingestStreaming(projectId, userId, scope, filePaths);
  }

  // ── Internal Methods ──

  private async refreshFileCache(cfg: WatchConfig): Promise<void> {
    const key = this.watchKey(cfg);
    try {
      const prefix = this.cosService.buildCosPrefix(cfg.projectId, cfg.userId, cfg.space, '');
      const items = await this.cosService.listCosPrefix(prefix);
      const cache = new Map<string, string>();
      for (const item of items) {
        if (item.type === 'file' && item.modifiedAt) {
          cache.set(item.name, item.modifiedAt);
        }
      }
      this.fileModifiedCache.set(key, cache);
    } catch (err: any) {
      this.logger.error(`Failed to refresh file cache for ${key}: ${err.message}`);
    }
  }

  private async pollForChanges(cfg: WatchConfig): Promise<void> {
    const key = this.watchKey(cfg);
    const oldCache = this.fileModifiedCache.get(key) || new Map();

    try {
      const prefix = this.cosService.buildCosPrefix(cfg.projectId, cfg.userId, cfg.space, '');
      const items = await this.cosService.listCosPrefix(prefix);
      const newCache = new Map<string, string>();
      const changedFiles: string[] = [];
      const deletedFiles: string[] = [];

      for (const item of items) {
        if (item.type !== 'file' || !item.modifiedAt) continue;
        newCache.set(item.name, item.modifiedAt);

        const prev = oldCache.get(item.name);
        if (!prev) {
          // New file
          changedFiles.push(item.name);
          this.changeLog.push({
            filePath: item.name,
            previousModified: null,
            currentModified: item.modifiedAt,
            status: 'pending',
          });
        } else if (prev !== item.modifiedAt) {
          // Modified file
          changedFiles.push(item.name);
          this.changeLog.push({
            filePath: item.name,
            previousModified: prev,
            currentModified: item.modifiedAt,
            status: 'pending',
          });
        }
      }

      // Deletion detection: files in old cache but missing from new listing
      for (const [oldPath] of oldCache) {
        if (!newCache.has(oldPath)) {
          deletedFiles.push(oldPath);
        }
      }

      this.fileModifiedCache.set(key, newCache);

      // Trim change log
      if (this.changeLog.length > 200) {
        this.changeLog = this.changeLog.slice(-100);
      }

      if (changedFiles.length > 0) {
        this.logger.log(`Detected ${changedFiles.length} changed files for ${key}`);
        await this.triggerRelearn(cfg, changedFiles);
      }

      // Handle deleted files — mark associated pages as deprecated
      if (deletedFiles.length > 0) {
        this.logger.log(`Detected ${deletedFiles.length} deleted files for ${key}`);
        await this.handleDeletedFiles(cfg, deletedFiles);
      }
    } catch (err: any) {
      this.logger.error(`Poll error for ${key}: ${err.message}`);
    }
  }

  private async triggerRelearn(cfg: WatchConfig, filePaths: string[]): Promise<void> {
    // Update change log status
    for (const fp of filePaths) {
      const record = this.changeLog.find(c => c.filePath === fp && c.status === 'pending');
      if (record) record.status = 'relearning';
    }

    try {
      // Record old page paths before re-learning (for orphan cleanup)
      const oldPagePaths = new Set<string>();
      for (const fp of filePaths) {
        const paths = await this.wikiService.getSourceFilePagePaths(cfg.projectId, cfg.userId, cfg.scope, fp);
        paths.forEach(p => oldPagePaths.add(p));
      }

      // Use the non-streaming ingest for background processing
      const result = await this.wikiLlmService.ingest(cfg.projectId, cfg.userId, cfg.scope, filePaths);

      // Collect new page paths after re-learning
      const newPagePaths = new Set<string>();
      for (const fp of filePaths) {
        const paths = await this.wikiService.getSourceFilePagePaths(cfg.projectId, cfg.userId, cfg.scope, fp);
        paths.forEach(p => newPagePaths.add(p));
      }

      // Orphan detection: old paths not in new results → mark deprecated
      const orphanPaths: string[] = [];
      for (const op of oldPagePaths) {
        if (!newPagePaths.has(op)) orphanPaths.push(op);
      }
      if (orphanPaths.length > 0) {
        const orphanPages = await this.prisma.wikiPage.findMany({
          where: { path: { in: orphanPaths } },
          select: { id: true },
        });
        await this.wikiService.markPagesDeprecated(orphanPages.map(p => p.id));
        this.logger.log(`Marked ${orphanPages.length} orphaned pages as deprecated`);
      }

      for (const fp of filePaths) {
        const record = this.changeLog.find(c => c.filePath === fp && c.status === 'relearning');
        if (record) record.status = 'done';
      }

      await this.wikiService.addLog(cfg.projectId, cfg.userId, cfg.scope, 'watch_reingest',
        `文件变更自动重学习: ${filePaths.length} 个文件, 生成 ${result.pagesCreated} 个页面, ${orphanPaths.length} 个孤儿页面已标记`,
        { files: filePaths, pagesCreated: result.pagesCreated, orphanedPages: orphanPaths },
      );

      this.logger.log(`Re-learned ${filePaths.length} files → ${result.pagesCreated} pages`);
    } catch (err: any) {
      for (const fp of filePaths) {
        const record = this.changeLog.find(c => c.filePath === fp && c.status === 'relearning');
        if (record) record.status = 'error';
      }
      this.logger.error(`Re-learn failed: ${err.message}`);
    }
  }

  private async handleDeletedFiles(cfg: WatchConfig, deletedFiles: string[]): Promise<void> {
    let totalMarked = 0;
    for (const filePath of deletedFiles) {
      const pages = await this.wikiService.findPagesBySourceFile(cfg.projectId, cfg.userId, cfg.scope, filePath);
      if (pages.length > 0) {
        const marked = await this.wikiService.markPagesDeprecated(pages.map(p => p.id));
        totalMarked += marked;
      }
    }

    if (totalMarked > 0) {
      await this.wikiService.addLog(cfg.projectId, cfg.userId, cfg.scope, 'watch_delete',
        `源文件删除检测: ${deletedFiles.length} 个文件已删除, ${totalMarked} 个关联页面已标记为废弃`,
        { deletedFiles, pagesMarked: totalMarked },
      );
      this.logger.log(`Marked ${totalMarked} pages deprecated for ${deletedFiles.length} deleted files`);
    }
  }

  async getStalePages(projectId: string, userId: string, scope: string) {
    return this.wikiService.getDeprecatedPages(projectId, userId, scope);
  }
}
