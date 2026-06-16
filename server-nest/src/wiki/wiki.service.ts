import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import { WikiSearchIndexService } from './wiki-search-index.service';
import * as MarkdownIt from 'markdown-it';

// ---------- Types ----------

export interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  children?: TreeNode[];
}

export interface GraphNode {
  id: string;
  label: string;
  path: string;
  group: string; // concepts | entities | summaries | other
  degree: number;
  title: string | null;
  score?: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface RenderedPage {
  path: string;
  title: string | null;
  frontmatter: Record<string, unknown> | null;
  html: string;
  raw: string;
  isCosFile?: boolean;
  fileExt?: string;
  cosFilePath?: string;
  cosUrl?: string;
}

export interface AuditCreateDto {
  target?: string;
  rawMarkdown?: string;
  selStart?: number;
  selEnd?: number;
  comment: string;
  severity: string;
  author?: string;
  source?: string;
  scope?: string;
  feedbackType?: string;
  category?: string;
  targetType?: string;
  targetTitle?: string;
  anchorText?: string;
  contextText?: string;
  question?: string;
  answer?: string;
  references?: any;
  agentId?: string | number;
  agentName?: string;
  metadata?: any;
}

// ---------- Helpers ----------

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?/;
const CONTEXT_CHARS = 80;
const VALID_SEVERITIES = ['info', 'suggest', 'warn', 'error'];
const VALID_FEEDBACK_TYPES = ['wiki_page', 'qa_answer', 'agent_skill', 'other'];
const VALID_FEEDBACK_CATEGORIES = ['knowledge_data', 'knowledge_relation', 'answer_logic', 'agent_skill', 'other'];

function makeAuditId(): string {
  const now = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const hex = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  return `${date}-${time}-${hex}`;
}

function parseMaybeJson(value: any) {
  if (typeof value !== 'string') return value ?? null;
  if (!value.trim()) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function stripFrontmatter(text: string): {
  frontmatter: Record<string, unknown> | null;
  body: string;
  title: string | null;
} {
  const m = FRONTMATTER_RE.exec(text);
  let frontmatter: Record<string, unknown> | null = null;
  let body = text;
  if (m) {
    frontmatter = {};
    for (const line of m[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      frontmatter[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    body = text.slice(m[0].length);
  }
  const h1 = /^#\s+(.+?)\s*$/m.exec(body);
  const title =
    (frontmatter && typeof frontmatter.title === 'string' && (frontmatter.title as string)) ||
    (h1 && h1[1]) ||
    null;
  return { frontmatter, body, title };
}

function computeAnchor(raw: string, selStart: number, selEnd: number) {
  const anchorText = raw.slice(selStart, selEnd);
  const anchorBefore = raw.slice(Math.max(0, selStart - CONTEXT_CHARS), selStart);
  const anchorAfter = raw.slice(selEnd, selEnd + CONTEXT_CHARS);

  // compute line numbers
  const beforeText = raw.slice(0, selStart);
  const startLine = (beforeText.match(/\n/g) || []).length + 1;
  const selectedText = raw.slice(selStart, selEnd);
  const endLine = startLine + (selectedText.match(/\n/g) || []).length;

  return {
    target_lines: [startLine, endLine] as [number, number],
    anchor_before: anchorBefore,
    anchor_text: anchorText,
    anchor_after: anchorAfter,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Service ----------

@Injectable()
export class WikiService {
  private readonly logger = new Logger(WikiService.name);
  private feedbackSchemaReady = false;
  private md: InstanceType<typeof MarkdownIt>;

  constructor(
    private prisma: PrismaService,
    private cosService: CosService,
    private searchIndex: WikiSearchIndexService,
  ) {
    this.md = new MarkdownIt({
      html: false,
      linkify: true,
      typographer: false,
      breaks: false,
    });

    // Wikilink rendering: [[Target]] → <a>
    this.md.inline.ruler.before('link', 'wikilink', (state, silent) => {
      const src = state.src;
      if (src[state.pos] !== '[' || src[state.pos + 1] !== '[') return false;
      const tail = src.slice(state.pos);
      const wlRe = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/;
      const m = wlRe.exec(tail);
      if (!m || m.index !== 0) return false;

      if (!silent) {
        const target = m[1].trim();
        const alias = m[3]?.trim();
        const display = alias || target;

        const open = state.push('link_open', 'a', 1);
        open.attrs = [
          ['href', `#wiki-page=${encodeURIComponent(target)}`],
          ['class', 'wikilink'],
          ['data-wikilink-target', target],
        ];
        const text = state.push('text', '', 0);
        text.content = display;
        state.push('link_close', 'a', -1);
      }
      state.pos += m[0].length;
      return true;
    });

    // source-line attributes for feedback anchor mapping
    this.md.core.ruler.push('source-line', (state) => {
      for (const tok of state.tokens) {
        if (tok.map && tok.level === 0 && tok.type.endsWith('_open')) {
          tok.attrSet('data-source-line', `${tok.map[0]},${tok.map[1]}`);
        }
      }
    });

    // mermaid fenced block passthrough
    const defaultFence = this.md.renderer.rules.fence!;
    this.md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const tok = tokens[idx];
      const info = (tok.info || '').trim();
      const lang = info.split(/\s+/)[0];
      if (lang === 'mermaid') {
        const line =
          tok.map && tok.level === 0
            ? ` data-source-line="${tok.map[0]},${tok.map[1]}"`
            : '';
        return `<pre class="mermaid-block"${line}><code class="language-mermaid">${escapeHtml(tok.content)}</code></pre>\n`;
      }
      return defaultFence(tokens, idx, options, env, self);
    };
  }

  // ===================== Wiki Page CRUD =====================

  private scopeWhere(projectId: string, userId: string, scope: string) {
    return scope === 'user'
      ? { userId, scope: 'user' }
      : { projectId, scope: 'project' };
  }

  async getTree(projectId: string, userId: string, scope: string): Promise<TreeNode> {
    if (scope === 'user') {
      // Build two-section tree: raw files (COS) + wiki pages (DB)
      const rawTree = await this.buildCosFileTree(projectId, userId, 'personal', '', '原始资料');
      const wikiTree = await this.buildWikiPageTree(projectId, userId, scope);
      return {
        name: '个人知识库',
        path: '__userroot__',
        kind: 'dir',
        children: [rawTree, wikiTree],
      };
    }

    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { path: true, title: true },
      orderBy: { path: 'asc' },
    });

    // build a tree from flat paths
    const root: TreeNode = { name: 'wiki', path: 'wiki', kind: 'dir', children: [] };
    for (const p of pages) {
      const parts = p.path.split('/');
      let current = root;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const isLast = i === parts.length - 1;
        const childPath = parts.slice(0, i + 1).join('/');

        if (isLast) {
          // leaf file
          current.children = current.children || [];
          current.children.push({
            name: part.replace(/\.md$/, ''),
            path: childPath,
            kind: 'file',
          });
        } else {
          // dir node
          current.children = current.children || [];
          let dir = current.children.find((c) => c.kind === 'dir' && c.name === part);
          if (!dir) {
            dir = { name: part, path: childPath, kind: 'dir', children: [] };
            current.children.push(dir);
          }
          current = dir;
        }
      }
    }
    return root;
  }

  private async buildCosFileTree(
    projectId: string, userId: string, space: string, dirPath: string, name: string,
  ): Promise<TreeNode> {
    const prefix = this.cosService.buildCosPrefix(projectId, userId, space, dirPath);
    const items = await this.cosService.listCosPrefix(prefix);
    const children: TreeNode[] = [];
    for (const item of items) {
      if (item.type === 'directory') {
        const childPath = dirPath ? `${dirPath}/${item.name}` : item.name;
        const dirNode = await this.buildCosFileTree(projectId, userId, space, childPath, item.name);
        children.push(dirNode);
      } else {
        const filePath = dirPath ? `${dirPath}/${item.name}` : item.name;
        children.push({ name: item.name, path: filePath, kind: 'file' });
      }
    }
    return { name, path: dirPath || '__cosroot__', kind: 'dir', children };
  }

  private async buildWikiPageTree(
    projectId: string, userId: string, scope: string,
  ): Promise<TreeNode> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { path: true, title: true },
      orderBy: { path: 'asc' },
    });

    const root: TreeNode = { name: '知识页面', path: '__wikiroot__', kind: 'dir', children: [] };
    for (const p of pages) {
      const parts = p.path.split('/');
      let current = root;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const isLast = i === parts.length - 1;
        const childPath = parts.slice(0, i + 1).join('/');

        if (isLast) {
          current.children = current.children || [];
          current.children.push({
            name: part.replace(/\.md$/, ''),
            path: childPath,
            kind: 'file',
          });
        } else {
          current.children = current.children || [];
          let dir = current.children.find((c) => c.kind === 'dir' && c.name === part);
          if (!dir) {
            dir = { name: part, path: childPath, kind: 'dir', children: [] };
            current.children.push(dir);
          }
          current = dir;
        }
      }
    }
    return root;
  }

  private static TEXT_EXTS = new Set(['md', 'txt', 'json', 'yml', 'yaml', 'xml', 'csv', 'log', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php', 'sql', 'sh', 'bat', 'ini', 'toml', 'html', 'htm', 'css']);
  private static IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico']);
  private static PDF_EXTS = new Set(['pdf']);
  private static OFFICE_EXTS = new Set(['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt']);

  async getPage(
    projectId: string,
    userId: string,
    scope: string,
    pagePath: string,
  ): Promise<RenderedPage | null> {
    if (scope === 'user') {
      const dbPage = await this.findWikiPage(projectId, userId, scope, pagePath);
      if (dbPage) {
        return this.renderWikiPage(dbPage);
      }
      return this.looksLikeFilePath(pagePath) ? this.getCosFilePage(projectId, userId, pagePath) : null;
    }

    const page = await this.findWikiPage(projectId, userId, scope, pagePath);
    if (!page) return null;

    return this.renderWikiPage(page);
  }

  private async findWikiPage(projectId: string, userId: string, scope: string, pagePath: string) {
    const lookup = this.normalizePageLookup(pagePath);
    const titleLookup = lookup.replace(/^wiki\//, '').replace(/\.md$/i, '');

    const page = await this.prisma.wikiPage.findFirst({
      where: {
        ...this.scopeWhere(projectId, userId, scope),
        OR: [
          { path: lookup },
          { path: lookup.endsWith('.md') ? lookup : `${lookup}.md` },
          { path: lookup.startsWith('wiki/') ? lookup : `wiki/${lookup}` },
          { path: lookup.startsWith('wiki/') || lookup.endsWith('.md') ? lookup : `wiki/${lookup}.md` },
          { title: lookup },
          { title: titleLookup },
        ],
      },
    });
    if (page) return page;

    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { path: true, title: true, content: true },
    });

    return pages.find((p) => {
      const stem = p.path.split('/').pop()?.replace(/\.md$/i, '') || '';
      const pathWithoutPrefix = p.path.replace(/^wiki\//, '').replace(/\.md$/i, '');
      return stem === titleLookup || pathWithoutPrefix === titleLookup;
    }) || null;
  }

  private normalizePageLookup(pagePath: string): string {
    return decodeURIComponent(pagePath).trim().replace(/^\/+/, '');
  }

  private looksLikeFilePath(pagePath: string): boolean {
    const fileName = pagePath.split('/').pop() || pagePath;
    return /\.[a-z0-9]{1,8}$/i.test(fileName);
  }

  private renderWikiPage(page: { path: string; title: string | null; content: string }): RenderedPage {
    const { frontmatter, body, title } = stripFrontmatter(page.content);
    const html = this.md.render(body);
    return {
      path: page.path,
      title: title || page.title || null,
      frontmatter,
      html,
      raw: page.content,
    };
  }

  private async getCosFilePage(projectId: string, userId: string, filePath: string): Promise<RenderedPage | null> {
    const fileName = filePath.split('/').pop() || filePath;
    const ext = (fileName.split('.').pop() || '').toLowerCase();

    if (WikiService.TEXT_EXTS.has(ext)) {
      const cosKey = this.cosService.buildCosKey(projectId, userId, 'personal', filePath);
      try {
        const buf = await this.cosService.getObjectBuffer(cosKey);
        const text = buf.toString('utf-8').slice(0, 200000);
        const body = ext === 'md' ? text : '```' + ext + '\n' + text + '\n```';
        const html = this.md.render(body);
        return { path: filePath, title: fileName, frontmatter: null, html, raw: text, isCosFile: true, fileExt: ext, cosFilePath: filePath };
      } catch {
        return null;
      }
    }

    if (WikiService.IMAGE_EXTS.has(ext)) {
      const cosKey = this.cosService.buildCosKey(projectId, userId, 'personal', filePath);
      try {
        const url = await this.cosService.getPresignedUrl(cosKey);
        const html = `<div style="text-align:center;padding:20px;"><img src="${escapeHtml(url)}" alt="${escapeHtml(fileName)}" style="max-width:100%;max-height:80vh;border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,0.1);"/></div>`;
        return { path: filePath, title: fileName, frontmatter: null, html, raw: '', isCosFile: true, fileExt: ext, cosFilePath: filePath };
      } catch {
        return null;
      }
    }

    if (WikiService.PDF_EXTS.has(ext)) {
      const cosKey = this.cosService.buildCosKey(projectId, userId, 'personal', filePath);
      try {
        const url = await this.cosService.getPresignedUrl(cosKey);
        const html = `<div style="width:100%;height:80vh;"><iframe src="${escapeHtml(url)}" width="100%" height="100%" style="border:none;border-radius:8px;"></iframe></div>`;
        return { path: filePath, title: fileName, frontmatter: null, html, raw: '', isCosFile: true, fileExt: ext, cosFilePath: filePath };
      } catch {
        return null;
      }
    }

    if (WikiService.OFFICE_EXTS.has(ext)) {
      const cosKey = this.cosService.buildCosKey(projectId, userId, 'personal', filePath);
      try {
        const url = await this.cosService.getPresignedUrl(cosKey);
        return { path: filePath, title: fileName, frontmatter: null, html: '', raw: '', isCosFile: true, fileExt: ext, cosFilePath: filePath, cosUrl: url };
      } catch {
        return { path: filePath, title: fileName, frontmatter: null, html: '<p>文件不存在</p>', raw: '', isCosFile: true, fileExt: ext, cosFilePath: filePath };
      }
    }

    // Unsupported file type — show basic info
    return { path: filePath, title: fileName, frontmatter: null, html: `<p>不支持预览此文件类型 (.${escapeHtml(ext)})</p>`, raw: '', isCosFile: true, fileExt: ext, cosFilePath: filePath };
  }

  async getRaw(
    projectId: string,
    userId: string,
    scope: string,
    pagePath: string,
  ): Promise<string | null> {
    const page = await this.prisma.wikiPage.findFirst({
      where: { ...this.scopeWhere(projectId, userId, scope), path: pagePath },
    });
    return page?.content ?? null;
  }

  async upsertPage(
    projectId: string,
    userId: string,
    scope: string,
    pagePath: string,
    content: string,
    pageType?: string,
    sourceFileInfo?: { sourceFile?: string; sourceFileHash?: string; sourceFileModified?: string },
  ) {
    const { title } = stripFrontmatter(content);
    const frontmatter = FRONTMATTER_RE.exec(content)?.[1] || null;

    const srcFields: any = {};
    if (sourceFileInfo?.sourceFile) srcFields.sourceFile = sourceFileInfo.sourceFile;
    if (sourceFileInfo?.sourceFileHash) srcFields.sourceFileHash = sourceFileInfo.sourceFileHash;
    if (sourceFileInfo?.sourceFileModified) srcFields.sourceFileModified = sourceFileInfo.sourceFileModified;

    const page = await this.prisma.wikiPage.upsert({
      where: {
        projectId_userId_scope_path: { projectId, userId, scope, path: pagePath },
      },
      create: {
        projectId,
        userId,
        scope,
        path: pagePath,
        title: title || '',
        content,
        pageType: pageType || this.inferPageType(pagePath),
        frontmatter: frontmatter ? JSON.stringify(frontmatter) : null,
        ...srcFields,
      },
      update: {
        title: title || '',
        content,
        pageType: pageType || this.inferPageType(pagePath),
        frontmatter: frontmatter ? JSON.stringify(frontmatter) : null,
        ...srcFields,
      },
    });
    try {
      await this.searchIndex.indexPage(page);
    } catch (err: any) {
      this.logger.warn(`Failed to update wiki search index for ${pagePath}: ${err.message}`);
    }
    return page;
  }

  async getLearnedSourceFiles(
    projectId: string,
    userId: string,
    scope: string,
  ): Promise<Record<string, { learnedAt: string; pagesCreated: number }>> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { sourceFile: true, updatedAt: true },
    });
    const learned = new Map<string, { learnedAt: string; pagesCreated: number }>();
    for (const page of pages) {
      const sourceFile = page.sourceFile?.replace(/^\/+/, '').trim();
      if (!sourceFile) continue;
      const current = learned.get(sourceFile);
      const updatedAt = page.updatedAt?.toISOString?.() || '';
      if (!current) {
        learned.set(sourceFile, { learnedAt: updatedAt, pagesCreated: 1 });
      } else {
        current.pagesCreated += 1;
        if (updatedAt > current.learnedAt) current.learnedAt = updatedAt;
      }
    }
    return Object.fromEntries(learned);
  }

  async deletePage(projectId: string, userId: string, scope: string, pagePath: string) {
    const pages = await this.prisma.wikiPage.findMany({
      where: { ...this.scopeWhere(projectId, userId, scope), path: pagePath },
      select: { id: true },
    });
    const result = await this.prisma.wikiPage.deleteMany({
      where: { ...this.scopeWhere(projectId, userId, scope), path: pagePath },
    });
    await this.searchIndex.deleteByPageIds(pages.map(p => p.id));
    return result;
  }

  async deletePages(projectId: string, userId: string, scope: string, paths: string[]) {
    if (!paths.length) return { count: 0 };
    const pages = await this.prisma.wikiPage.findMany({
      where: { ...this.scopeWhere(projectId, userId, scope), path: { in: paths } },
      select: { id: true },
    });
    const result = await this.prisma.wikiPage.deleteMany({
      where: { ...this.scopeWhere(projectId, userId, scope), path: { in: paths } },
    });
    await this.searchIndex.deleteByPageIds(pages.map(p => p.id));
    return result;
  }

  async listPagePaths(projectId: string, userId: string, scope: string): Promise<string[]> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { path: true },
    });
    return pages.map(p => p.path);
  }

  async getPagesByPaths(
    projectId: string, userId: string, scope: string, paths: string[],
  ): Promise<{ path: string; content: string }[]> {
    if (!paths.length) return [];
    const pages = await this.prisma.wikiPage.findMany({
      where: { ...this.scopeWhere(projectId, userId, scope), path: { in: paths } },
      select: { path: true, content: true },
    });
    return pages.map(p => ({ path: p.path, content: p.content }));
  }

  // ===================== Knowledge Graph =====================

  async getGraph(projectId: string, userId: string, scope: string): Promise<GraphData> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { id: true, path: true, title: true, content: true, pageType: true, scoreTotal: true },
    });

    // build lookup by stem and path
    const byKey = new Map<string, string>(); // key → page.path
    const nodes = new Map<string, GraphNode>();

    for (const p of pages) {
      const parts = p.path.split('/');
      const stem = parts[parts.length - 1].replace(/\.md$/, '');
      const group = parts.length > 1 ? parts[0] : 'other';

      const node: GraphNode = {
        id: p.path,
        label: p.title || stem,
        path: p.path,
        group: p.pageType || group,
        degree: 0,
        title: p.title || stem,
        score: p.scoreTotal || 0,
      };
      nodes.set(p.path, node);
      byKey.set(stem, p.path);
      byKey.set(p.path.replace(/\.md$/, ''), p.path);
      byKey.set(stem.toLowerCase(), p.path);
    }

    // Parse wikilinks
    const edges: GraphEdge[] = [];
    const seenEdges = new Set<string>();
    for (const p of pages) {
      WIKILINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_RE.exec(p.content))) {
        const target = m[1].trim();
        if (target.startsWith('#')) continue;
        const tgtPath =
          byKey.get(target) ??
          byKey.get(target.replace(/\.md$/, '')) ??
          byKey.get(target.toLowerCase());
        if (!tgtPath || tgtPath === p.path) continue;

        const key = `${p.path}→${tgtPath}`;
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        edges.push({ source: p.path, target: tgtPath });

        const srcNode = nodes.get(p.path);
        const tgtNode = nodes.get(tgtPath);
        if (srcNode) srcNode.degree += 1;
        if (tgtNode) tgtNode.degree += 1;
      }
    }

    return { nodes: Array.from(nodes.values()), edges };
  }

  // ===================== Audit / Feedback =====================

  async ensureFeedbackSchema() {
    if (this.feedbackSchemaReady) return;
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS wiki_feedbacks (
        id VARCHAR(64) NOT NULL PRIMARY KEY,
        project_id VARCHAR(64) NOT NULL DEFAULT '',
        user_id VARCHAR(64) NOT NULL DEFAULT '',
        scope VARCHAR(16) NOT NULL DEFAULT 'project',
        feedback_type VARCHAR(40) NOT NULL DEFAULT 'wiki_page',
        category VARCHAR(40) NOT NULL DEFAULT 'knowledge_data',
        target_type VARCHAR(40) NOT NULL DEFAULT 'wiki_page',
        target VARCHAR(500) NOT NULL DEFAULT '',
        target_title VARCHAR(500) NOT NULL DEFAULT '',
        target_lines VARCHAR(64) NOT NULL DEFAULT '',
        anchor_before TEXT NULL,
        anchor_text TEXT NULL,
        anchor_after TEXT NULL,
        context_text LONGTEXT NULL,
        question LONGTEXT NULL,
        answer LONGTEXT NULL,
        references_json LONGTEXT NULL,
        agent_id VARCHAR(64) NULL,
        agent_name VARCHAR(200) NULL,
        metadata_json LONGTEXT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'warn',
        author VARCHAR(80) NOT NULL DEFAULT '',
        source VARCHAR(80) NOT NULL DEFAULT 'web',
        comment TEXT NOT NULL,
        resolution TEXT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'open',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        resolved_at DATETIME NULL,
        KEY idx_wiki_feedback_project_status (project_id, status),
        KEY idx_wiki_feedback_user_status (user_id, status),
        KEY idx_wiki_feedback_category (project_id, category, status),
        KEY idx_wiki_feedback_target (project_id, target)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    this.feedbackSchemaReady = true;
  }

  private mapFeedbackRow(row: any) {
    return {
      id: row.id,
      pageId: '',
      projectId: row.projectId,
      userId: row.userId,
      scope: row.scope,
      feedbackType: row.feedbackType,
      category: row.category,
      targetType: row.targetType,
      targetTitle: row.targetTitle,
      target: row.target,
      targetLines: row.targetLines || '',
      anchorBefore: row.anchorBefore || '',
      anchorText: row.anchorText || '',
      anchorAfter: row.anchorAfter || '',
      contextText: row.contextText || '',
      question: row.question || '',
      answer: row.answer || '',
      references: parseMaybeJson(row.references),
      agentId: row.agentId || null,
      agentName: row.agentName || null,
      metadata: parseMaybeJson(row.metadata),
      severity: row.severity,
      author: row.author || '',
      source: row.source || '',
      comment: row.comment,
      resolution: row.resolution || null,
      status: row.status,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt || null,
    };
  }

  async getFeedbackById(id: string) {
    await this.ensureFeedbackSchema();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT
        id,
        project_id AS projectId,
        user_id AS userId,
        scope,
        feedback_type AS feedbackType,
        category,
        target_type AS targetType,
        target,
        target_title AS targetTitle,
        target_lines AS targetLines,
        anchor_before AS anchorBefore,
        anchor_text AS anchorText,
        anchor_after AS anchorAfter,
        context_text AS contextText,
        question,
        answer,
        references_json AS \`references\`,
        agent_id AS agentId,
        agent_name AS agentName,
        metadata_json AS metadata,
        severity,
        author,
        source,
        comment,
        resolution,
        status,
        created_at AS createdAt,
        resolved_at AS resolvedAt
       FROM wiki_feedbacks
       WHERE id = ?
       LIMIT 1`,
      id,
    );
    return rows[0] ? this.mapFeedbackRow(rows[0]) : null;
  }

  async getAuditRecord(id: string) {
    const feedback = await this.getFeedbackById(id);
    if (feedback) return feedback;
    const legacy = await this.prisma.wikiAudit.findUnique({
      where: { id },
      include: { page: true },
    });
    if (!legacy) return null;
    const page = (legacy as any).page;
    return {
      ...legacy,
      scope: page?.scope || 'project',
      feedbackType: 'wiki_page',
      category: 'knowledge_data',
      targetType: 'wiki_page',
      targetTitle: legacy.target,
      contextText: `${legacy.anchorBefore || ''}${legacy.anchorText || ''}${legacy.anchorAfter || ''}`,
      question: '',
      answer: '',
      references: null,
      agentId: null,
      agentName: null,
      metadata: null,
    };
  }

  async getAudits(
    projectId: string,
    userId: string,
    target?: string,
    mode: string = 'open',
  ) {
    await this.ensureFeedbackSchema();
    const feedbackWhere = ['project_id = ?', "(scope = 'project' OR user_id = ? OR user_id = '')"];
    const feedbackParams: any[] = [projectId, userId];
    if (mode === 'open') feedbackWhere.push("status = 'open'");
    else if (mode === 'resolved') feedbackWhere.push("status = 'resolved'");
    if (target) {
      feedbackWhere.push('target = ?');
      feedbackParams.push(target);
    }

    const feedbackRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT
        id,
        project_id AS projectId,
        user_id AS userId,
        scope,
        feedback_type AS feedbackType,
        category,
        target_type AS targetType,
        target,
        target_title AS targetTitle,
        target_lines AS targetLines,
        anchor_before AS anchorBefore,
        anchor_text AS anchorText,
        anchor_after AS anchorAfter,
        context_text AS contextText,
        question,
        answer,
        references_json AS \`references\`,
        agent_id AS agentId,
        agent_name AS agentName,
        metadata_json AS metadata,
        severity,
        author,
        source,
        comment,
        resolution,
        status,
        created_at AS createdAt,
        resolved_at AS resolvedAt
       FROM wiki_feedbacks
       WHERE ${feedbackWhere.join(' AND ')}
       ORDER BY created_at ASC`,
      ...feedbackParams,
    );

    const where: any = {};
    if (projectId) where.projectId = projectId;
    if (mode === 'open') where.status = 'open';
    else if (mode === 'resolved') where.status = 'resolved';
    if (target) where.target = target;

    const legacyRows = await this.prisma.wikiAudit.findMany({
      where,
      orderBy: { createdAt: 'asc' },
    });
    const legacy = legacyRows.map((row: any) => ({
      ...row,
      feedbackType: 'wiki_page',
      category: 'knowledge_data',
      targetType: 'wiki_page',
      targetTitle: row.target,
      contextText: `${row.anchorBefore || ''}${row.anchorText || ''}${row.anchorAfter || ''}`,
      question: '',
      answer: '',
      references: null,
      agentId: null,
      agentName: null,
      metadata: null,
    }));
    return [...feedbackRows.map(row => this.mapFeedbackRow(row)), ...legacy].sort(
      (a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  }

  async createAudit(
    projectId: string,
    userId: string,
    dto: AuditCreateDto,
  ) {
    if (!VALID_SEVERITIES.includes(dto.severity)) {
      throw new Error(`severity must be one of: ${VALID_SEVERITIES.join(', ')}`);
    }

    await this.ensureFeedbackSchema();
    const scope = dto.scope || 'user';
    const feedbackType = VALID_FEEDBACK_TYPES.includes(dto.feedbackType || '') ? dto.feedbackType! : (dto.target ? 'wiki_page' : 'qa_answer');
    const category = VALID_FEEDBACK_CATEGORIES.includes(dto.category || '') ? dto.category! : (feedbackType === 'qa_answer' ? 'answer_logic' : 'knowledge_data');
    let anchor = {
      target_lines: [0, 0] as [number, number],
      anchor_before: '',
      anchor_text: dto.anchorText || '',
      anchor_after: '',
    };
    if (dto.rawMarkdown && typeof dto.selStart === 'number' && typeof dto.selEnd === 'number') {
      anchor = computeAnchor(dto.rawMarkdown, dto.selStart, dto.selEnd);
    }
    const id = makeAuditId();

    await this.prisma.$executeRawUnsafe(
      `INSERT INTO wiki_feedbacks
        (id, project_id, user_id, scope, feedback_type, category, target_type, target, target_title,
         target_lines, anchor_before, anchor_text, anchor_after, context_text, question, answer,
         references_json, agent_id, agent_name, metadata_json, severity, author, source, comment, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
      id,
      projectId,
      userId,
      scope,
      feedbackType,
      category,
      dto.targetType || feedbackType,
      dto.target || '',
      dto.targetTitle || dto.target || '',
      JSON.stringify(anchor.target_lines),
      anchor.anchor_before,
      anchor.anchor_text,
      anchor.anchor_after,
      dto.contextText || `${anchor.anchor_before}${anchor.anchor_text}${anchor.anchor_after}` || '',
      dto.question || '',
      dto.answer || '',
      dto.references == null ? null : JSON.stringify(dto.references),
      dto.agentId == null ? null : String(dto.agentId),
      dto.agentName || null,
      dto.metadata == null ? null : JSON.stringify(dto.metadata),
      dto.severity,
      dto.author || 'user',
      dto.source || (feedbackType === 'qa_answer' ? 'wiki-chat' : 'web-viewer'),
      dto.comment,
    );
    return {
      id,
      pageId: '',
      projectId,
      userId,
      scope,
      feedbackType,
      category,
      targetType: dto.targetType || feedbackType,
      target: dto.target || '',
      targetTitle: dto.targetTitle || dto.target || '',
      targetLines: JSON.stringify(anchor.target_lines),
      anchorBefore: anchor.anchor_before,
      anchorText: anchor.anchor_text,
      anchorAfter: anchor.anchor_after,
      severity: dto.severity,
      author: dto.author || 'user',
      source: dto.source || (feedbackType === 'qa_answer' ? 'wiki-chat' : 'web-viewer'),
      comment: dto.comment,
      status: 'open',
    };
  }

  async resolveAudit(id: string, resolution?: string) {
    const audit = await this.prisma.wikiAudit.findUnique({ where: { id } });
    if (audit) {
      if (audit.status === 'resolved') throw new Error('audit already resolved');

      return this.prisma.wikiAudit.update({
        where: { id },
        data: {
          status: 'resolved',
          resolution: resolution || '(no details)',
          resolvedAt: new Date(),
        },
      });
    }

    await this.ensureFeedbackSchema();
    const feedback = await this.getFeedbackById(id);
    if (!feedback) throw new Error('audit not found');
    if (feedback.status === 'resolved') throw new Error('audit already resolved');

    await this.prisma.$executeRawUnsafe(
      `UPDATE wiki_feedbacks
       SET status = 'resolved', resolution = ?, resolved_at = ?
       WHERE id = ?`,
      resolution || '(no details)',
      new Date(),
      id,
    );
    return { id };
  }

  async updateAuditResolution(id: string, resolution: string, status: 'open' | 'resolved' = 'resolved') {
    const audit = await this.prisma.wikiAudit.findUnique({ where: { id } });
    if (audit) {
      return this.prisma.wikiAudit.update({
        where: { id },
        data: {
          status,
          resolution,
          resolvedAt: status === 'resolved' ? new Date() : null,
        },
      });
    }

    await this.ensureFeedbackSchema();
    const feedback = await this.getFeedbackById(id);
    if (!feedback) throw new Error('audit not found');
    await this.prisma.$executeRawUnsafe(
      `UPDATE wiki_feedbacks
       SET status = ?, resolution = ?, resolved_at = ?
       WHERE id = ?`,
      status,
      resolution,
      status === 'resolved' ? new Date() : null,
      id,
    );
    return { id };
  }

  async getSourceFilePagePaths(
    projectId: string, userId: string, scope: string, sourceFile: string,
  ): Promise<string[]> {
    const pages = await this.prisma.wikiPage.findMany({
      where: { ...this.scopeWhere(projectId, userId, scope), sourceFile },
      select: { path: true },
    });
    return pages.map(p => p.path);
  }

  // ===================== Decay Detection =====================

  async findPagesBySourceFile(
    projectId: string, userId: string, scope: string, sourceFile: string,
  ) {
    return this.prisma.wikiPage.findMany({
      where: { ...this.scopeWhere(projectId, userId, scope), sourceFile },
      select: { id: true, path: true, title: true, frontmatter: true, scoreTotal: true },
    });
  }

  async markPagesDeprecated(pageIds: string[]): Promise<number> {
    if (!pageIds.length) return 0;
    const now = new Date().toISOString();
    let count = 0;
    for (const id of pageIds) {
      const page = await this.prisma.wikiPage.findUnique({ where: { id }, select: { frontmatter: true } });
      if (!page) continue;
      let fm: Record<string, unknown> = {};
      try { fm = page.frontmatter ? JSON.parse(page.frontmatter) : {}; } catch { fm = {}; }
      fm.deprecated = true;
      fm.deprecatedAt = now;
      await this.prisma.wikiPage.update({
        where: { id },
        data: { frontmatter: JSON.stringify(fm) },
      });
      count++;
    }
    return count;
  }

  async cleanupDeprecatedPages(
    projectId: string, userId: string, scope: string, olderThanMs = 7 * 24 * 60 * 60 * 1000,
  ): Promise<{ deleted: number; paths: string[] }> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { id: true, path: true, frontmatter: true },
    });

    const now = Date.now();
    const toDelete: { id: string; path: string }[] = [];
    for (const p of pages) {
      if (!p.frontmatter) continue;
      try {
        const fm = JSON.parse(p.frontmatter);
        if (fm.deprecated && fm.deprecatedAt) {
          const deprecatedTime = new Date(fm.deprecatedAt).getTime();
          if (now - deprecatedTime > olderThanMs) {
            toDelete.push({ id: p.id, path: p.path });
          }
        }
      } catch { /* skip */ }
    }

    if (toDelete.length > 0) {
      await this.prisma.wikiPage.deleteMany({
        where: { id: { in: toDelete.map(d => d.id) } },
      });
      await this.searchIndex.deleteByPageIds(toDelete.map(d => d.id));
    }

    return { deleted: toDelete.length, paths: toDelete.map(d => d.path) };
  }

  async getDeprecatedPages(projectId: string, userId: string, scope: string) {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { id: true, path: true, title: true, frontmatter: true, sourceFile: true, scoreTotal: true },
    });

    return pages.filter(p => {
      if (!p.frontmatter) return false;
      try {
        const fm = JSON.parse(p.frontmatter);
        return fm.deprecated === true;
      } catch { return false; }
    }).map(p => {
      let deprecatedAt: string | null = null;
      try {
        const fm = JSON.parse(p.frontmatter);
        deprecatedAt = fm.deprecatedAt || null;
      } catch { /* ignore */ }
      return { id: p.id, path: p.path, title: p.title, sourceFile: p.sourceFile, scoreTotal: p.scoreTotal, deprecatedAt };
    });
  }

  // ===================== Operation Logs =====================

  async getLogs(
    projectId: string,
    userId: string,
    scope: string,
    operation?: string,
    limit = 50,
  ) {
    const where: any = scope === 'user'
      ? { userId, scope: 'user' }
      : { projectId, scope: 'project' };
    if (operation) where.operation = operation;

    return this.prisma.wikiLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async addLog(
    projectId: string,
    userId: string,
    scope: string,
    operation: string,
    summary: string,
    details?: any,
  ) {
    return this.prisma.wikiLog.create({
      data: {
        projectId,
        userId,
        scope,
        operation,
        summary,
        details: details ? JSON.stringify(details) : null,
      },
    });
  }

  // ===================== Chat Messages (知识问答历史) =====================

  /**
   * 获取当前用户在指定 scope 下的聊天记录（按时间正序，最多 limit 条，取最新的）
   */
  async getChatMessages(
    projectId: string,
    userId: string,
    scope: string,
    limit = 20,
  ) {
    const where: any = scope === 'user'
      ? { userId, scope: 'user' }
      : { projectId, scope: 'project' };

    // 取最新的 limit 条，然后按时间正序返回给前端
    const recent = await this.prisma.wikiChatMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return recent.reverse();
  }

  /**
   * 保存一条聊天消息（user 或 assistant）
   */
  async saveChatMessage(
    projectId: string,
    userId: string,
    scope: string,
    role: 'user' | 'assistant',
    content: string,
    references?: any,
    steps?: any,
  ) {
    return this.prisma.wikiChatMessage.create({
      data: {
        projectId,
        userId,
        scope,
        role,
        content,
        references: references ? JSON.stringify(references) : null,
        steps: steps ? JSON.stringify(steps) : null,
      },
    });
  }

  /**
   * 清空当前用户在指定 scope 下的全部聊天记录
   */
  async clearChatMessages(
    projectId: string,
    userId: string,
    scope: string,
  ) {
    const where: any = scope === 'user'
      ? { userId, scope: 'user' }
      : { projectId, scope: 'project' };
    const res = await this.prisma.wikiChatMessage.deleteMany({ where });
    return { deleted: res.count };
  }

  // ===================== Lint (健康检查) =====================

  /**
   * 对 Wiki 页面做完整性与一致性检查：
   *  1. 重复内容（相同 MD5 或超高相似度）
   *  2. 目录不规范（path 不在 wiki/concepts|entities|summaries/ 下）
   *  3. 口径不一致（title 含"合并/单体"与 source_file 矛盾）
   *  4. 死链 wikilinks（[[Target]] 指向不存在的页面）
   *  5. 孤立页（无任何反向链接）
   *  6. 字节雷同组（同类型页面字节数完全一致，疑似模板化幻觉）
   */
  async lintPages(projectId: string, userId: string, scope: string) {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: { id: true, path: true, title: true, content: true, pageType: true },
    });

    const issues: Array<{ type: string; severity: 'error' | 'warn' | 'info'; path: string; message: string }> = [];
    const crypto = await import('crypto');

    // 1. 重复内容（MD5）
    const hashMap = new Map<string, string[]>();
    for (const p of pages) {
      const h = crypto.createHash('md5').update(p.content).digest('hex');
      hashMap.set(h, [...(hashMap.get(h) || []), p.path]);
    }
    for (const [h, paths] of hashMap) {
      if (paths.length > 1) {
        for (const p of paths) {
          issues.push({ type: 'duplicate_content', severity: 'error', path: p, message: `与其他 ${paths.length - 1} 个页面内容完全重复` });
        }
      }
    }

    // 2. 目录不规范
    const validPrefixes = ['wiki/concepts/', 'wiki/entities/', 'wiki/summaries/'];
    for (const p of pages) {
      if (!validPrefixes.some(pre => p.path.startsWith(pre))) {
        issues.push({ type: 'invalid_path', severity: 'warn', path: p.path, message: `路径不符合三级目录规范，应在 wiki/concepts|entities|summaries/ 下` });
      }
    }

    // 3. 口径不一致
    for (const p of pages) {
      const titleHasHebing = p.title.includes('合并');
      const titleHasDanti = p.title.includes('单体');
      const sourceFromFM = /source_file:\s*(.+)/.exec(p.content)?.[1] || '';
      const srcHasHebing = sourceFromFM.includes('合并');
      const srcHasDanti = sourceFromFM.includes('单体');
      if ((titleHasHebing && srcHasDanti) || (titleHasDanti && srcHasHebing)) {
        issues.push({ type: 'caliber_mismatch', severity: 'error', path: p.path, message: `标题与 source_file 的"合并/单体"口径矛盾 (source_file=${sourceFromFM})` });
      }
    }

    // 4. 死链
    const pathIndex = new Set(pages.map(p => p.path));
    const titleIndex = new Set(pages.map(p => p.title));
    for (const p of pages) {
      const links = [...p.content.matchAll(WIKILINK_RE)].map(m => m[1]);
      for (const target of links) {
        const matched = titleIndex.has(target) || pathIndex.has(`wiki/concepts/${target}.md`) || pathIndex.has(`wiki/entities/${target}.md`) || pathIndex.has(`wiki/summaries/${target}.md`);
        if (!matched) {
          issues.push({ type: 'dead_link', severity: 'warn', path: p.path, message: `[[${target}]] 指向不存在的页面` });
        }
      }
    }

    // 5. 孤立页（按 title 检索反向链接）
    const inboundCount = new Map<string, number>();
    for (const p of pages) {
      const links = [...p.content.matchAll(WIKILINK_RE)].map(m => m[1]);
      for (const t of links) inboundCount.set(t, (inboundCount.get(t) || 0) + 1);
    }
    for (const p of pages) {
      if ((inboundCount.get(p.title) || 0) === 0) {
        issues.push({ type: 'orphan', severity: 'info', path: p.path, message: `无反向链接（孤立页）` });
      }
    }

    // 6. 字节雷同组（同 page_type 下相同 content 长度 ≥ 5 个）
    const byTypeLen = new Map<string, string[]>();
    for (const p of pages) {
      const key = `${p.pageType}|${p.content.length}`;
      byTypeLen.set(key, [...(byTypeLen.get(key) || []), p.path]);
    }
    for (const [key, paths] of byTypeLen) {
      if (paths.length >= 5) {
        for (const p of paths) {
          issues.push({ type: 'template_hallucination_suspect', severity: 'warn', path: p, message: `${paths.length} 个页面字节数完全相同，疑似模板化幻觉（${key}）` });
        }
      }
    }

    const summary = {
      totalPages: pages.length,
      totalIssues: issues.length,
      byType: Object.fromEntries(
        Array.from(new Set(issues.map(i => i.type))).map(t => [t, issues.filter(i => i.type === t).length]),
      ),
      bySeverity: {
        error: issues.filter(i => i.severity === 'error').length,
        warn: issues.filter(i => i.severity === 'warn').length,
        info: issues.filter(i => i.severity === 'info').length,
      },
    };

    await this.addLog(projectId, userId, scope, 'lint', `检测到 ${issues.length} 个问题`, summary);
    return { summary, issues };
  }

  // ===================== Helpers =====================

  private inferPageType(path: string): string {
    if (path.includes('concepts/')) return 'concept';
    if (path.includes('entities/')) return 'entity';
    if (path.includes('summaries/')) return 'summary';
    return 'other';
  }
}
