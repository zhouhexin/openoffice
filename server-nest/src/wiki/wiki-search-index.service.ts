import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface WikiSearchHit {
  pageId: string;
  path: string;
  title: string;
  sourceFile: string | null;
  score: number;
  snippet: string;
}

export interface WikiSearchResult {
  hits: WikiSearchHit[];
  totalPages: number;
  indexedPages: number;
  keywords: string[];
  usedFallbackRebuild: boolean;
}

@Injectable()
export class WikiSearchIndexService implements OnModuleInit {
  private readonly logger = new Logger(WikiSearchIndexService.name);
  private schemaReady = false;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.ensureSchema();
  }

  async ensureSchema() {
    if (this.schemaReady) return;
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS wiki_search_index (
        id VARCHAR(64) NOT NULL PRIMARY KEY,
        page_id VARCHAR(64) NOT NULL,
        corpus_key VARCHAR(160) NOT NULL,
        project_id VARCHAR(64) NOT NULL DEFAULT '',
        user_id VARCHAR(64) NOT NULL DEFAULT '',
        scope VARCHAR(16) NOT NULL DEFAULT 'project',
        path VARCHAR(500) NOT NULL,
        title VARCHAR(500) NOT NULL DEFAULT '',
        source_file VARCHAR(500) NULL,
        page_type VARCHAR(64) NOT NULL DEFAULT 'other',
        keywords LONGTEXT NOT NULL,
        content LONGTEXT NOT NULL,
        content_hash VARCHAR(64) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_wiki_search_page_id (page_id),
        KEY idx_wiki_search_corpus (corpus_key),
        KEY idx_wiki_search_project_scope (project_id, scope),
        KEY idx_wiki_search_user_scope (user_id, scope),
        KEY idx_wiki_search_source (project_id, user_id, scope, source_file),
        FULLTEXT KEY ft_wiki_search (title, path, source_file, keywords, content)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS wiki_search_terms (
        id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        corpus_key VARCHAR(160) NOT NULL,
        term VARCHAR(120) NOT NULL,
        page_id VARCHAR(64) NOT NULL,
        weight FLOAT NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_wiki_term_page (corpus_key, term, page_id),
        KEY idx_wiki_terms_lookup (corpus_key, term, weight),
        KEY idx_wiki_terms_page (page_id),
        KEY idx_wiki_terms_corpus_page (corpus_key, page_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    this.schemaReady = true;
  }

  private scopeWhere(projectId: string, userId: string, scope: string) {
    return scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
  }

  private corpusKey(projectId: string, userId: string, scope: string) {
    return scope === 'user' ? `user:${userId}` : `project:${projectId}`;
  }

  private normalizeText(value?: string | null) {
    return String(value || '')
      .replace(/^---[\s\S]*?---/, ' ')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[\[\]#*_>`~|{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private extractTerms(text: string, maxTerms = 1200): string[] {
    const terms = new Set<string>();
    const normalized = this.normalizeText(text);
    const numbers = normalized.match(/\d{4}年?(?:Q[1-4])?|\d+(?:\.\d+)?%?/gi) || [];
    numbers.forEach(v => terms.add(v.toLowerCase()));

    const cjkRuns = normalized.match(/[\u4e00-\u9fff\u3400-\u4dbf]{2,}/g) || [];
    for (const run of cjkRuns) {
      if (run.length <= 20) terms.add(run);
      for (let len = 2; len <= Math.min(8, run.length); len++) {
        for (let i = 0; i <= run.length - len; i++) {
          terms.add(run.slice(i, i + len));
          if (terms.size >= maxTerms) return Array.from(terms);
        }
      }
    }

    normalized
      .split(/[\s\-/\\,;，；、。！？.!?()（）【】\[\]"'“”‘’]+/)
      .filter(w => /[a-zA-Z]/.test(w) && w.length > 1)
      .forEach(w => terms.add(w.toLowerCase()));

    return Array.from(terms).slice(0, maxTerms);
  }

  extractQueryKeywords(question: string): string[] {
    const cleaned = question
      .replace(/相关资料|有关资料|相关内容|相关信息|有没有|是否|查询|查找|列出|显示|告诉我|帮我|请问|关于|资料|信息|内容|数据|文件|文档|情况|一下/g, ' ')
      .replace(/[的了在和与及或中里上下对把从到为是有]/g, ' ')
      .replace(/[，。！？、,.!?;；:：()[\]【】"'“”‘’]/g, ' ')
      .trim();
    const terms = new Set<string>();
    (cleaned.match(/\d{4}年?(?:Q[1-4])?|\d+(?:\.\d+)?%?/gi) || []).forEach(v => terms.add(v.toLowerCase()));
    const cjkRuns = cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]{2,}/g) || [];
    for (const run of cjkRuns) {
      if (run.length >= 2 && run.length <= 20) terms.add(run);
      for (let len = 3; len <= Math.min(8, run.length); len++) {
        for (let i = 0; i <= run.length - len; i++) {
          terms.add(run.slice(i, i + len));
        }
      }
    }
    cleaned
      .split(/[\s\-/\\,;，；、。！？.!?()（）【】\[\]"'“”‘’]+/)
      .filter(w => /[a-zA-Z]/.test(w) && w.length > 1)
      .forEach(w => terms.add(w.toLowerCase()));
    return Array.from(terms).sort((a, b) => b.length - a.length).slice(0, 40);
  }

  buildIndexText(page: { path: string; title: string | null; content: string; sourceFile?: string | null; pageType?: string | null; frontmatter?: string | null }) {
    const base = [page.path, page.title || '', page.sourceFile || '', page.pageType || '', page.frontmatter || '', page.content].join('\n');
    const terms = this.extractTerms(base).join(' ');
    const content = this.normalizeText(page.content).slice(0, 160000);
    return { keywords: terms, content };
  }

  private buildWeightedTerms(page: { path: string; title: string | null; content: string; sourceFile?: string | null; pageType?: string | null; frontmatter?: string | null }) {
    const weights = new Map<string, number>();
    const addTerms = (text: string, weight: number, maxTerms: number) => {
      for (const term of this.extractTerms(text, maxTerms)) {
        if (term.length > 120) continue;
        weights.set(term, (weights.get(term) || 0) + weight);
      }
    };
    addTerms(page.title || '', 30, 120);
    addTerms(page.path || '', 18, 120);
    addTerms(page.sourceFile || '', 12, 120);
    addTerms(page.pageType || '', 4, 20);
    addTerms(page.frontmatter || '', 6, 120);
    addTerms(page.content || '', 1, 800);
    return Array.from(weights.entries())
      .map(([term, weight]) => ({ term, weight }))
      .sort((a, b) => b.weight - a.weight || b.term.length - a.term.length)
      .slice(0, 700);
  }

  async indexPage(page: {
    id: string;
    projectId: string;
    userId: string;
    scope: string;
    path: string;
    title: string | null;
    content: string;
    pageType?: string | null;
    frontmatter?: string | null;
    sourceFile?: string | null;
  }) {
    await this.ensureSchema();
    const { keywords, content } = this.buildIndexText(page);
    const contentHash = createHash('sha256')
      .update([page.path, page.title || '', page.sourceFile || '', page.content].join('\n'))
      .digest('hex');
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO wiki_search_index
        (id, page_id, corpus_key, project_id, user_id, scope, path, title, source_file, page_type, keywords, content, content_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        corpus_key = VALUES(corpus_key),
        project_id = VALUES(project_id),
        user_id = VALUES(user_id),
        scope = VALUES(scope),
        path = VALUES(path),
        title = VALUES(title),
        source_file = VALUES(source_file),
        page_type = VALUES(page_type),
        keywords = VALUES(keywords),
        content = VALUES(content),
        content_hash = VALUES(content_hash),
        updated_at = CURRENT_TIMESTAMP`,
      `wsi_${page.id}`,
      page.id,
      this.corpusKey(page.projectId, page.userId, page.scope),
      page.projectId || '',
      page.userId || '',
      page.scope || 'project',
      page.path,
      page.title || '',
      page.sourceFile || null,
      page.pageType || 'other',
      keywords,
      content,
      contentHash,
    );
    await this.prisma.$executeRawUnsafe('DELETE FROM wiki_search_terms WHERE page_id = ?', page.id);
    const terms = this.buildWeightedTerms(page);
    for (let i = 0; i < terms.length; i += 200) {
      const chunk = terms.slice(i, i + 200);
      const placeholders = chunk.map(() => '(?, ?, ?, ?)').join(',');
      const params = chunk.flatMap(item => [
        this.corpusKey(page.projectId, page.userId, page.scope),
        item.term,
        page.id,
        item.weight,
      ]);
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO wiki_search_terms (corpus_key, term, page_id, weight)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE weight = VALUES(weight), updated_at = CURRENT_TIMESTAMP`,
        ...params,
      );
    }
  }

  async deleteByPageIds(pageIds: string[]) {
    await this.ensureSchema();
    if (!pageIds.length) return { count: 0 };
    const placeholders = pageIds.map(() => '?').join(',');
    const result: any = await this.prisma.$executeRawUnsafe(
      `DELETE FROM wiki_search_index WHERE page_id IN (${placeholders})`,
      ...pageIds,
    );
    await this.prisma.$executeRawUnsafe(
      `DELETE FROM wiki_search_terms WHERE page_id IN (${placeholders})`,
      ...pageIds,
    );
    return { count: Number(result || 0) };
  }

  async deleteByPaths(projectId: string, userId: string, scope: string, paths: string[]) {
    await this.ensureSchema();
    if (!paths.length) return { count: 0 };
    const placeholders = paths.map(() => '?').join(',');
    const pageRows = await this.prisma.$queryRawUnsafe<{ pageId: string }[]>(
      `SELECT page_id AS pageId FROM wiki_search_index WHERE corpus_key = ? AND path IN (${placeholders})`,
      this.corpusKey(projectId, userId, scope),
      ...paths,
    );
    const result: any = await this.prisma.$executeRawUnsafe(
      `DELETE FROM wiki_search_index WHERE corpus_key = ? AND path IN (${placeholders})`,
      this.corpusKey(projectId, userId, scope),
      ...paths,
    );
    await this.deleteByPageIds(pageRows.map(row => row.pageId));
    return { count: Number(result || 0) };
  }

  async countIndexed(projectId: string, userId: string, scope: string): Promise<number> {
    await this.ensureSchema();
    const rows = await this.prisma.$queryRawUnsafe<{ count: bigint }[]>(
      'SELECT COUNT(*) AS count FROM wiki_search_index WHERE corpus_key = ?',
      this.corpusKey(projectId, userId, scope),
    );
    return Number(rows[0]?.count || 0);
  }

  async rebuildScope(projectId: string, userId: string, scope: string): Promise<number> {
    await this.ensureSchema();
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: {
        id: true,
        projectId: true,
        userId: true,
        scope: true,
        path: true,
        title: true,
        content: true,
        pageType: true,
        frontmatter: true,
        sourceFile: true,
      },
    });
    await this.prisma.$executeRawUnsafe(
      'DELETE FROM wiki_search_index WHERE corpus_key = ?',
      this.corpusKey(projectId, userId, scope),
    );
    await this.prisma.$executeRawUnsafe(
      'DELETE FROM wiki_search_terms WHERE corpus_key = ?',
      this.corpusKey(projectId, userId, scope),
    );
    for (const page of pages) {
      await this.indexPage(page);
    }
    this.logger.log(`Rebuilt wiki search index: scope=${scope}, project=${projectId}, user=${userId}, pages=${pages.length}`);
    return pages.length;
  }

  private buildBooleanQuery(keywords: string[]) {
    return keywords
      .slice(0, 12)
      .map(k => k.replace(/[+\-<>()~*"@]+/g, ' ').trim())
      .filter(k => k.length >= 2)
      .map(k => `+${k}*`)
      .join(' ');
  }

  async searchPages(
    projectId: string,
    userId: string,
    scope: string,
    question: string,
    limit = 30,
  ): Promise<WikiSearchResult> {
    await this.ensureSchema();
    let indexedPages = await this.countIndexed(projectId, userId, scope);
    let usedFallbackRebuild = false;
    if (indexedPages === 0) {
      indexedPages = await this.rebuildScope(projectId, userId, scope);
      usedFallbackRebuild = indexedPages > 0;
    }

    const keywords = this.extractQueryKeywords(question);
    if (indexedPages === 0 || keywords.length === 0) {
      return { hits: [], totalPages: indexedPages, indexedPages, keywords, usedFallbackRebuild };
    }

    const booleanQuery = this.buildBooleanQuery(keywords);
    const cjkAnchors = keywords.filter(k => /[\u4e00-\u9fff\u3400-\u4dbf]/.test(k) && k.length >= 4);
    const maxCjkAnchorLength = Math.max(0, ...cjkAnchors.map(k => k.length));
    const strictAnchors = cjkAnchors.filter(k => k.length === maxCjkAnchorLength).slice(0, 5);
    const auxiliaryAnchors = keywords.filter(k => /[a-zA-Z0-9]/.test(k)).slice(0, 10);
    const termKeywords = (strictAnchors.length ? [...strictAnchors, ...auxiliaryAnchors] : keywords).slice(0, 30);
    const termPlaceholders = termKeywords.map(() => '?').join(',');
    const matchExpr = 'MATCH(title, path, source_file, keywords, content) AGAINST (? IN BOOLEAN MODE)';
    const sql = `
      SELECT
        i.page_id AS pageId,
        i.path,
        i.title,
        i.source_file AS sourceFile,
        (
          t.term_score
          + ${booleanQuery ? matchExpr : '0'}
          + CASE WHEN i.title = ? THEN 40 ELSE 0 END
          + CASE WHEN i.path = ? THEN 22 ELSE 0 END
          + CASE WHEN i.source_file = ? THEN 16 ELSE 0 END
        ) AS score,
        LEFT(i.content, 260) AS snippet
      FROM (
        SELECT page_id, SUM(weight * (1 + CHAR_LENGTH(term) / 10)) AS term_score
        FROM wiki_search_terms
        WHERE corpus_key = ? AND term IN (${termPlaceholders})
        GROUP BY page_id
        ORDER BY term_score DESC
        LIMIT ?
      ) t
      INNER JOIN wiki_search_index i ON i.page_id = t.page_id AND i.corpus_key = ?
      ORDER BY score DESC, i.updated_at DESC
      LIMIT ?
    `;
    const topKeyword = keywords[0];
    const params = [
      ...(booleanQuery ? [booleanQuery] : []),
      topKeyword,
      topKeyword,
      topKeyword,
      this.corpusKey(projectId, userId, scope),
      ...termKeywords,
      Math.max(limit * 4, 40),
      this.corpusKey(projectId, userId, scope),
      limit,
    ];
    let rows = await this.prisma.$queryRawUnsafe<WikiSearchHit[]>(sql, ...params);
    if (rows.length === 0 && booleanQuery && strictAnchors.length === 0) {
      rows = await this.prisma.$queryRawUnsafe<WikiSearchHit[]>(
        `SELECT
          page_id AS pageId,
          path,
          title,
          source_file AS sourceFile,
          ${matchExpr} AS score,
          LEFT(content, 260) AS snippet
        FROM wiki_search_index
        WHERE corpus_key = ? AND ${matchExpr} > 0
        ORDER BY score DESC, updated_at DESC
        LIMIT ?`,
        booleanQuery,
        this.corpusKey(projectId, userId, scope),
        booleanQuery,
        limit,
      );
    }
    return {
      hits: rows.map(row => ({
        ...row,
        score: Number(row.score || 0),
        snippet: row.snippet || '',
      })),
      totalPages: indexedPages,
      indexedPages,
      keywords,
      usedFallbackRebuild,
    };
  }
}
