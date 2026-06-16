import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import { PdfExtractService } from '../pdf/pdf-extract.service';
import { WikiService } from './wiki.service';
import { WikiSkillService } from './wiki-skill.service';
import { WikiScoringService } from './wiki-scoring.service';
import { WikiSearchIndexService } from './wiki-search-index.service';
import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import * as JSZip from 'jszip';
import { createHash } from 'crypto';
import {
  CONFIDENCE_THRESHOLD, WIKI_SCORE_LOW_THRESHOLD,
  buildConfidencePrompt, buildMergePrompt, buildAutoLearnPrompt,
} from './query-streaming-v2';

// ---------- Types ----------

export interface LlmConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
}

export interface PresetDto {
  name: string;
  provider?: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  options?: Record<string, any>;
  isActive?: boolean;
  role?: 'analysis' | 'vision';
}

export interface PresetRow {
  id: string;
  name: string;
  provider: string;
  api_url: string;
  api_key_masked: string;
  model: string;
  is_active: boolean;
  role: string;
  options: Record<string, any> | null;
  created_at: string;
}

export interface IngestResult {
  pagesCreated: number;
  paths: string[];
}

// ---------- Prompts ----------

const INGEST_SYSTEM_PROMPT = `你是一个知识库编译器。根据原始文档，生成一组结构化的 Markdown 知识页面。

规则:
1. 按主题将内容拆分为逻辑页面。每个页面应覆盖一个概念、实体或摘要。
2. 使用 wikilinks [[页面名称]] 在页面之间交叉引用。
3. 每个页面必须以 YAML frontmatter 开头: title（中文标题）, type (concept|entity|summary), tags, source_file（来源文件名）。
4. 关系复杂时使用 Mermaid 图。
5. 每个页面保持在 200-2000 字之间。
6. 输出格式: 返回 JSON 数组，每个对象包含 "path"（使用中文路径，如 "wiki/concepts/机器学习.md"、"wiki/entities/2024年资产负债表.md"）和 "content"（包含 frontmatter 的完整 markdown）。
7. **重要**: title 和路径文件名必须使用中文，便于用户理解。
8. 仅返回有效 JSON，不要 markdown 代码围栏，不要解释。
9. **关键**: 必须从文件名和文件夹路径中提取关键元信息（如公司名称、时间周期、报表类型等），并明确写入生成内容中。例如文件名"202212云创科技报表（单体）.xls"应在内容中明确说明这是"陕西云创网络科技股份有限公司2022年12月单体财务报表"。
10. 对于财务报表类文件，必须保留完整的数值数据（收入、利润、资产等），不要只做概要总结而丢失关键数字。
11. 自动识别文件类型（财务报表、经营数据、合同公文、会议纪要、人事行政、技术文档等），在 frontmatter 中添加 doc_type 字段标注文件类型。
12. 对数值密集型文件（财务报表、经营数据等），优先使用 Markdown 表格展示数据，而非纯文字描述，保留完整的行列结构和数值。
13. **【强约束】禁止跨文件复用数据**：每份源文件必须独立提取数据。即使多份文件结构相同（如每月财务报表、每季度经营数据），也必须**逐份重新读取并核对真实数字**，严禁以任何文件的数据"填模板"复制到其他文件的 wiki 页面中。若无法获取某份文件的具体数值，必须在该文件对应页面明确写"数据待核实"而不能编造。
14. **【强约束】口径强制一致**：财务报表必须明确区分"合并"与"单体"口径。frontmatter 的 source_file、标题、正文中的"合并/单体"字样必须三者匹配，否则视为无效页面。
15. **【强约束】数值自检**：每个 entity 页面至少保留 5 个可核对的原始数字（保留完整精度），并在内容中标注该数字对应的源文件 Sheet 名（如"M2102 1.1 利润表"）和所在行的项目名。禁止仅输出概要性描述而丢失原始数字。
16. **【强约束】路径唯一性**：仅允许三级目录 wiki/concepts/、wiki/entities/、wiki/summaries/。禁止使用 wiki/summary/（单数）、wiki/ingest/、wiki/other/ 等任何变体。
17. **【强约束】周期聚合**：同一期间（如 2025-06）的利润表/资产负债表/现金流量表应放在同一子目录 wiki/entities/月度报表/<期间>/ 下，并生成 index.md 作为聚合入口。
18. **【强约束】去重校验**：生成的 JSON 数组中，任意两个不同 path 的 content 若 MD5 一致或文本相似度 > 95%，必须合并为一条或至少有一条标注 duplicate_of 字段指向原始页。
19. **【最高强约束】禁止重新解读日期/年份**：文件名和内容中标注的年份、日期、期间，必须原样使用，严禁自行推测或重新解读。例如文件名为"2025年末主营业务项目明细"，则其中的数据就是2025年数据，禁止将其解读为"虽然标题写2025年但实际是2024年数据"。如果文件内容和文件名的年份看似矛盾，直接使用文件内容中明确标注的年份，若无法确定则标注"年份待确认"。`;

const QUERY_SYSTEM_PROMPT = `你是一个知识库问答助手。请严格基于提供的 Wiki 知识库内容回答问题。

核心规则（最高优先级）：
1. **只使用知识库中原文存在的数据**。如果知识库中没有用户查询的数据，直接说明"该数据在知识库中未找到"，然后建议用户上传相关资料。
2. **严禁推测、推断、估算、虚构任何数据**。不要用其他年份或其他维度的数据来推测目标数据。不要生成"推断依据"或"合理推测"内容。
3. **年份严格匹配**：用户问2024年数据就只能返回明确标注为2024年的数据，不能把2025年的数据当成2024年的来返回，反之亦然。如果知识库中某页面的 source_file 标注的年份和页面标题的年份不一致，以 source_file 中的年份为准。
4. 使用 Markdown 格式化回答。引用知识页面时使用 [[页面名称]] 链接。
5. 回答中引用的每个数字和事实必须能在知识库原文中找到出处。`;

// ---------- Service ----------

@Injectable()
export class WikiLlmService {
  private readonly logger = new Logger(WikiLlmService.name);

  constructor(
    private prisma: PrismaService,
    private cosService: CosService,
    private pdfExtractService: PdfExtractService,
    private wikiService: WikiService,
    private wikiSkillService: WikiSkillService,
    private wikiScoringService: WikiScoringService,
    private wikiSearchIndexService: WikiSearchIndexService,
  ) {}

  // ===================== Preset CRUD =====================

  private scopeWhere(projectId: string, userId: string, scope: string) {
    return scope === 'user'
      ? { userId, scope: 'user' as const, projectId: '' }
      : { projectId, scope: 'project' as const, userId: '' };
  }

  private maskKey(key: string): string {
    if (!key || key.length < 8) return '***';
    return key.slice(0, 5) + '...' + key.slice(-4);
  }

  private toPresetRow(cfg: any): PresetRow {
    let opts: Record<string, any> | null = null;
    try { opts = cfg.options ? JSON.parse(cfg.options) : null; } catch { opts = null; }
    return {
      id: cfg.id,
      name: cfg.name || '',
      provider: cfg.provider || 'openai_compatible',
      api_url: cfg.apiUrl,
      api_key_masked: this.maskKey(cfg.apiKey),
      model: cfg.model,
      is_active: cfg.isActive,
      role: cfg.role || 'analysis',
      options: opts,
      created_at: cfg.createdAt?.toISOString?.() || '',
    };
  }

  async listPresets(projectId: string, userId: string, scope: string): Promise<PresetRow[]> {
    const rows = await this.prisma.wikiLlmConfig.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.toPresetRow(r));
  }

  async createPreset(projectId: string, userId: string, scope: string, dto: PresetDto): Promise<PresetRow> {
    const pId = scope === 'user' ? '' : projectId;
    const uId = scope === 'user' ? userId : '';

    const role = dto.role || 'analysis';
    const row = await this.prisma.wikiLlmConfig.create({
      data: {
        projectId: pId,
        userId: uId,
        scope,
        role,
        name: dto.name,
        provider: dto.provider || 'openai_compatible',
        apiUrl: dto.apiUrl,
        apiKey: dto.apiKey,
        model: dto.model,
        isActive: dto.isActive || false,
        options: dto.options ? JSON.stringify(dto.options) : null,
      },
    });

    if (dto.isActive) {
      await this.prisma.wikiLlmConfig.updateMany({
        where: { ...this.scopeWhere(projectId, userId, scope), role, NOT: { id: row.id } },
        data: { isActive: false },
      });
    }

    return this.toPresetRow(row);
  }

  async updatePreset(id: string, dto: Partial<PresetDto>): Promise<PresetRow> {
    const data: any = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.provider !== undefined) data.provider = dto.provider;
    if (dto.apiUrl !== undefined) data.apiUrl = dto.apiUrl;
    if (dto.apiKey !== undefined) data.apiKey = dto.apiKey;
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.options !== undefined) data.options = JSON.stringify(dto.options);

    const row = await this.prisma.wikiLlmConfig.update({ where: { id }, data });
    return this.toPresetRow(row);
  }

  async deletePreset(id: string): Promise<void> {
    await this.prisma.wikiLlmConfig.delete({ where: { id } });
  }

  async activatePreset(projectId: string, userId: string, scope: string, id: string): Promise<void> {
    const target = await this.prisma.wikiLlmConfig.findUnique({ where: { id } });
    const role = target?.role || 'analysis';
    await this.prisma.wikiLlmConfig.updateMany({
      where: { ...this.scopeWhere(projectId, userId, scope), role },
      data: { isActive: false },
    });
    await this.prisma.wikiLlmConfig.update({
      where: { id },
      data: { isActive: true },
    });
  }

  async getRawPreset(id: string): Promise<{ apiUrl: string; apiKey: string; model: string } | null> {
    const cfg = await this.prisma.wikiLlmConfig.findUnique({ where: { id } });
    if (!cfg) return null;
    return { apiUrl: cfg.apiUrl, apiKey: cfg.apiKey, model: cfg.model };
  }

  async testConnection(apiUrl: string, apiKey: string, model?: string): Promise<{ ok: boolean; models?: any[]; error?: string }> {
    try {
      const url = apiUrl.replace(/\/+$/, '') + '/models';
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => '');
        return { ok: false, error: `HTTP ${resp.status}: ${txt.slice(0, 200)}` };
      }
      const data = await resp.json();
      const models = data.data || [];
      return { ok: true, models };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  async getActiveConfig(projectId: string, userId: string, scope: string): Promise<LlmConfig | null> {
    const cfg = await this.prisma.wikiLlmConfig.findFirst({
      where: { ...this.scopeWhere(projectId, userId, scope), isActive: true, role: 'analysis' },
    });
    if (cfg) return { apiUrl: cfg.apiUrl, apiKey: cfg.apiKey, model: cfg.model };

    const fallbackScope = scope === 'user' ? 'project' : 'user';
    const fallback = await this.prisma.wikiLlmConfig.findFirst({
      where: { ...this.scopeWhere(projectId, userId, fallbackScope), isActive: true, role: 'analysis' },
    });
    if (fallback) return { apiUrl: fallback.apiUrl, apiKey: fallback.apiKey, model: fallback.model };

    return null;
  }

  async getActiveVisionConfig(projectId: string, userId: string, scope: string): Promise<LlmConfig | null> {
    const cfg = await this.prisma.wikiLlmConfig.findFirst({
      where: { ...this.scopeWhere(projectId, userId, scope), isActive: true, role: 'vision' },
    });
    if (cfg) return { apiUrl: cfg.apiUrl, apiKey: cfg.apiKey, model: cfg.model };

    const fallbackScope = scope === 'user' ? 'project' : 'user';
    const fallback = await this.prisma.wikiLlmConfig.findFirst({
      where: { ...this.scopeWhere(projectId, userId, fallbackScope), isActive: true, role: 'vision' },
    });
    if (fallback) return { apiUrl: fallback.apiUrl, apiKey: fallback.apiKey, model: fallback.model };

    return null;
  }

  // ===================== LLM Call Helper =====================

  private async callLlm(
    config: LlmConfig,
    systemPrompt: string,
    userMessage: string,
  ): Promise<{ content: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
    const url = config.apiUrl.replace(/\/+$/, '') + '/chat/completions';

    const body = {
      model: config.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.3,
      max_tokens: 8000,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 300_000);

    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (fetchErr: any) {
      clearTimeout(timeout);
      this.logger.error(`LLM fetch failed: ${fetchErr.message} | url=${url} | model=${config.model} | msgLen=${userMessage.length}`);
      throw new Error(`LLM 请求失败: ${fetchErr.message}`);
    }
    clearTimeout(timeout);

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      this.logger.error(`LLM API error ${resp.status}: ${errText.slice(0, 300)} | model=${config.model} | msgLen=${userMessage.length}`);
      throw new Error(`LLM API error ${resp.status}: ${errText.slice(0, 200)}`);
    }

    const data = await resp.json();
    const usage = data.usage || {};
    return {
      content: data.choices?.[0]?.message?.content || '',
      usage: {
        promptTokens: usage.prompt_tokens || 0,
        completionTokens: usage.completion_tokens || 0,
        totalTokens: usage.total_tokens || 0,
      },
    };
  }

  // ===================== Ingest =====================

  async ingest(
    projectId: string,
    userId: string,
    scope: string,
    filePaths: string[],
  ): Promise<IngestResult> {
    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      throw new Error('请先配置AI模型并激活（API URL 和 API Key）');
    }

    const allCreatedPaths: string[] = [];
    const ingestPrompt = await this.wikiSkillService.getIngestPrompt(projectId);

    for (const filePath of filePaths) {
      try {
        const content = await this.readCosFileContent(projectId, userId, filePath, scope);
        if (!content) {
          this.logger.warn(`Skip empty/unreadable file: ${filePath}`);
          continue;
        }

        const fileName = filePath.split('/').pop() || filePath;
        const folderPath = filePath.includes('/') ? filePath.substring(0, filePath.lastIndexOf('/')) : '';
        const userMsg = `File: ${fileName}\nFolder: ${folderPath || '(root)'}\nFull Path: ${filePath}\n\n---\n\n${content.slice(0, 60000)}`;

        const { content: llmReply } = await this.callLlm(config, ingestPrompt, userMsg);

        // Parse JSON response
        let pages: { path: string; content: string }[];
        try {
          const cleaned = llmReply.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
          pages = JSON.parse(cleaned);
          if (!Array.isArray(pages)) throw new Error('not an array');
        } catch {
          // Fallback: create a single page from the whole response
          const stem = fileName.replace(/\.[^.]+$/, '');
          pages = [{
            path: `wiki/ingest/${stem}.md`,
            content: `---\ntitle: ${stem}\ntype: summary\ntags: [ingest]\n---\n\n${llmReply}`,
          }];
        }

        // Save each generated page
        for (const pg of pages) {
          if (!pg.path || !pg.content) continue;
          const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
          await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
          allCreatedPaths.push(pagePath);
        }

        // Log the ingest operation
        await this.wikiService.addLog(projectId, userId, scope, 'ingest',
          `导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
          { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path) },
        );
      } catch (err: any) {
        this.logger.error(`Ingest failed for ${filePath}: ${err.message}`);
        await this.wikiService.addLog(projectId, userId, scope, 'ingest',
          `导入文件 ${filePath} 失败: ${err.message}`,
          { sourceFile: filePath, error: err.message },
        );
        throw err;
      }
    }

    return { pagesCreated: allCreatedPaths.length, paths: allCreatedPaths };
  }

  // ===================== Ingest (Streaming with progress) =====================

  /**
   * Single-file LLM ingest helper. Returns parsed pages and token usage.
   */
  private async ingestSingleFile(
    config: LlmConfig,
    ingestPrompt: string,
    projectId: string,
    userId: string,
    filePath: string,
    scope: string,
    visionConfig?: LlmConfig | null,
    preReadContent?: string,
  ): Promise<{ pages: { path: string; content: string }[]; tokens: number; rejected?: { path: string; reason: string }[] }> {
    const content = preReadContent || await this.readCosFileContent(projectId, userId, filePath, scope, visionConfig || undefined);
    if (!content) return { pages: [], tokens: 0 };

    const fileName = filePath.split('/').pop() || filePath;
    const folderPath = filePath.includes('/') ? filePath.substring(0, filePath.lastIndexOf('/')) : '';

    // Check for existing wiki pages from this source file (incremental merge)
    let existingContext = '';
    try {
      const existingPaths = await this.wikiService.getSourceFilePagePaths(projectId, userId, scope, filePath);
      if (existingPaths.length > 0) {
        const existingPages = await this.wikiService.getPagesByPaths(projectId, userId, scope, existingPaths);
        if (existingPages.length > 0) {
          const pagesText = existingPages.map(p => `=== ${p.path} ===\n${p.content}`).join('\n\n');
          existingContext = `\n\n---\n\n【增量更新模式】以下是该文件之前学习生成的 Wiki 页面（共 ${existingPages.length} 个）。请严格遵循以下规则：\n- 保持页面数量和粒度：不要将多个页面合并为一个，每个现有页面应单独保留\n- 内容未变的页面：保持原有 path 和内容不变，直接输出\n- 内容有变化的页面：保持原有 path，更新内容\n- 新增知识点：创建新页面\n- 概念页面(wiki/concepts/)：必须保留，不得删除或合并\n- path 格式：所有 entity 页面必须使用 wiki/entities/ 前缀（复数），概念页面使用 wiki/concepts/ 前缀，摘要页面使用 wiki/summaries/ 前缀\n- 语言：所有 path 和内容必须使用中文\n\n${pagesText.slice(0, 20000)}`;
        }
      }
    } catch (err: any) {
      this.logger.warn(`Failed to load existing pages for incremental merge: ${err.message}`);
    }

    const userMsg = `File: ${fileName}\nFolder: ${folderPath || '(root)'}\nFull Path: ${filePath}\n\n---\n\n${content.slice(0, 60000)}${existingContext}`;

    const llmResult = await this.callLlm(config, ingestPrompt, userMsg);
    let pages: { path: string; content: string }[];
    try {
      const cleaned = llmResult.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
      pages = JSON.parse(cleaned);
      if (!Array.isArray(pages)) throw new Error('not an array');
    } catch {
      const stem = fileName.replace(/\.[^.]+$/, '');
      pages = [{
        path: `wiki/ingest/${stem}.md`,
        content: `---\ntitle: ${stem}\ntype: summary\ntags: [ingest]\n---\n\n${llmResult.content}`,
      }];
    }

    // Post-generation validation: filter duplicates, path conflicts, hallucinations
    const { accepted, rejected } = await this.validateGeneratedPages(pages, projectId, userId, scope, filePath);
    if (rejected.length > 0) {
      this.logger.warn(`Validation rejected ${rejected.length} pages for ${filePath}: ${rejected.map(r => `${r.path}(${r.reason})`).join(', ')}`);
    }

    return { pages: accepted, tokens: llmResult.usage.totalTokens, rejected };
  }

  async *ingestStreaming(
    projectId: string,
    userId: string,
    scope: string,
    filePaths: string[],
  ): AsyncGenerator<{ type: string; data: any }> {
    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      yield { type: 'error', data: { message: '请先配置AI模型并激活（API URL 和 API Key）' } };
      return;
    }
    const visionConfig = await this.getActiveVisionConfig(projectId, userId, scope);

    const total = filePaths.length;
    const allCreatedPaths: string[] = [];
    const ingestPrompt = await this.wikiSkillService.getIngestPrompt(projectId);
    let totalTokens = 0;
    let processed = 0;

    yield { type: 'start', data: { total, message: `开始学习 ${total} 个文件...` } };

    // ── Phase 1: Fingerprint all files ──
    yield { type: 'fingerprint', data: { message: `正在分析 ${total} 个文件的结构...` } };
    const fingerprintMap = new Map<string, string[]>(); // fingerprint → filePaths
    for (const fp of filePaths) {
      const fingerprint = await this.computeFileFingerprint(projectId, userId, fp, scope);
      if (!fingerprintMap.has(fingerprint)) fingerprintMap.set(fingerprint, []);
      fingerprintMap.get(fingerprint)!.push(fp);
    }

    const groupCount = fingerprintMap.size;
    const groupSummary = Array.from(fingerprintMap.entries()).map(([fp, files]) => ({
      fingerprint: fp.slice(0, 60),
      count: files.length,
    }));
    yield { type: 'fingerprint', data: { groups: groupCount, details: groupSummary, message: `文件分组完成: ${groupCount} 组` } };

    // ── Phase 2 & 3: Process each group ──
    for (const [fingerprint, groupFiles] of fingerprintMap) {
      const sampleSize = this.computeSampleSize(groupFiles.length);
      const isFullGroup = sampleSize >= groupFiles.length;

      if (isFullGroup) {
        // Small group: learn all files via LLM
        for (const filePath of groupFiles) {
          const fileName = filePath.split('/').pop() || filePath;
          processed++;
          const fileStartTime = Date.now();
          yield { type: 'progress', data: { current: processed, total, fileName, totalTokens, message: `正在学习: ${fileName}` } };

          try {
            let content = await this.readCosFileContent(projectId, userId, filePath, scope);
            if (!content) {
              const ext = (filePath.split('.').pop() || '').toLowerCase();
              if (ext === 'pdf' && visionConfig) {
                yield { type: 'progress', data: { current: processed, total, fileName, totalTokens, message: `🔍 扫描件OCR识别中: ${fileName} (视觉模型: ${visionConfig.model})` } };
                const ocrEvents: { currentPage: number; totalPages: number; status: string; ocrTokens?: number }[] = [];
                const ocrPromise = this.readCosFileContent(projectId, userId, filePath, scope, visionConfig, (info) => {
                  ocrEvents.push(info);
                });
                // Poll for OCR progress events while waiting for the full result
                while (true) {
                  const raceResult = await Promise.race([
                    ocrPromise.then(v => ({ done: true as const, value: v })),
                    new Promise<{ done: false }>(r => setTimeout(() => r({ done: false }), 800)),
                  ]);
                  // Drain queued progress events
                  while (ocrEvents.length > 0) {
                    const ev = ocrEvents.shift()!;
                    const pagesMsg = ev.totalPages > 0
                      ? `🔍 OCR识别中: ${fileName} (第 ${ev.currentPage}/${ev.totalPages} 页)`
                      : `🔍 OCR识别中: ${fileName} (第 ${ev.currentPage} 页)`;
                    yield { type: 'ocr_progress', data: { current: processed, total, fileName, totalTokens, ocrPage: ev.currentPage, ocrTotal: ev.totalPages, ocrTokens: ev.ocrTokens || 0, message: pagesMsg } };
                  }
                  if (raceResult.done) {
                    content = raceResult.value;
                    break;
                  }
                }
              }
              if (!content) {
                const reason = ext === 'pdf'
                  ? (visionConfig ? 'PDF扫描件视觉识别失败' : '扫描件PDF需配置视觉模型，请在AI配置中新增视觉模型（如 qwen-vl-max）')
                  : '文件为空或无法读取';
                yield { type: 'skip', data: { current: processed, total, fileName, totalTokens, elapsedMs: 0, message: `跳过: ${fileName} (${reason})` } };
                continue;
              }
            }

            yield { type: 'llm', data: { current: processed, total, fileName, totalTokens, message: `AI 正在分析: ${fileName}` } };
            const { pages, tokens, rejected } = await this.ingestSingleFile(config, ingestPrompt, projectId, userId, filePath, scope, visionConfig, content);
            totalTokens += tokens;
            const elapsedMs = Date.now() - fileStartTime;

            if (rejected && rejected.length > 0) {
              yield { type: 'validation', data: { fileName, rejected, message: `校验拦截 ${rejected.length} 个页面` } };
            }

            for (const pg of pages) {
              if (!pg.path || !pg.content) continue;
              const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
              await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
              allCreatedPaths.push(pagePath);
              yield { type: 'page', data: { current: processed, total, fileName, pagePath, totalTokens, message: `生成知识页面: ${pagePath}` } };
            }

            await this.wikiService.addLog(projectId, userId, scope, 'ingest',
              `导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
              { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path), rejected: rejected?.length || 0 },
            );
            yield { type: 'done', data: { current: processed, total, fileName, pagesCreated: pages.length, totalTokens, fileTokens: tokens, elapsedMs, message: `完成: ${fileName} → ${pages.length} 个页面` } };
          } catch (err: any) {
            this.logger.error(`Ingest failed for ${filePath}: ${err.message}`);
            await this.wikiService.addLog(projectId, userId, scope, 'ingest',
              `导入文件 ${filePath} 失败: ${err.message}`,
              { sourceFile: filePath, error: err.message },
            );
            yield { type: 'file_error', data: { current: processed, total, fileName, totalTokens, elapsedMs: Date.now() - fileStartTime, message: `失败: ${fileName} - ${err.message}` } };
          }
        }
        continue; // next group
      }

      // ── Large group: sample, verify, template extract ──
      const samples = this.randomSample(groupFiles, sampleSize);
      const remaining = groupFiles.filter(f => !samples.includes(f));

      yield { type: 'fingerprint', data: { message: `同格式文件组 (${groupFiles.length} 个): 抽样 ${samples.length} 个进行 LLM 学习` } };

      // Learn sampled files via LLM
      const sampleResults: { filePath: string; pages: { path: string; content: string }[] }[] = [];
      for (const filePath of samples) {
        const fileName = filePath.split('/').pop() || filePath;
        processed++;
        const fileStartTime = Date.now();
        yield { type: 'progress', data: { current: processed, total, fileName, totalTokens, message: `[抽样] 正在学习: ${fileName}` } };

        try {
          yield { type: 'llm', data: { current: processed, total, fileName, totalTokens, message: `AI 正在分析: ${fileName}` } };
          const { pages, tokens, rejected } = await this.ingestSingleFile(config, ingestPrompt, projectId, userId, filePath, scope, visionConfig);
          totalTokens += tokens;
          const elapsedMs = Date.now() - fileStartTime;

          if (rejected && rejected.length > 0) {
            yield { type: 'validation', data: { fileName, rejected, message: `校验拦截 ${rejected.length} 个页面` } };
          }

          sampleResults.push({ filePath, pages });

          for (const pg of pages) {
            if (!pg.path || !pg.content) continue;
            const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
            await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
            allCreatedPaths.push(pagePath);
            yield { type: 'page', data: { current: processed, total, fileName, pagePath, totalTokens, message: `生成知识页面: ${pagePath}` } };
          }

          await this.wikiService.addLog(projectId, userId, scope, 'ingest',
            `[抽样学习] 导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
            { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path), mode: 'sample' },
          );
          yield { type: 'done', data: { current: processed, total, fileName, pagesCreated: pages.length, totalTokens, fileTokens: tokens, elapsedMs, message: `完成: ${fileName} → ${pages.length} 个页面` } };
        } catch (err: any) {
          this.logger.error(`Ingest failed for ${filePath}: ${err.message}`);
          yield { type: 'file_error', data: { current: processed, total, fileName, totalTokens, elapsedMs: Date.now() - fileStartTime, message: `失败: ${fileName} - ${err.message}` } };
        }
      }

      if (sampleResults.length === 0) {
        // All samples failed — skip remaining
        for (const fp of remaining) { processed++; }
        continue;
      }

      // ── Consistency check ──
      const { consistent, anomalies, templatePages } = this.checkSampleConsistency(sampleResults);
      const anomalyRate = sampleResults.length > 0 ? anomalies.length / sampleResults.length : 0;

      if (anomalyRate > 0.3) {
        // Too many anomalies → full LLM learning for all remaining files
        yield { type: 'fingerprint', data: { message: `抽样异常率 ${Math.round(anomalyRate * 100)}% > 30%，剩余 ${remaining.length} 个文件降级为全量 LLM 学习` } };

        for (const filePath of remaining) {
          const fileName = filePath.split('/').pop() || filePath;
          processed++;
          const fileStartTime = Date.now();
          yield { type: 'progress', data: { current: processed, total, fileName, totalTokens, message: `[降级全量] 正在学习: ${fileName}` } };

          try {
            yield { type: 'llm', data: { current: processed, total, fileName, totalTokens, message: `AI 正在分析: ${fileName}` } };
            const { pages, tokens, rejected } = await this.ingestSingleFile(config, ingestPrompt, projectId, userId, filePath, scope, visionConfig);
            totalTokens += tokens;
            const elapsedMs = Date.now() - fileStartTime;

            if (rejected && rejected.length > 0) {
              yield { type: 'validation', data: { fileName, rejected, message: `校验拦截 ${rejected.length} 个页面` } };
            }

            for (const pg of pages) {
              if (!pg.path || !pg.content) continue;
              const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
              await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
              allCreatedPaths.push(pagePath);
              yield { type: 'page', data: { current: processed, total, fileName, pagePath, totalTokens, message: `生成知识页面: ${pagePath}` } };
            }

            await this.wikiService.addLog(projectId, userId, scope, 'ingest',
              `[降级全量] 导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
              { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path), mode: 'fallback_full', rejected: rejected?.length || 0 },
            );
            yield { type: 'done', data: { current: processed, total, fileName, pagesCreated: pages.length, totalTokens, fileTokens: tokens, elapsedMs, message: `完成: ${fileName} → ${pages.length} 个页面` } };
          } catch (err: any) {
            this.logger.error(`Ingest failed for ${filePath}: ${err.message}`);
            yield { type: 'file_error', data: { current: processed, total, fileName, totalTokens, elapsedMs: Date.now() - fileStartTime, message: `失败: ${fileName} - ${err.message}` } };
          }
        }
      } else {
        // Consistency OK → template extract remaining files
        const templateRemaining = remaining;
        if (anomalies.length > 0) {
          yield { type: 'fingerprint', data: { message: `发现 ${anomalies.length} 个异常文件，已从模板组排除` } };
        }
        yield { type: 'template', data: { message: `抽样验证通过，剩余 ${templateRemaining.length} 个文件使用模板提取（跳过 LLM）` } };

        for (const filePath of templateRemaining) {
          const fileName = filePath.split('/').pop() || filePath;
          processed++;
          const fileStartTime = Date.now();
          yield { type: 'progress', data: { current: processed, total, fileName, totalTokens, message: `[模板提取] ${fileName}` } };

          try {
            const pages = await this.extractByTemplate(projectId, userId, filePath, scope, templatePages);
            const elapsedMs = Date.now() - fileStartTime;

            for (const pg of pages) {
              if (!pg.path || !pg.content) continue;
              const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
              await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
              allCreatedPaths.push(pagePath);
              yield { type: 'page', data: { current: processed, total, fileName, pagePath, totalTokens, message: `生成知识页面: ${pagePath}` } };
            }

            await this.wikiService.addLog(projectId, userId, scope, 'ingest',
              `[模板提取] 导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
              { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path), mode: 'template' },
            );
            yield { type: 'template_extract', data: { current: processed, total, fileName, pagesCreated: pages.length, totalTokens, elapsedMs, message: `完成: ${fileName} → ${pages.length} 个页面 (模板提取)` } };
          } catch (err: any) {
            this.logger.error(`Template extract failed for ${filePath}: ${err.message}`);
            yield { type: 'file_error', data: { current: processed, total, fileName, totalTokens, elapsedMs: Date.now() - fileStartTime, message: `模板提取失败: ${fileName} - ${err.message}` } };
          }
        }
      }
    }

    yield { type: 'complete', data: { total: allCreatedPaths.length, paths: allCreatedPaths, totalTokens, message: `学习完成，共生成 ${allCreatedPaths.length} 个知识页面` } };

    // Auto-score newly created pages
    try {
      await this.wikiScoringService.scoreAllPages(projectId, userId, scope);
    } catch (e) { this.logger.warn(`Auto-scoring failed: ${e}`); }
  }

  async cleanupSourceFileKnowledge(
    projectId: string,
    userId: string,
    scope: string,
    filePaths: string[],
    dryRun = false,
  ): Promise<{ sourceFiles: string[]; deletedPages: string[]; relatedPagesUpdated: string[]; llmPagesUpdated: string[] }> {
    const normalizePath = (value?: string | null) => String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    const basename = (value?: string | null) => {
      const normalized = normalizePath(value);
      return normalized.split('/').pop() || normalized;
    };
    const extractSourceFromContent = (content?: string | null) => {
      const match = String(content || '').match(/^\s*source_file\s*:\s*["']?([^"'\n\r]+)["']?/im);
      return match?.[1]?.trim() || '';
    };
    const normalizedFiles = [...new Set(filePaths.map(p => normalizePath(p)).filter(Boolean))];
    const sourceMatches = (sourceFile?: string | null, content?: string | null) => {
      const candidates = [sourceFile, extractSourceFromContent(content)].map(v => normalizePath(v)).filter(Boolean);
      return candidates.some(sf => normalizedFiles.some(fp => {
        const sfBase = basename(sf);
        const fpBase = basename(fp);
        return sf === fp
          || sfBase === fpBase
          || sf.endsWith(`/${fp}`)
          || fp.endsWith(`/${sf}`)
          || sf.startsWith(`${fp}/`);
      }));
    };
    const pageWhere = scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
    const allPages = await this.prisma.wikiPage.findMany({
      where: pageWhere,
      select: { id: true, path: true, title: true, content: true, sourceFile: true, pageType: true },
    });
    const sourcePages = allPages.filter(p => sourceMatches(p.sourceFile, p.content));
    const deletedPages = sourcePages.map(p => p.path);
    const sourceFiles = [...new Set(sourcePages
      .map(p => normalizePath(p.sourceFile) || extractSourceFromContent(p.content))
      .filter(Boolean))];
    if (dryRun || sourcePages.length === 0) {
      const relatedNames = this.buildDeletedKnowledgeNames(sourcePages);
      const relatedPages = allPages
        .filter(p => !deletedPages.includes(p.path) && this.contentReferencesDeletedKnowledge(p.content, relatedNames))
        .map(p => p.path);
      return { sourceFiles, deletedPages, relatedPagesUpdated: relatedPages, llmPagesUpdated: [] };
    }

    const relatedNames = this.buildDeletedKnowledgeNames(sourcePages);
    const relatedPagesUpdated: string[] = [];
    const llmPagesUpdated: string[] = [];
    const candidates = allPages.filter(p => !deletedPages.includes(p.path) && this.contentReferencesDeletedKnowledge(p.content, relatedNames));

    for (const page of candidates) {
      const cleaned = this.cleanDeletedKnowledgeReferences(page.content, relatedNames);
      if (cleaned !== page.content) {
        await this.wikiService.upsertPage(projectId, userId, scope, page.path, cleaned, page.pageType, { sourceFile: page.sourceFile || undefined });
        relatedPagesUpdated.push(page.path);
      }
    }

    const config = await this.getActiveConfig(projectId, userId, scope);
    if (config && candidates.length > 0) {
      try {
        const llmUpdates = await this.cleanupReferencesWithLlm(config, sourcePages, candidates.slice(0, 8));
        for (const update of llmUpdates) {
          const target = candidates.find(p => p.path === update.path);
          if (!target || !update.content || update.content.length < 20) continue;
          await this.wikiService.upsertPage(projectId, userId, scope, target.path, update.content, target.pageType, { sourceFile: target.sourceFile || undefined });
          llmPagesUpdated.push(update.path);
        }
      } catch (err: any) {
        this.logger.warn(`LLM cleanup source references failed: ${err.message}`);
      }
    }

    await this.prisma.wikiPage.deleteMany({ where: { id: { in: sourcePages.map(p => p.id) } } });
    await this.wikiSearchIndexService.deleteByPageIds(sourcePages.map(p => p.id));
    await this.wikiService.addLog(projectId, userId, scope, 'delete_source_knowledge',
      `删除原始资料关联知识: ${normalizedFiles.join(', ')}`,
    );
    return { sourceFiles, deletedPages, relatedPagesUpdated, llmPagesUpdated };
  }

  async cleanupMissingSourceFileKnowledge(
    projectId: string,
    userId: string,
    scope: string,
    dryRun = false,
  ): Promise<{ missingSourceFiles: string[]; sourceFiles: string[]; deletedPages: string[]; relatedPagesUpdated: string[]; llmPagesUpdated: string[] }> {
    const pageWhere = scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
    const extractSourceFromContent = (content?: string | null) => {
      const match = String(content || '').match(/^\s*source_file\s*:\s*["']?([^"'\n\r]+)["']?/im);
      return match?.[1]?.trim()?.replace(/^\/+/, '') || '';
    };
    const pages = await this.prisma.wikiPage.findMany({
      where: pageWhere,
      select: { sourceFile: true, content: true },
    });
    const sourceFiles = [...new Set(
      pages.map(p => p.sourceFile?.replace(/^\/+/, '').trim() || extractSourceFromContent(p.content)).filter(Boolean) as string[],
    )];
    if (sourceFiles.length === 0) {
      return { missingSourceFiles: [], sourceFiles: [], deletedPages: [], relatedPagesUpdated: [], llmPagesUpdated: [] };
    }

    const space = scope === 'user' ? 'personal' : 'shared';
    const cosFiles = await this.prisma.cosFile.findMany({
      where: scope === 'user'
        ? { userId, projectId, space }
        : { projectId, space },
      select: { relPath: true, fileName: true },
    });
    const existingRelPaths = new Set(cosFiles.map(f => (f.relPath || '').replace(/^\/+/, '').trim()).filter(Boolean));
    const existingFileNames = new Set(cosFiles.map(f => (f.fileName || '').trim()).filter(Boolean));
    const missingSourceFiles = sourceFiles.filter(sourceFile =>
      !existingRelPaths.has(sourceFile) && !(sourceFile.indexOf('/') === -1 && existingFileNames.has(sourceFile)),
    );
    if (missingSourceFiles.length === 0) {
      return { missingSourceFiles: [], sourceFiles: [], deletedPages: [], relatedPagesUpdated: [], llmPagesUpdated: [] };
    }

    const result = await this.cleanupSourceFileKnowledge(projectId, userId, scope, missingSourceFiles, dryRun);
    return { missingSourceFiles, ...result };
  }

  private buildDeletedKnowledgeNames(pages: { path: string; title: string; sourceFile?: string | null }[]): Set<string> {
    const names = new Set<string>();
    for (const p of pages) {
      if (p.title) names.add(p.title);
      const pathStem = p.path.split('/').pop()?.replace(/\.md$/, '') || '';
      const pathNoExt = p.path.replace(/\.md$/, '');
      const sourceBase = p.sourceFile?.split('/').pop() || '';
      [p.path, pathNoExt, pathStem, p.title || '', p.sourceFile || '', sourceBase]
        .map(v => v.trim())
        .filter(v => v.length > 0)
        .forEach(v => names.add(v));
    }
    return names;
  }

  private contentReferencesDeletedKnowledge(content: string, names: Set<string>): boolean {
    for (const name of names) {
      if (name.length > 3 && content.includes(name)) return true;
    }
    return false;
  }

  private cleanDeletedKnowledgeReferences(content: string, names: Set<string>): string {
    const nameList = [...names].filter(n => n.length > 0).sort((a, b) => b.length - a.length);
    const shouldRemoveLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      const linkedDeleted = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = linkedDeleted.exec(line))) {
        if (names.has(match[1].trim())) return true;
      }
      return nameList.some(name => name.length > 4 && line.includes(name) && /^(?:[-*+>]\s+|\|)|source_file|相关|引用|来源/.test(trimmed));
    };
    const wikilinkCleaned = content.replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g, (full, target) => {
      return names.has(String(target).trim()) ? '' : full;
    });
    return wikilinkCleaned
      .split('\n')
      .filter(line => !shouldRemoveLine(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd();
  }

  private async cleanupReferencesWithLlm(
    config: LlmConfig,
    sourcePages: { path: string; title: string | null; sourceFile: string | null }[],
    candidates: { path: string; title: string | null; content: string }[],
  ): Promise<{ path: string; content: string }[]> {
    const systemPrompt = '你是知识库清理助手。用户删除了原始资料，必须从其他知识页中删除只依赖这些资料的引用、段落、列表项、wikilink、关系说明和图谱边。保留与删除资料无关的内容。只返回 JSON 数组，元素格式为 {"path":"原路径","content":"清理后的完整Markdown"}。不要解释，不要代码围栏。';
    const deleted = sourcePages.map(p => `- path: ${p.path}\n  title: ${p.title || ''}\n  sourceFile: ${p.sourceFile || ''}`).join('\n');
    const pageText = candidates.map(p => `### PAGE ${p.path}\nTITLE: ${p.title || ''}\nCONTENT:\n${p.content.slice(0, 6000)}`).join('\n\n---\n\n');
    const userMessage = `已删除的知识页/源资料:\n${deleted}\n\n请清理以下候选页面中对上述资料的引用和关联内容，只返回需要更新的页面 JSON 数组。\n\n${pageText}`;
    const result = await this.callLlm(config, systemPrompt, userMessage);
    const cleaned = result.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed.filter(p => p?.path && p?.content) : [];
  }

  // ===================== Query =====================

  async query(
    projectId: string,
    userId: string,
    scope: string,
    question: string,
  ): Promise<string> {
    const directAnswer = this.getDirectChatAnswer(question);
    if (directAnswer) {
      return directAnswer;
    }

    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      throw new Error('请先配置AI模型并激活');
    }

    const searchResult = await this.wikiSearchIndexService.searchPages(
      projectId, userId, scope, question, WikiLlmService.MAX_CANDIDATE_PAGES,
    );

    if (searchResult.totalPages === 0) {
      return '知识库中暂无内容。请先对原始资料执行「AI学习」，生成知识页面后再提问。';
    }

    const keywords = this.extractKeywords(question);
    const hitIds = searchResult.hits.map(hit => hit.pageId);
    const hitPages = hitIds.length
      ? await this.prisma.wikiPage.findMany({
        where: { id: { in: hitIds } },
        select: { id: true, path: true, title: true, content: true, scoreTotal: true, sourceFile: true },
      })
      : [];
    const byId = new Map(hitPages.map(page => [page.id, page]));
    const candidatePages = searchResult.hits
      .map(hit => {
        const page = byId.get(hit.pageId);
        return page ? { ...page, score: hit.score } : null;
      })
      .filter(Boolean) as (typeof hitPages[number] & { score: number })[];
    const bestScore = candidatePages[0]?.score || 0;

    if (candidatePages.length === 0) {
      const answer = this.buildNoHitAnswer(question, searchResult.keywords, searchResult.totalPages);
      await this.wikiService.addLog(projectId, userId, scope, 'query',
        `知识库问答未命中: ${question.slice(0, 80)}`,
        { question, answerLength: answer.length, mode: 'index_no_hit', confidence: 0, pagesScanned: searchResult.totalPages, pagesUsed: 0, keywords: searchResult.keywords },
      );
      return answer;
    }

    // Step 1: Wiki answer
    const queryPrompt = await this.wikiSkillService.getQueryPrompt(projectId, question);
    const wikiContext = this.buildWikiContext(candidatePages);
    const wikiResult = await this.callLlm(config, queryPrompt,
      `Knowledge Base Context:\n\n${wikiContext}\n\n---\n\nQuestion: ${question}`);
    let answer = wikiResult.content;
    let mode = 'wiki_only';

    // Step 2: Confidence check
    const scoreIsLow = bestScore < WIKI_SCORE_LOW_THRESHOLD;
    let needsFallback = scoreIsLow;
    let confidence = scoreIsLow ? 0.3 : 1.0;

    if (!scoreIsLow) {
      try {
        const { systemPrompt: es, userMsg: eu } = buildConfidencePrompt(question, answer);
        const evalRes = await this.callLlm(config, es, eu);
        const parsed = JSON.parse(evalRes.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim());
        confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0.5;
        needsFallback = confidence < CONFIDENCE_THRESHOLD;
      } catch { needsFallback = false; }
    }

    // Step 3: Raw file fallback
    if (needsFallback && bestScore >= WikiLlmService.RAW_FALLBACK_MIN_WIKI_SCORE) {
      try {
        const rawFiles = this.getCandidateSourceFiles(candidatePages)
          .filter(n => {
            const ext = (n.split('.').pop() || '').toLowerCase();
            return WikiLlmService.READABLE_EXTS.has(ext);
          })
          .slice(0, WikiLlmService.RAW_FALLBACK_MAX_SOURCE_FILES);
        const rawContents: { path: string; content: string; score: number }[] = [];
        for (const fp of rawFiles) {
          try {
            const content = await this.readCosFileContent(projectId, userId, fp, scope);
            if (content && content.length > 50) {
              const s = this.scorePage({ title: fp, content }, keywords);
              if (s > 0) rawContents.push({ path: fp, content, score: s });
            }
          } catch { /* skip */ }
        }
        rawContents.sort((a, b) => b.score - a.score);
        const topRaw = rawContents.slice(0, 10);
        if (topRaw.length > 0) {
          const batches = this.splitIntoBatches(
            topRaw.map(f => ({ path: f.path, title: f.path, content: f.content, score: f.score })),
            WikiLlmService.MAP_MODE_MAX_CHARS, WikiLlmService.CONTEXT_TOKEN_BUDGET);
          const exts: string[] = [];
          for (let i = 0; i < batches.length; i++) {
            exts.push(await this.mapExtract(config, question, batches[i], i, batches.length));
          }
          const { systemPrompt: ms, userMsg: mu } = buildMergePrompt(question, answer, exts, queryPrompt);
          const merged = await this.callLlm(config, ms, mu);
          answer = merged.content;
          mode = 'wiki_plus_raw';
          // Auto-learn
          try {
            const { systemPrompt: ls, userMsg: lu } = buildAutoLearnPrompt(question, exts);
            const lr = await this.callLlm(config, ls, lu);
            const cleaned = lr.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
            const pages: { path: string; content: string }[] = JSON.parse(cleaned);
            for (const pg of pages) {
              if (!pg.path || !pg.content) continue;
              const pp = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
              await this.wikiService.upsertPage(projectId, userId, scope, pp, pg.content);
            }
          } catch { /* auto-learn best effort */ }
        }
      } catch { /* COS listing failed */ }
    }

    // Increment queryHitCount for pages used in Q&A
    const hitPageIds = candidatePages.map(p => p.id).filter(Boolean);
    if (hitPageIds.length > 0) {
      this.wikiScoringService.incrementQueryHit(hitPageIds).catch(() => {});
    }

    await this.wikiService.addLog(projectId, userId, scope, 'query',
      `知识库问答: ${question.slice(0, 80)}`,
      { question, answerLength: answer.length, mode, confidence },
    );
    return answer;
  }

  // ===================== Keyword & Scoring Helpers =====================

  /**
   * Extract keywords from a Chinese/mixed question.
   * Chinese text has no spaces, so we extract:
   * - Consecutive Chinese character segments (2-4 chars, sliding window)
   * - Numbers and year patterns (2022, 2024年)
   * - Non-CJK words (split by whitespace)
   */
  private extractKeywords(question: string): string[] {
    const kws = new Set<string>();
    // 1. Extract number/year patterns: 2022, 2024年, 2022年-2024年
    const numPatterns = question.match(/\d{4}年?/g) || [];
    numPatterns.forEach(n => kws.add(n));
    // 2. Extract consecutive CJK segments (2-4 chars sliding window)
    const cjkRuns = question.match(/[\u4e00-\u9fff\u3400-\u4dbf]+/g) || [];
    for (const run of cjkRuns) {
      // Full run if <= 6 chars (e.g. "云创科技", "单体", "收入数据")
      if (run.length >= 2 && run.length <= 6) kws.add(run);
      // Sliding windows: 2-char and 3-char and 4-char
      for (let len = 2; len <= Math.min(4, run.length); len++) {
        for (let i = 0; i <= run.length - len; i++) {
          kws.add(run.slice(i, i + len));
        }
      }
    }
    // 3. Bare 4-digit numbers not followed by 年 (e.g. "2022-2024" → "2022", "2024")
    const bareNums = question.match(/\d{4}/g) || [];
    bareNums.forEach(n => kws.add(n));
    // 4. Non-CJK words (e.g. English terms), filter out punctuation-only fragments
    const nonCjk = question.replace(/[\u4e00-\u9fff\u3400-\u4dbf]+/g, ' ')
      .split(/[\s\-\/,;，；、]+/).filter(w => /[a-zA-Z]/.test(w) && w.length > 1);
    nonCjk.forEach(w => kws.add(w.toLowerCase()));
    // Filter out very common/meaningless 2-char combos
    const stopWords = new Set(['列出', '查询', '查看', '显示', '什么', '哪些', '怎么', '如何', '多少', '请问', '告诉', '帮我', '可以', '一下', '的是']);
    return Array.from(kws).filter(k => !stopWords.has(k) && k.length >= 2);
  }

  private getDirectChatAnswer(question: string): string | null {
    const text = question.trim();
    const normalized = text.replace(/[\s，,。.!！?？~～]/g, '').toLowerCase();
    if (!normalized) return null;

    const replies: Record<string, string> = {
      '在': '在的，我是知识库问答助手。你可以直接问我知识库里的内容，例如报表数据、制度条款、项目资料或文件里的关键信息。',
      '在吗': '在的，我是知识库问答助手。你可以直接问我知识库里的内容，例如报表数据、制度条款、项目资料或文件里的关键信息。',
      '在不在': '在的，我是知识库问答助手。你可以直接问我知识库里的内容，例如报表数据、制度条款、项目资料或文件里的关键信息。',
      '有人吗': '在的，我可以帮你查询和整理知识库内容。请告诉我你想查什么。',
      '你好': '你好，我是知识库问答助手。你可以问我知识库里的内容，我会尽量基于已学习资料回答。',
      '您好': '您好，我是知识库问答助手。你可以问我知识库里的内容，我会尽量基于已学习资料回答。',
      '嗨': '你好，我在。你可以直接问我知识库里的内容。',
      '哈喽': '你好，我在。你可以直接问我知识库里的内容。',
      'hello': '你好，我在。你可以直接问我知识库里的内容。',
      'hi': '你好，我在。你可以直接问我知识库里的内容。',
      'hey': '你好，我在。你可以直接问我知识库里的内容。',
      '早上好': '早上好，我在。你可以直接问我知识库里的内容。',
      '上午好': '上午好，我在。你可以直接问我知识库里的内容。',
      '下午好': '下午好，我在。你可以直接问我知识库里的内容。',
      '晚上好': '晚上好，我在。你可以直接问我知识库里的内容。',
      '谢谢': '不客气，如果还需要查询知识库内容，可以继续告诉我。',
      '感谢': '不客气，如果还需要查询知识库内容，可以继续告诉我。',
      '辛苦了': '不辛苦，如果还需要查询知识库内容，可以继续告诉我。',
      '你是谁': '我是知识库问答助手，负责基于已学习的 Wiki 知识页面和原始资料回答问题。',
      '你能做什么': '我可以基于知识库回答问题、整理资料要点，并在回答中提供可追溯引用。你可以直接输入具体问题。',
      '怎么用': '你可以直接输入具体问题，例如“2025年6月净利润是多少”或“某份制度的报销规则是什么”。我会在需要时检索知识库并生成回答。',
      '如何使用': '你可以直接输入具体问题，例如“2025年6月净利润是多少”或“某份制度的报销规则是什么”。我会在需要时检索知识库并生成回答。',
      '帮助': '你可以直接输入具体问题，例如“2025年6月净利润是多少”或“某份制度的报销规则是什么”。我会在需要时检索知识库并生成回答。',
      'help': '你可以直接输入具体问题，例如“2025年6月净利润是多少”或“某份制度的报销规则是什么”。我会在需要时检索知识库并生成回答。',
    };

    return replies[normalized] || null;
  }

  private buildNoHitAnswer(question: string, keywords: string[], pagesScanned: number): string {
    const keywordText = keywords.slice(0, 8).join('、') || question.trim();
    return `知识库中未找到与「${question.trim()}」直接相关的资料。\n\n已通过 Wiki 索引检索 ${pagesScanned} 个知识页面，关键词「${keywordText}」未达到最低命中条件，因此没有继续读取原始文件，避免无效全量扫描。\n\n如果你确认资料应该存在，请先检查是否已执行「AI学习」，或换一个更接近文件标题/页面标题的关键词再查。`;
  }

  private getCandidateSourceFiles(pages: { sourceFile?: string | null }[]): string[] {
    return [...new Set(pages.map(p => (p.sourceFile || '').trim()).filter(Boolean))];
  }

  /**
   * Score a wiki page against extracted keywords.
   * Title matches are weighted 3x, content matches 1x.
   * Returns a combined score.
   */
  private scorePage(page: { title: string | null; content: string }, keywords: string[]): number {
    const titleLower = (page.title || '').toLowerCase();
    const contentLower = page.content.toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      const kwLower = kw.toLowerCase();
      if (titleLower.includes(kwLower)) score += 3;
      if (contentLower.includes(kwLower)) score += 1;
    }
    return score;
  }

  // ===================== Map-Reduce Context Engineering =====================

  // Rough token estimation: ~1.5 tokens per Chinese char, ~0.25 per ASCII char
  private estimateTokens(text: string): number {
    let tokens = 0;
    for (const ch of text) {
      tokens += ch.charCodeAt(0) > 0x7f ? 1.5 : 0.25;
    }
    return Math.ceil(tokens);
  }

  // Minimum relevance score to include a page (filters out noise)
  private static readonly MIN_RELEVANCE_SCORE = 2;
  // Max tokens to send per LLM call (leave room for system prompt + answer)
  private static readonly CONTEXT_TOKEN_BUDGET = 60000;
  // Max content chars per page in direct mode
  private static readonly DIRECT_MODE_MAX_CHARS = 8000;
  // Max content chars per page in map phase (more generous since we're extracting)
  private static readonly MAP_MODE_MAX_CHARS = 12000;
  // Max total chars for wiki context sent to LLM (~80K tokens for Chinese, leave room for system prompt + answer)
  private static readonly MAX_WIKI_CONTEXT_CHARS = 120000;
  // Max number of candidate pages to consider (prevents flooding LLM with hundreds of low-relevance pages)
  private static readonly MAX_CANDIDATE_PAGES = 30;
  private static readonly RAW_FALLBACK_MIN_WIKI_SCORE = 3;
  private static readonly RAW_FALLBACK_MAX_SOURCE_FILES = 5;

  /**
   * Build wiki context string from candidate pages, respecting MAX_WIKI_CONTEXT_CHARS budget.
   * Pages are assumed to be sorted by score descending. Stops adding pages once budget is exhausted.
   */
  private buildWikiContext(
    pages: { path: string; title: string | null; content: string }[],
  ): string {
    const parts: string[] = [];
    let totalChars = 0;
    const separator = '\n\n---\n\n';
    for (const p of pages) {
      const block = `## ${p.title || p.path}\n\n${p.content.slice(0, WikiLlmService.DIRECT_MODE_MAX_CHARS)}`;
      if (totalChars + block.length + separator.length > WikiLlmService.MAX_WIKI_CONTEXT_CHARS && parts.length > 0) {
        break;
      }
      parts.push(block);
      totalChars += block.length + separator.length;
    }
    return parts.join(separator);
  }

  /**
   * Split scored pages into batches that each fit within the token budget.
   * Each batch is a list of pages whose combined content fits the budget.
   */
  private splitIntoBatches(
    pages: { path: string; title: string | null; content: string; score: number }[],
    maxCharsPerPage: number,
    tokenBudget: number,
  ): { path: string; title: string | null; content: string; score: number }[][] {
    const batches: typeof pages[] = [];
    let currentBatch: typeof pages = [];
    let currentTokens = 0;

    for (const page of pages) {
      const pageText = `## ${page.title || page.path}\n\n${page.content.slice(0, maxCharsPerPage)}`;
      const pageTokens = this.estimateTokens(pageText);

      if (currentBatch.length > 0 && currentTokens + pageTokens > tokenBudget) {
        batches.push(currentBatch);
        currentBatch = [];
        currentTokens = 0;
      }
      currentBatch.push(page);
      currentTokens += pageTokens;
    }
    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }
    return batches;
  }

  /**
   * Map phase: ask LLM to extract ONLY the information relevant to the question
   * from a batch of pages. Returns a condensed extraction.
   */
  private async mapExtract(
    config: LlmConfig,
    question: string,
    batch: { path: string; title: string | null; content: string }[],
    batchIndex: number,
    totalBatches: number,
  ): Promise<string> {
    const context = batch
      .map(p => `## ${p.title || p.path}\n\n${p.content.slice(0, WikiLlmService.MAP_MODE_MAX_CHARS)}`)
      .join('\n\n---\n\n');

    const systemPrompt = `You are a knowledge extraction assistant. You are processing batch ${batchIndex + 1} of ${totalBatches}.
Your task: Read the provided knowledge base pages and extract ONLY the specific data, facts, numbers, and information that are directly relevant to answering the user's question.

Rules:
- Extract verbatim data (numbers, dates, names, amounts) — do NOT summarize or round numbers.
- Preserve the source page title for each piece of extracted data.
- If a page contains no relevant information, skip it entirely.
- Output in Chinese if the source content is in Chinese.
- Be thorough — extract ALL relevant data points, not just the first few.
- Output format: structured text with source attribution.`;

    const userMsg = `Question: ${question}\n\n---\n\nKnowledge Base Pages (batch ${batchIndex + 1}/${totalBatches}):\n\n${context}`;

    const { content } = await this.callLlm(config, systemPrompt, userMsg);
    return content;
  }

  /**
   * Reduce phase: synthesize all batch extractions into a final answer.
   */
  private async reduceSynthesize(
    config: LlmConfig,
    question: string,
    extractions: string[],
    queryPrompt: string,
  ): Promise<string> {
    const combined = extractions
      .map((ext, i) => `=== Batch ${i + 1} Extraction ===\n${ext}`)
      .join('\n\n');

    const systemPrompt = `${queryPrompt}

IMPORTANT: The following context was extracted from multiple batches of knowledge base pages because the total content was too large to process at once. Each batch extraction contains ONLY the data relevant to the user's question. Use ALL the extracted data to form a complete, accurate answer. Do not say data is missing if it appears in any extraction.`;

    const userMsg = `Extracted Knowledge (from ${extractions.length} batches):\n\n${combined}\n\n---\n\nQuestion: ${question}`;

    const { content } = await this.callLlm(config, systemPrompt, userMsg);
    return content;
  }

  // ===================== Search Pages =====================

  async searchPages(
    projectId: string,
    userId: string,
    scope: string,
    keyword: string,
    limit = 10,
  ): Promise<{ path: string; title: string; snippet: string; score: number }[]> {
    const result = await this.wikiSearchIndexService.searchPages(projectId, userId, scope, keyword, limit);
    return result.hits.map(hit => ({
      path: hit.path,
      title: hit.title || hit.path,
      snippet: hit.snippet,
      score: hit.score,
    }));
  }

  // ===================== Query Streaming =====================

  async *queryStreaming(
    projectId: string,
    userId: string,
    scope: string,
    question: string,
  ): AsyncGenerator<{ type: string; data: any }> {
    const directAnswer = this.getDirectChatAnswer(question);
    if (directAnswer) {
      yield { type: 'answer', data: { content: directAnswer, references: [] } };
      return;
    }

    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      yield { type: 'error', data: { message: '请先配置AI模型并激活' } };
      return;
    }

    // ===== Step 1: Search Wiki knowledge pages =====
    yield { type: 'step', data: { step: 'wiki_search', message: '📖 正在检索 Wiki 知识库...' } };

    const searchResult = await this.wikiSearchIndexService.searchPages(
      projectId, userId, scope, question, WikiLlmService.MAX_CANDIDATE_PAGES,
    );

    if (searchResult.totalPages === 0) {
      yield { type: 'answer', data: { content: '知识库中暂无内容。请先对原始资料执行「AI学习」。', references: [] } };
      return;
    }

    const keywords = this.extractKeywords(question);
    this.logger.log(`Query keywords (${keywords.length}): ${keywords.join(', ')}`);

    const hitIds = searchResult.hits.map(hit => hit.pageId);
    const hitPages = hitIds.length
      ? await this.prisma.wikiPage.findMany({
        where: { id: { in: hitIds } },
        select: { id: true, path: true, title: true, content: true, sourceFile: true },
      })
      : [];
    const byId = new Map(hitPages.map(page => [page.id, page]));
    const candidatePages = searchResult.hits
      .map(hit => {
        const page = byId.get(hit.pageId);
        return page ? { ...page, score: hit.score } : null;
      })
      .filter(Boolean) as (typeof hitPages[number] & { score: number })[];
    const bestScore = candidatePages[0]?.score || 0;

    if (candidatePages.length === 0) {
      const content = this.buildNoHitAnswer(question, searchResult.keywords, searchResult.totalPages);
      yield { type: 'step', data: { step: 'index_no_hit', message: '⚡ Wiki 索引未命中，已跳过原始文件扫描' } };
      yield { type: 'answer', data: { content, references: [] } };
      await this.wikiService.addLog(projectId, userId, scope, 'query',
        `知识库问答未命中: ${question.slice(0, 80)}`,
        { question, answerLength: content.length, referencesCount: 0, mode: 'index_no_hit', confidence: 0, pagesScanned: searchResult.totalPages, pagesUsed: 0, keywords: searchResult.keywords },
      );
      return;
    }

    const references = candidatePages.filter(p => p.score > 0).map(p => ({
      path: p.path,
      title: p.title || p.path,
    }));

    this.logger.log(`Query: ${searchResult.hits.length} indexed hits, capped to ${candidatePages.length} candidates (of ${searchResult.totalPages} total)`);

    yield { type: 'references', data: {
      references,
      message: `找到 ${candidatePages.length} 个相关知识页面 (共 ${searchResult.totalPages} 页，最高得分 ${Math.round(bestScore * 100) / 100})`,
    } };

    // ===== Step 2: Generate answer from Wiki =====
    yield { type: 'step', data: { step: 'wiki_answer', message: '🤖 基于 Wiki 知识生成回答...' } };

    const queryPrompt = await this.wikiSkillService.getQueryPrompt(projectId, question);
    const wikiContext = this.buildWikiContext(candidatePages);
    const wikiUserMsg = `Knowledge Base Context:\n\n${wikiContext}\n\n---\n\nQuestion: ${question}`;
    const wikiResult = await this.callLlm(config, queryPrompt, wikiUserMsg);
    const wikiAnswer = wikiResult.content;

    // ===== Step 3: Evaluate confidence (keyword score + LLM self-eval) =====
    const scoreIsLow = bestScore < WIKI_SCORE_LOW_THRESHOLD;
    let needsFallback = scoreIsLow;
    let confidence = scoreIsLow ? 0.3 : 1.0;
    let confidenceReason = '';

    if (!scoreIsLow) {
      yield { type: 'step', data: { step: 'evaluating', message: '🔍 评估回答完整性...' } };
      try {
        const { systemPrompt: evalSys, userMsg: evalUser } = buildConfidencePrompt(question, wikiAnswer);
        const evalResult = await this.callLlm(config, evalSys, evalUser);
        const parsed = JSON.parse(evalResult.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim());
        confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0.5;
        confidenceReason = parsed.reason || '';
        needsFallback = confidence < CONFIDENCE_THRESHOLD;
        this.logger.log(`Confidence eval: ${confidence} (${confidenceReason}), fallback=${needsFallback}`);
      } catch (err: any) {
        this.logger.warn(`Confidence eval failed: ${err.message}, skipping fallback`);
        needsFallback = false;
      }
    }

    let finalAnswer = wikiAnswer;
    let mode = 'wiki_only';
    const allRefs = [...references];

    // ===== Step 4: Raw file fallback (if needed) =====
    if (needsFallback && bestScore >= WikiLlmService.RAW_FALLBACK_MIN_WIKI_SCORE) {
      yield { type: 'step', data: {
        step: 'raw_search',
        message: `📂 Wiki 已命中但回答不够充分 (置信度 ${Math.round(confidence * 100)}%${confidenceReason ? ': ' + confidenceReason : ''})，正在回查相关源文件...`,
      } };

      const rawFiles = this.getCandidateSourceFiles(candidatePages)
        .filter((name: string) => {
          const ext = (name.split('.').pop() || '').toLowerCase();
          return WikiLlmService.READABLE_EXTS.has(ext);
        })
        .slice(0, WikiLlmService.RAW_FALLBACK_MAX_SOURCE_FILES);

      if (rawFiles.length === 0) {
        yield { type: 'step', data: { step: 'raw_empty', message: '📂 命中的 Wiki 页面没有可回查的源文件' } };
      } else {
        yield { type: 'step', data: { step: 'raw_reading', message: `📂 找到 ${rawFiles.length} 个相关源文件，正在定向回查...` } };

        // Read and score raw files, pick top relevant ones
        const rawContents: { path: string; content: string; score: number }[] = [];
        for (const fp of rawFiles) {
          try {
            const content = await this.readCosFileContent(projectId, userId, fp, scope);
            if (content && content.length > 50) {
              const fakePageScore = this.scorePage({ title: fp, content }, keywords);
              if (fakePageScore > 0) {
                rawContents.push({ path: fp, content, score: fakePageScore });
              }
            }
          } catch { /* skip unreadable */ }
        }
        rawContents.sort((a, b) => b.score - a.score);
        const topRawFiles = rawContents.slice(0, 10);

        if (topRawFiles.length > 0) {
          // Map-Reduce on raw files
          yield { type: 'step', data: {
            step: 'raw_extract',
            message: `🔬 正在从 ${topRawFiles.length} 个原始文件中提取相关数据...`,
          } };

          const rawBatches = this.splitIntoBatches(
            topRawFiles.map(f => ({ path: f.path, title: f.path, content: f.content, score: f.score })),
            WikiLlmService.MAP_MODE_MAX_CHARS,
            WikiLlmService.CONTEXT_TOKEN_BUDGET,
          );

          const rawExtractions: string[] = [];
          for (let i = 0; i < rawBatches.length; i++) {
            yield { type: 'step', data: {
              step: 'raw_extract',
              message: `🔬 提取第 ${i + 1}/${rawBatches.length} 批原始资料...`,
            } };
            const ext = await this.mapExtract(config, question, rawBatches[i], i, rawBatches.length);
            rawExtractions.push(ext);
          }

          // Add raw file references
          topRawFiles.forEach(f => {
            allRefs.push({ path: f.path, title: `[原始] ${f.path}` });
          });

          // ===== Step 5: Merge Wiki + Raw into final answer =====
          yield { type: 'step', data: { step: 'merging', message: '✨ 正在合成 Wiki 知识 + 原始资料...' } };
          const { systemPrompt: mergeSys, userMsg: mergeUser } = buildMergePrompt(
            question, wikiAnswer, rawExtractions, queryPrompt,
          );
          const mergeResult = await this.callLlm(config, mergeSys, mergeUser);
          finalAnswer = mergeResult.content;
          mode = 'wiki_plus_raw';

          // ===== Step 6: Auto-learn — save new knowledge to Wiki =====
          yield { type: 'step', data: { step: 'learning', message: '📝 正在将新知识沉淀到 Wiki...' } };
          try {
            const { systemPrompt: learnSys, userMsg: learnUser } = buildAutoLearnPrompt(question, rawExtractions);
            const learnResult = await this.callLlm(config, learnSys, learnUser);
            const cleaned = learnResult.content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
            const newPages: { path: string; content: string }[] = JSON.parse(cleaned);
            let learned = 0;
            for (const pg of newPages) {
              if (!pg.path || !pg.content) continue;
              const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
              await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content);
              learned++;
            }
            if (learned > 0) {
              yield { type: 'step', data: { step: 'learned', message: `📝 已自动生成 ${learned} 个新知识页面，下次无需再查原始资料` } };
              await this.wikiService.addLog(projectId, userId, scope, 'ingest',
                `问答触发自动学习: ${question.slice(0, 50)}`,
                { question, pagesCreated: learned, trigger: 'query_fallback' },
              );
            }
          } catch (learnErr: any) {
            this.logger.warn(`Auto-learn failed: ${learnErr.message}`);
          }
        } else {
          yield { type: 'step', data: { step: 'raw_empty', message: '📂 原始资料中未找到相关内容' } };
        }
      }
    } else if (needsFallback) {
      yield { type: 'step', data: { step: 'raw_skipped_low_score', message: '⚡ Wiki 命中率低于源文件回查阈值，已跳过原始文件扫描' } };
    }

    await this.wikiService.addLog(projectId, userId, scope, 'query',
      `知识库问答: ${question.slice(0, 80)}`,
      { question, answerLength: finalAnswer.length, referencesCount: allRefs.length, mode, confidence, pagesScanned: searchResult.totalPages, pagesUsed: candidatePages.length },
    );

    yield { type: 'answer', data: { content: finalAnswer, references: allRefs } };
  }

  // ===================== Compile (restructure existing wiki) =====================

  async compile(
    projectId: string,
    userId: string,
    scope: string,
  ): Promise<{ pagesUpdated: number }> {
    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      throw new Error('请先配置AI模型并激活');
    }

    const pages = await this.prisma.wikiPage.findMany({
      where: scope === 'user'
        ? { userId, scope: 'user' }
        : { projectId, scope: 'project' },
      select: { path: true, title: true, content: true },
    });

    if (pages.length === 0) {
      throw new Error('知识库中暂无内容，无法编译');
    }

    const toc = pages.map((p) => `- ${p.path}: ${p.title || '(no title)'}`).join('\n');
    const compilePrompt = `You are a wiki compiler. Review the following wiki table of contents and page contents.
Your job: improve cross-linking between pages by adding [[WikiLinks]], fix broken links, ensure consistent frontmatter.
Return a JSON array of objects with "path" and "content" for ONLY the pages that need updating. 
If a page is already good, don't include it. Respond ONLY with valid JSON.`;

    const fullContent = pages.map((p) => `=== ${p.path} ===\n${p.content}`).join('\n\n');
    const userMsg = `Table of Contents:\n${toc}\n\n---\n\nFull Pages:\n\n${fullContent.slice(0, 80000)}`;

    const { content: llmReply } = await this.callLlm(config, compilePrompt, userMsg);

    let updates: { path: string; content: string }[];
    try {
      const cleaned = llmReply.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
      updates = JSON.parse(cleaned);
      if (!Array.isArray(updates)) updates = [];
    } catch {
      updates = [];
    }

    let count = 0;
    for (const u of updates) {
      if (!u.path || !u.content) continue;
      await this.wikiService.upsertPage(projectId, userId, scope, u.path, u.content);
      count++;
    }

    await this.wikiService.addLog(projectId, userId, scope, 'compile',
      `编译知识库，更新 ${count} 个页面`,
      { totalPages: pages.length, updatedPages: count },
    );

    return { pagesUpdated: count };
  }

  // ===================== Lint =====================

  /**
   * 健康检查 — 委托给 WikiService.lintPages（包含6项检查：
   *   重复内容 / 目录不规范 / 口径不一致 / 死链 / 孤立页 / 模板化幻觉）
   */
  async lint(
    projectId: string,
    userId: string,
    scope: string,
  ) {
    return this.wikiService.lintPages(projectId, userId, scope);
  }

  private parseJsonResponse(content: string) {
    const cleaned = content.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  }

  private extractFeedbackReferencePaths(references: any): string[] {
    const refs = typeof references === 'string'
      ? (() => { try { return JSON.parse(references); } catch { return []; } })()
      : references;
    if (!Array.isArray(refs)) return [];
    return refs
      .map((ref: any) => String(ref?.path || '').trim())
      .filter(Boolean);
  }

  private async getFeedbackPages(projectId: string, userId: string, scope: string, feedback: any) {
    const paths = new Set<string>();
    if (feedback.feedbackType === 'wiki_page' && feedback.target && !String(feedback.target).startsWith('wiki-chat:')) {
      paths.add(feedback.target);
    }
    for (const path of this.extractFeedbackReferencePaths(feedback.references)) paths.add(path);
    if (paths.size === 0) {
      const searchText = [feedback.question, feedback.comment, feedback.answer].filter(Boolean).join('\n');
      const search = await this.wikiSearchIndexService.searchPages(projectId, userId, scope, searchText, 5);
      search.hits.slice(0, 5).forEach(hit => paths.add(hit.path));
    }
    if (paths.size === 0) return [];
    const scopeWhere = scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
    return this.prisma.wikiPage.findMany({
      where: { ...scopeWhere, path: { in: Array.from(paths).slice(0, 5) } },
      select: { id: true, path: true, title: true, content: true, sourceFile: true },
    });
  }

  async processAuditFeedback(
    projectId: string,
    userId: string,
    auditId: string,
    processor: { userId: string; role: string },
  ) {
    const feedback = await this.wikiService.getAuditRecord(auditId);
    if (!feedback) throw new Error('feedback not found');
    if (feedback.status === 'resolved') throw new Error('feedback already resolved');

    const scope = feedback.scope || 'project';
    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config) throw new Error('请先配置AI分析模型并激活');

    const pages = await this.getFeedbackPages(projectId, userId, scope, feedback);
    const editableSkills = await this.wikiSkillService.listEditableFeedbackSkills(projectId, userId, scope);
    const allowedSkillIds = new Set(editableSkills.map((skill: any) => skill.id));
    const pageMap = new Map(pages.map(page => [page.path, page]));
    const skillMap = new Map(editableSkills.map((skill: any) => [skill.id, skill]));

    const systemPrompt = `你是 OpenOffice 反馈自动处理助手。你需要根据用户反馈自行判断真实问题类型，即使用户提交的分类可能是错的。

处理边界：
1. 只能修改当前 scope 内提供的 Wiki 页面内容。
2. 只能修改允许列表中的知识库本地 Skill；不能修改 source=agent 的外部智能体平台调用 Skill。
3. 如果不能安全自动修改，resolved 返回 false，并说明需要谁处理、为什么不能自动处理。
4. 返回 JSON，不要 markdown 代码围栏。

JSON 格式：
{
  "resolved": true,
  "actualCategory": "knowledge_data | knowledge_relation | answer_logic | agent_skill | other",
  "solutionType": "update_wiki | update_skill | update_both | no_change | manual_required",
  "process": ["处理步骤1", "处理步骤2"],
  "pageUpdates": [{ "path": "wiki/xxx.md", "content": "修改后的完整Markdown", "reason": "修改原因" }],
  "skillUpdates": [{ "id": "skill-id", "name": "Skill名称", "content": "修改后的完整Skill内容", "reason": "修改原因" }],
  "result": "面向用户的处理结果说明"
}`;

    const pageText = pages.map(page => `### PAGE ${page.path}
标题: ${page.title || ''}
来源: ${page.sourceFile || ''}
内容:
${page.content.slice(0, 12000)}`).join('\n\n---\n\n');
    const skillText = editableSkills.map((skill: any) => `### SKILL ${skill.id}
名称: ${skill.name}
来源: ${skill.source}
类型: ${skill.skillType}
内容:
${String(skill.content || '').slice(0, 5000)}`).join('\n\n---\n\n');
    const userMessage = `反馈记录:
ID: ${feedback.id}
scope: ${scope}
用户提交分类: ${feedback.category}
反馈对象: ${feedback.feedbackType}
目标: ${feedback.targetTitle || feedback.target || ''}
严重度: ${feedback.severity}
反馈内容: ${feedback.comment}

关联问题:
${feedback.question || ''}

AI原回答:
${feedback.answer || ''}

定位/上下文:
${feedback.contextText || feedback.anchorText || ''}

可修改 Wiki 页面:
${pageText || '无'}

可修改知识库 Skill:
${skillText || '无'}`;

    let decision: any;
    try {
      const reply = await this.callLlm(config, systemPrompt, userMessage);
      decision = this.parseJsonResponse(reply.content);
    } catch (err: any) {
      const failed = {
        mode: 'ai_feedback_process',
        status: 'failed',
        processorId: processor.userId,
        processorRole: processor.role,
        model: config.model,
        process: ['调用分析模型失败'],
        result: err.message || 'AI处理失败',
      };
      await this.wikiService.updateAuditResolution(auditId, JSON.stringify(failed), 'open');
      throw err;
    }

    const processSteps = Array.isArray(decision.process) ? decision.process.map((s: any) => String(s)) : [];
    const appliedPages: any[] = [];
    for (const update of Array.isArray(decision.pageUpdates) ? decision.pageUpdates : []) {
      const path = String(update?.path || '').trim();
      const content = typeof update?.content === 'string' ? update.content : '';
      if (!path || !content || !pageMap.has(path)) continue;
      await this.wikiService.upsertPage(projectId, userId, scope, path, content);
      appliedPages.push({ path, reason: update.reason || '按反馈自动修正知识页' });
    }

    const appliedSkills: any[] = [];
    for (const update of Array.isArray(decision.skillUpdates) ? decision.skillUpdates : []) {
      const id = String(update?.id || '').trim();
      const content = typeof update?.content === 'string' ? update.content : '';
      if (!id || !content || !allowedSkillIds.has(id)) continue;
      const original = skillMap.get(id) as any;
      const saved = await this.wikiSkillService.updateEditableFeedbackSkill(projectId, userId, scope, id, {
        name: update.name || original?.name,
        content,
      });
      if (saved) appliedSkills.push({ id, name: update.name || original?.name || id, reason: update.reason || '按反馈自动修正知识库Skill' });
    }

    const resultPayload = {
      mode: 'ai_feedback_process',
      status: decision.resolved === false ? 'needs_manual' : 'resolved',
      processorId: processor.userId,
      processorRole: processor.role,
      model: config.model,
      scope,
      inputCategory: feedback.category,
      actualCategory: decision.actualCategory || feedback.category || 'other',
      solutionType: decision.solutionType || 'no_change',
      process: processSteps,
      appliedPages,
      appliedSkills,
      result: decision.result || 'AI已完成反馈处理',
    };
    await this.wikiService.updateAuditResolution(
      auditId,
      JSON.stringify(resultPayload),
      decision.resolved === false ? 'open' : 'resolved',
    );
    await this.wikiService.addLog(projectId, userId, scope, 'feedback_process',
      `AI处理反馈 ${auditId}`,
      resultPayload,
    );
    return resultPayload;
  }

  // ===================== Audit AI Fix =====================

  async generateAuditFix(
    projectId: string,
    userId: string,
    auditId: string,
  ): Promise<{ original: string; fixed: string; explanation: string }> {
    const legacyAudit = await this.prisma.wikiAudit.findUnique({ where: { id: auditId } });
    const feedback = legacyAudit ? null : await this.wikiService.getFeedbackById(auditId);
    if (!legacyAudit && !feedback) throw new Error('audit not found');
    const audit = legacyAudit || feedback;
    if (audit.status === 'resolved') throw new Error('audit already resolved');
    if (!legacyAudit && feedback?.feedbackType !== 'wiki_page') {
      throw new Error('该反馈不是知识页内容反馈，不能使用AI修正');
    }

    const page = legacyAudit
      ? await this.prisma.wikiPage.findUnique({ where: { id: legacyAudit.pageId } })
      : await this.prisma.wikiPage.findFirst({
        where: feedback?.scope === 'user'
          ? { userId, scope: 'user', path: feedback.target }
          : { projectId, scope: 'project', path: feedback?.target || '' },
      });
    if (!page) throw new Error('target page not found');

    const scope = page.scope || 'project';
    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config) throw new Error('请先配置AI模型并激活');

    const anchorText = audit.anchorText || '';
    const anchorBefore = audit.anchorBefore || '';
    const anchorAfter = audit.anchorAfter || '';
    const context = `${anchorBefore}${anchorText}${anchorAfter}`;

    const systemPrompt = `你是一个知识库质量修正助手。用户对知识页面的某段内容提出了反馈，请根据反馈修正该段内容。

要求：
1. 只修改有问题的部分，保持其余内容不变
2. 保持 Markdown 格式和 frontmatter 结构
3. 返回 JSON 对象: { "original": "原始文本片段", "fixed": "修正后的文本片段", "explanation": "修正说明" }
4. 仅返回有效 JSON，不要 markdown 代码围栏`;

    const userMsg = `页面路径: ${page.path}
页面标题: ${page.title || '(无标题)'}

反馈信息:
- 严重度: ${audit.severity}
- 反馈内容: ${audit.comment}
- 反馈定位文本: ${anchorText}
- 上下文: ${context}

页面完整内容:
${page.content}`;

    const { content: llmReply } = await this.callLlm(config, systemPrompt, userMsg);

    try {
      const cleaned = llmReply.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim();
      const result = JSON.parse(cleaned);
      return {
        original: result.original || anchorText,
        fixed: result.fixed || '',
        explanation: result.explanation || '',
      };
    } catch {
      return {
        original: anchorText,
        fixed: llmReply.trim(),
        explanation: 'AI 返回格式异常，已直接展示原始回复',
      };
    }
  }

  async applyAuditFix(
    projectId: string,
    userId: string,
    auditId: string,
    fixedText: string,
  ): Promise<{ ok: boolean; pagePath: string }> {
    const legacyAudit = await this.prisma.wikiAudit.findUnique({ where: { id: auditId } });
    const feedback = legacyAudit ? null : await this.wikiService.getFeedbackById(auditId);
    if (!legacyAudit && !feedback) throw new Error('audit not found');
    const audit = legacyAudit || feedback;
    if (!legacyAudit && feedback?.feedbackType !== 'wiki_page') {
      throw new Error('该反馈不是知识页内容反馈，不能应用AI修正');
    }

    const page = legacyAudit
      ? await this.prisma.wikiPage.findUnique({ where: { id: legacyAudit.pageId } })
      : await this.prisma.wikiPage.findFirst({
        where: feedback?.scope === 'user'
          ? { userId, scope: 'user', path: feedback.target }
          : { projectId, scope: 'project', path: feedback?.target || '' },
      });
    if (!page) throw new Error('target page not found');

    const originalText = audit.anchorText || '';
    if (!originalText) throw new Error('no anchor text to replace');

    const newContent = page.content.replace(originalText, fixedText);
    if (newContent === page.content) {
      this.logger.warn(`Anchor text not found in page content for audit ${auditId}`);
    }

    const scope = page.scope || 'project';
    await this.wikiService.upsertPage(projectId, userId, scope, page.path, newContent);

    await this.wikiService.resolveAudit(auditId, `AI 自动修正: ${fixedText.slice(0, 100)}...`);

    await this.wikiService.addLog(projectId, userId, scope, 'audit_fix',
      `AI 修正页面 ${page.path}`,
      { auditId, pagePath: page.path, original: originalText.slice(0, 200), fixed: fixedText.slice(0, 200) },
    );

    return { ok: true, pagePath: page.path };
  }

  // ===================== Post-Generation Validation =====================

  async validateGeneratedPages(
    pages: { path: string; content: string }[],
    projectId: string,
    userId: string,
    scope: string,
    sourceFile: string,
  ): Promise<{
    accepted: { path: string; content: string }[];
    rejected: { path: string; reason: string }[];
  }> {
    const accepted: { path: string; content: string }[] = [];
    const rejected: { path: string; reason: string }[] = [];

    // Build hash set of existing pages for duplicate detection
    const scopeWhere = scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
    const existingPages = await this.prisma.wikiPage.findMany({
      where: scopeWhere,
      select: { path: true, content: true, sourceFile: true },
    });
    const existingHashMap = new Map<string, string>(); // contentHash → path
    for (const ep of existingPages) {
      const hash = createHash('md5').update(ep.content).digest('hex');
      existingHashMap.set(hash, ep.path);
    }

    // Existing paths from OTHER source files (for path conflict detection)
    const otherSourcePaths = new Set(
      existingPages.filter(p => p.sourceFile && p.sourceFile !== sourceFile).map(p => p.path),
    );

    for (const pg of pages) {
      if (!pg.path || !pg.content) {
        rejected.push({ path: pg.path || '(empty)', reason: 'missing_path_or_content' });
        continue;
      }

      const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;

      // 1. Duplicate detection: exact content match with existing page from different source
      const contentHash = createHash('md5').update(pg.content).digest('hex');
      const existingDup = existingHashMap.get(contentHash);
      if (existingDup && existingDup !== pagePath) {
        rejected.push({ path: pagePath, reason: `duplicate_content:${existingDup}` });
        continue;
      }

      // 2. Path conflict: path belongs to a different source file
      if (otherSourcePaths.has(pagePath)) {
        rejected.push({ path: pagePath, reason: `path_conflict_other_source` });
        continue;
      }

      // 3. Hallucination check: frontmatter source_file mismatch
      const fmMatch = pg.content.match(/^---\s*\n([\s\S]*?)\n---/);
      if (fmMatch) {
        const fmBody = fmMatch[1];
        const srcMatch = fmBody.match(/source_file:\s*(.+)/);
        if (srcMatch) {
          const fmSource = srcMatch[1].trim();
          if (fmSource && fmSource !== sourceFile && !sourceFile.endsWith(fmSource)) {
            rejected.push({ path: pagePath, reason: `hallucinated_source:${fmSource}` });
            continue;
          }
        }
      }

      accepted.push({ path: pagePath, content: pg.content });
    }

    return { accepted, rejected };
  }

  // ===================== Ingest Plan =====================

  async createIngestPlan(
    projectId: string, userId: string, scope: string, filePaths: string[],
  ): Promise<{
    totalFiles: number;
    groups: { fingerprint: string; files: string[]; strategy: string; sampleSize: number; estimatedTokens: number }[];
    totalEstimatedTokens: number;
    estimatedTimeSeconds: number;
  }> {
    const fingerprintMap = new Map<string, string[]>();
    for (const fp of filePaths) {
      const fingerprint = await this.computeFileFingerprint(projectId, userId, fp, scope);
      if (!fingerprintMap.has(fingerprint)) fingerprintMap.set(fingerprint, []);
      fingerprintMap.get(fingerprint)!.push(fp);
    }

    const AVG_TOKENS_PER_LLM_FILE = 2000;
    const AVG_TOKENS_PER_TEMPLATE_FILE = 200;
    const SECONDS_PER_LLM_FILE = 8;
    const SECONDS_PER_TEMPLATE_FILE = 0.5;

    const groups: { fingerprint: string; files: string[]; strategy: string; sampleSize: number; estimatedTokens: number }[] = [];
    let totalTokens = 0;
    let totalSeconds = 0;

    for (const [fp, files] of fingerprintMap) {
      const sampleSize = this.computeSampleSize(files.length);
      const isFullLlm = sampleSize >= files.length;
      const strategy = isFullLlm ? 'full_llm' : 'sample_template';
      const llmFiles = isFullLlm ? files.length : sampleSize;
      const templateFiles = isFullLlm ? 0 : files.length - sampleSize;
      const estimatedTokens = llmFiles * AVG_TOKENS_PER_LLM_FILE + templateFiles * AVG_TOKENS_PER_TEMPLATE_FILE;

      totalTokens += estimatedTokens;
      totalSeconds += llmFiles * SECONDS_PER_LLM_FILE + templateFiles * SECONDS_PER_TEMPLATE_FILE;

      groups.push({
        fingerprint: fp.slice(0, 80),
        files,
        strategy,
        sampleSize,
        estimatedTokens,
      });
    }

    return {
      totalFiles: filePaths.length,
      groups,
      totalEstimatedTokens: totalTokens,
      estimatedTimeSeconds: Math.round(totalSeconds),
    };
  }

  // ===================== Smart Learning =====================

  /**
   * Compute a structural fingerprint for a file (without reading full content via LLM).
   * For xlsx/xls: extracts sheet names + column headers.
   * For others: uses filename pattern (stripped of dates/numbers).
   */
  private async computeFileFingerprint(
    projectId: string,
    userId: string,
    filePath: string,
    scope: string,
  ): Promise<string> {
    const ext = (filePath.split('.').pop() || '').toLowerCase();

    if (['xlsx', 'xls'].includes(ext)) {
      try {
        const space = scope === 'user' ? 'personal' : 'shared';
        const cosKey = this.cosService.buildCosKey(projectId, userId, space, filePath);
        const buf = await this.cosService.getObjectBuffer(cosKey);
        if (buf && buf.length > 0) {
          const workbook = XLSX.read(buf, { type: 'buffer' });
          const sheetFingerprints: string[] = [];
          for (const sheetName of workbook.SheetNames) {
            const sheet = workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 }) as string[][];
            const headerRow = (rows[0] || []).map(String).join('|');
            sheetFingerprints.push(`${sheetName}:${headerRow}`);
          }
          return `xlsx|sheets:${workbook.SheetNames.length}|${sheetFingerprints.join('||')}`;
        }
      } catch (err: any) {
        this.logger.warn(`Fingerprint failed for ${filePath}: ${err.message}`);
      }
    }

    // Fallback: filename skeleton (strip dates, numbers, company names)
    const fileName = filePath.split('/').pop() || filePath;
    const skeleton = fileName
      .replace(/\.[^.]+$/, '')           // remove extension
      .replace(/\d{4,8}/g, '{DATE}')     // replace date-like numbers
      .replace(/\d+/g, '{N}')            // replace remaining numbers
      .replace(/[\(\)\（\）]/g, '')       // remove parens
      .trim();
    return `${ext}|${skeleton}`;
  }

  /**
   * Compute how many samples to draw from a group of same-fingerprint files.
   */
  private computeSampleSize(total: number): number {
    if (total <= 5) return total;
    if (total <= 20) return Math.max(2, Math.ceil(total * 0.15));
    if (total <= 50) return Math.max(5, Math.ceil(total * 0.12));
    return Math.max(10, Math.min(20, Math.ceil(total * 0.1)));
  }

  /**
   * Randomly pick n items from an array.
   */
  private randomSample<T>(arr: T[], n: number): T[] {
    if (n >= arr.length) return [...arr];
    const shuffled = [...arr].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, n);
  }

  /**
   * Check structural consistency of LLM-generated pages across samples.
   * Returns { consistent: files that match the majority structure, anomalies: files that differ }.
   */
  private checkSampleConsistency(
    results: { filePath: string; pages: { path: string; content: string }[] }[],
  ): { consistent: string[]; anomalies: string[]; templatePages: { path: string; content: string }[] } {
    if (results.length <= 1) {
      return { consistent: results.map(r => r.filePath), anomalies: [], templatePages: results[0]?.pages || [] };
    }

    // Extract structural signature per result: page count + type pattern
    const signatures = results.map(r => {
      const types = r.pages.map(p => {
        const typeMatch = p.content.match(/type:\s*(\w+)/);
        return typeMatch ? typeMatch[1] : 'unknown';
      }).sort().join(',');
      return { filePath: r.filePath, sig: `${r.pages.length}|${types}`, pages: r.pages };
    });

    // Find majority signature
    const sigCounts = new Map<string, number>();
    for (const s of signatures) {
      sigCounts.set(s.sig, (sigCounts.get(s.sig) || 0) + 1);
    }
    let majoritySig = '';
    let maxCount = 0;
    for (const [sig, count] of sigCounts) {
      if (count > maxCount) { majoritySig = sig; maxCount = count; }
    }

    const consistent: string[] = [];
    const anomalies: string[] = [];
    let templatePages: { path: string; content: string }[] = [];

    for (const s of signatures) {
      if (s.sig === majoritySig) {
        consistent.push(s.filePath);
        if (!templatePages.length) templatePages = s.pages;
      } else {
        anomalies.push(s.filePath);
      }
    }

    return { consistent, anomalies, templatePages };
  }

  /**
   * Generate wiki pages for a file using a template from a same-structure file.
   * Extracts data from the file and fills the template structure.
   */
  private async extractByTemplate(
    projectId: string,
    userId: string,
    filePath: string,
    scope: string,
    templatePages: { path: string; content: string }[],
  ): Promise<{ path: string; content: string }[]> {
    const content = await this.readCosFileContent(projectId, userId, filePath, scope);
    if (!content) return [];

    const fileName = filePath.split('/').pop() || filePath;
    const stem = fileName.replace(/\.[^.]+$/, '');

    // Extract metadata from filename
    const dateMatch = fileName.match(/(\d{4})(\d{2})/);
    const year = dateMatch ? dateMatch[1] : '';
    const month = dateMatch ? dateMatch[2] : '';

    // Generate pages based on template structure, replacing content
    return templatePages.map((tp, idx) => {
      const templateTitle = tp.content.match(/title:\s*(.+)/)?.[1] || '';
      // Replace date/company references in path and content
      let newPath = tp.path.replace(/\d{4}年?\d{0,2}月?/g, year && month ? `${year}年${month}月` : stem);
      if (newPath === tp.path) {
        // If path didn't change, create a unique one using the filename stem
        const pathDir = tp.path.substring(0, tp.path.lastIndexOf('/') + 1);
        newPath = `${pathDir}${stem}_${idx}.md`;
      }

      // Build new content: keep frontmatter structure, replace body with extracted data
      let newContent = tp.content;
      // Update source_file in frontmatter
      newContent = newContent.replace(/source_file:\s*.+/, `source_file: ${fileName}`);
      // Update title if it contains date references
      if (year && month) {
        newContent = newContent.replace(
          /title:\s*.+/,
          `title: ${templateTitle.replace(/\d{4}年?\d{0,2}月?/g, `${year}年${month}月`)}`,
        );
      }

      const ext = (filePath.split('.').pop() || '').toLowerCase();
      if (['xlsx', 'xls'].includes(ext)) {
        const tableRegex = /(\|[^\n]+\|\n\|[-| :]+\|\n)((?:\|[^\n]+\|\n?)+)/g;
        const csvLines = content.split('\n');
        let tableIdx = 0;
        newContent = newContent.replace(tableRegex, (match, header) => {
          const startLine = tableIdx * 20;
          const dataLines = csvLines.slice(startLine, startLine + 20)
            .filter(l => l.trim())
            .map(l => `| ${l.split(',').join(' | ')} |`)
            .join('\n');
          tableIdx++;
          return dataLines ? `${header}${dataLines}\n` : match;
        });
      }

      return { path: newPath, content: newContent };
    });
  }

  // ===================== Helpers =====================

  private static READABLE_EXTS = new Set([
    'md', 'txt', 'json', 'yml', 'yaml', 'xml', 'csv', 'log',
    'js', 'ts', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php',
    'sql', 'sh', 'bat', 'ini', 'toml', 'html', 'htm', 'css',
    'pdf', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt',
  ]);

  private static TEXT_EXTS = new Set([
    'md', 'txt', 'json', 'yml', 'yaml', 'xml', 'csv', 'log',
    'js', 'ts', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php',
    'sql', 'sh', 'bat', 'ini', 'toml', 'html', 'htm', 'css',
  ]);

  private async readCosFileContent(
    projectId: string,
    userId: string,
    filePath: string,
    scope = 'user',
    llmConfig?: LlmConfig,
    onOcrProgress?: (info: { currentPage: number; totalPages: number; status: string }) => void,
  ): Promise<string | null> {
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    if (!WikiLlmService.READABLE_EXTS.has(ext)) {
      return null;
    }

    const space = scope === 'user' ? 'personal' : 'shared';
    let buf: Buffer;
    try {
      const cosKey = this.cosService.buildCosKey(projectId, userId, space, filePath);
      buf = await this.cosService.getObjectBuffer(cosKey);
    } catch {
      return null;
    }

    if (!buf || buf.length === 0) return null;

    try {
      if (WikiLlmService.TEXT_EXTS.has(ext)) {
        let text = buf.toString('utf-8').slice(0, 200000);
        if (['html', 'htm'].includes(ext)) {
          text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, '\n').trim();
        }
        return text;
      }

      if (ext === 'pdf') {
        const extractedText = await this.pdfExtractService.extractTextFromBuffer(buf, filePath);
        if (extractedText) return extractedText.slice(0, 200000);
        const path = require('path');
        const pdfjsPath = path.join(
          path.dirname(require.resolve('pdf-to-img')),
          '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs',
        );
        const pdfjsLib = await (Function('p', 'return import(p)')(pdfjsPath) as Promise<any>);
        const bufCopy = Buffer.from(buf);
        const uint8 = new Uint8Array(bufCopy.buffer, bufCopy.byteOffset, bufCopy.byteLength);
        const pdfDoc = await pdfjsLib.getDocument({ data: uint8, useSystemFonts: true }).promise;
        const totalPages = pdfDoc.numPages;
        const parts: string[] = [];
        const samplePages = Math.min(5, totalPages);
        for (let i = 1; i <= samplePages; i++) {
          const page = await pdfDoc.getPage(i);
          const tc = await page.getTextContent();
          parts.push(tc.items.map((item: any) => item.str || '').join(' '));
        }
        const sampleText = parts.join('\n').trim();
        if (sampleText.length > 0) {
          const allParts: string[] = [...parts];
          for (let i = samplePages + 1; i <= totalPages; i++) {
            const page = await pdfDoc.getPage(i);
            const tc = await page.getTextContent();
            allParts.push(tc.items.map((item: any) => item.str || '').join(' '));
          }
          await pdfDoc.destroy();
          const raw = allParts.join('\n').replace(/--\s*\d+\s+of\s+\d+\s*--/g, '').trim();
          return raw.slice(0, 200000);
        }
        await pdfDoc.destroy();
        if (llmConfig) {
          try {
            this.logger.log(`Scanned PDF detected (${totalPages} pages), trying LLM vision OCR: ${filePath}`);
            const ocrText = await this.ocrPdfWithVision(buf, llmConfig, onOcrProgress);
            return ocrText || null;
          } catch (ocrErr: any) {
            this.logger.warn(`LLM vision OCR failed for ${filePath}: ${ocrErr.message}`);
            return null;
          }
        }
        return null;
      }

      if (ext === 'docx') {
        const result = await mammoth.extractRawText({ buffer: buf });
        return (result.value || '').slice(0, 200000);
      }

      if (['xlsx', 'xls'].includes(ext)) {
        const workbook = XLSX.read(buf, { type: 'buffer', cellDates: false });
        const parts: string[] = [];
        const formatCell = (value: any) => {
          if (value === null || value === undefined) return '';
          if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
          return String(value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
        };
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:A1');
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' }) as any[][];
          const colCount = range.e.c - range.s.c + 1;
          const headers = Array.from({ length: colCount }, (_, i) => `列${i + 1}`);
          parts.push(`【Sheet: ${sheetName}】`);
          parts.push(`行数: ${rows.length}，列数: ${colCount}`);
          parts.push(`| ${headers.join(' | ')} |`);
          parts.push(`| ${headers.map(() => '---').join(' | ')} |`);
          for (const row of rows.slice(0, 500)) {
            const cells = headers.map((_, i) => formatCell(row[i]));
            parts.push(`| ${cells.join(' | ')} |`);
          }
        }
        return parts.join('\n').slice(0, 200000);
      }

      if (['pptx', 'ppt'].includes(ext)) {
        const zip = await (JSZip as any).loadAsync(buf);
        const slideFiles = Object.keys(zip.files)
          .filter((f: string) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort();
        const parts: string[] = [];
        for (const sf of slideFiles) {
          const xml: string = await zip.files[sf].async('string');
          const texts = (xml.match(/<a:t>([^<]*)<\/a:t>/g) || []).map((t: string) => t.replace(/<[^>]+>/g, ''));
          if (texts.length) parts.push(texts.join(' '));
        }
        return parts.join('\n').slice(0, 200000);
      }

      return buf.toString('utf-8').slice(0, 200000);
    } catch (err: any) {
      this.logger.warn(`Failed to parse ${filePath}: ${err.message}`);
      return null;
    }
  }

  private async ocrPdfWithVision(
    buf: Buffer,
    config: LlmConfig,
    onProgress?: (info: { currentPage: number; totalPages: number; status: string; ocrTokens?: number }) => void,
  ): Promise<string | null> {
    const MAX_PAGES = 30;
    const BATCH_SIZE = 3;
    const { pdf } = await (Function('return import("pdf-to-img")')() as Promise<any>);
    const doc = await pdf(buf, { scale: 1.5 });

    // Phase 1: Collect page images (fast CPU rendering)
    const pageImages: Buffer[] = [];
    for await (const pageImg of doc) {
      if (pageImages.length >= MAX_PAGES) break;
      pageImages.push(Buffer.from(pageImg));
    }
    const totalPages = pageImages.length;
    onProgress?.({ currentPage: 0, totalPages, status: 'start', ocrTokens: 0 });

    // Phase 2: OCR in parallel batches
    const parts: (string | null)[] = new Array(totalPages).fill(null);
    let totalOcrTokens = 0;
    let consecutiveFailures = 0;

    for (let i = 0; i < totalPages; i += BATCH_SIZE) {
      const batchEnd = Math.min(i + BATCH_SIZE, totalPages);
      const batch = pageImages.slice(i, batchEnd);

      const results = await Promise.allSettled(
        batch.map((img, j) => {
          const base64 = img.toString('base64');
          const pageNum = i + j + 1;
          this.logger.log(`Vision OCR page ${pageNum}/${totalPages}: image ${(base64.length / 1024).toFixed(0)}KB base64`);
          return this.visionExtractText(config, base64);
        }),
      );

      let batchFailed = 0;
      for (let j = 0; j < results.length; j++) {
        const pageNum = i + j + 1;
        const r = results[j];
        if (r.status === 'fulfilled') {
          if (r.value.text) {
            parts[pageNum - 1] = r.value.text;
            consecutiveFailures = 0;
          }
          totalOcrTokens += r.value.tokens;
        } else {
          batchFailed++;
          consecutiveFailures++;
          this.logger.warn(`Vision OCR failed on page ${pageNum}/${totalPages}: ${r.reason?.message || r.reason}`);
        }
        onProgress?.({ currentPage: pageNum, totalPages, status: 'ocr', ocrTokens: totalOcrTokens });
      }

      if (consecutiveFailures >= 3) {
        this.logger.warn(`Vision OCR: ${consecutiveFailures} consecutive failures, aborting remaining pages`);
        break;
      }
    }

    const combined = parts.filter(Boolean).join('\n\n').trim();
    if (combined.length === 0) {
      this.logger.warn(`Vision OCR produced no text from ${totalPages} pages (model: ${config.model})`);
    }
    return combined.length > 0 ? combined.slice(0, 200000) : null;
  }

  private async visionExtractText(config: LlmConfig, base64Png: string): Promise<{ text: string | null; tokens: number }> {
    const apiUrl = config.apiUrl.replace(/\/+$/, '');
    const endpoint = apiUrl.endsWith('/chat/completions') ? apiUrl : `${apiUrl}/chat/completions`;
    const requestBody = JSON.stringify({
      model: config.model,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: '请逐字提取这张图片中的所有文字内容，保持原始排版和段落格式。只输出提取的文字，不要添加任何解释、说明或总结。' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${base64Png}` } },
        ],
      }],
      max_tokens: 4096,
    });
    this.logger.log(`Vision API request: model=${config.model}, body=${(requestBody.length / 1024).toFixed(0)}KB`);
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: requestBody,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      this.logger.error(`Vision API error: status=${resp.status}, body=${errText.slice(0, 500)}`);
      throw new Error(`Vision API ${resp.status}: ${errText.slice(0, 300)}`);
    }
    const data = await resp.json();
    const tokens = data.usage?.total_tokens || ((data.usage?.prompt_tokens || 0) + (data.usage?.completion_tokens || 0));
    return { text: data.choices?.[0]?.message?.content?.trim() || null, tokens };
  }

  // ===================== Ingest Task Management =====================

  async createIngestTask(
    projectId: string, userId: string, scope: string,
    filePaths: string[], cleanOldPages = false,
  ) {
    return this.prisma.wikiIngestTask.create({
      data: {
        projectId, userId, scope,
        status: 'pending',
        totalFiles: filePaths.length,
        processedFiles: 0,
        totalTokens: 0,
        filePaths: JSON.stringify(filePaths),
        completedPaths: '[]',
        createdPaths: '[]',
        cleanOldPages,
      },
    });
  }

  async getActiveTask(projectId: string, userId: string, scope: string) {
    return this.prisma.wikiIngestTask.findFirst({
      where: { projectId, userId, scope, status: { in: ['running', 'paused', 'pending'] } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getTaskById(taskId: string) {
    return this.prisma.wikiIngestTask.findUnique({ where: { id: taskId } });
  }

  async listTasks(projectId: string, userId: string, scope: string, limit = 10) {
    return this.prisma.wikiIngestTask.findMany({
      where: { projectId, userId, scope },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async pauseTask(taskId: string) {
    return this.prisma.wikiIngestTask.update({
      where: { id: taskId },
      data: { status: 'paused' },
    });
  }

  private async updateTaskProgress(
    taskId: string, processedFiles: number, totalTokens: number,
    completedPaths: string[], createdPaths: string[], status?: string,
  ) {
    const data: any = { processedFiles, totalTokens,
      completedPaths: JSON.stringify(completedPaths),
      createdPaths: JSON.stringify(createdPaths),
    };
    if (status) data.status = status;
    return this.prisma.wikiIngestTask.update({ where: { id: taskId }, data });
  }

  private async appendTaskError(taskId: string, filePath: string, error: string) {
    const task = await this.prisma.wikiIngestTask.findUnique({ where: { id: taskId } });
    if (!task) return;
    let errors: { filePath: string; error: string }[] = [];
    try { errors = JSON.parse(task.errorLog || '[]'); } catch { /* empty */ }
    errors.push({ filePath, error });
    await this.prisma.wikiIngestTask.update({
      where: { id: taskId },
      data: { errorLog: JSON.stringify(errors) },
    });
  }

  async *ingestStreamingWithTask(
    projectId: string, userId: string, scope: string,
    filePaths: string[], taskId: string,
  ): AsyncGenerator<{ type: string; data: any }> {
    await this.prisma.wikiIngestTask.update({ where: { id: taskId }, data: { status: 'running' } });

    const config = await this.getActiveConfig(projectId, userId, scope);
    if (!config || !config.apiUrl || !config.apiKey) {
      await this.prisma.wikiIngestTask.update({ where: { id: taskId }, data: { status: 'failed' } });
      yield { type: 'error', data: { message: '请先配置AI模型并激活（API URL 和 API Key）' } };
      return;
    }
    const visionConfig = await this.getActiveVisionConfig(projectId, userId, scope);

    const taskRecord = await this.getTaskById(taskId);
    const allFilePaths: string[] = JSON.parse(taskRecord?.filePaths || '[]');
    const totalAll = allFilePaths.length;
    const completedSet = new Set<string>();
    const createdPaths: string[] = [];
    let totalTokens = taskRecord?.totalTokens || 0;
    let processed = taskRecord?.processedFiles || 0;

    try {
      const prev: string[] = JSON.parse(taskRecord?.completedPaths || '[]');
      prev.forEach(p => completedSet.add(p));
    } catch { /* empty */ }
    try {
      const prev: string[] = JSON.parse(taskRecord?.createdPaths || '[]');
      createdPaths.push(...prev);
    } catch { /* empty */ }

    const ingestPrompt = await this.wikiSkillService.getIngestPrompt(projectId);

    yield { type: 'start', data: { total: totalAll, processed, message: `开始学习 ${totalAll} 个文件（已完成 ${processed} 个）...` } };

    for (const filePath of filePaths) {
      const currentTask = await this.getTaskById(taskId);
      if (currentTask?.status === 'paused') {
        yield { type: 'paused', data: { current: processed, total: totalAll, totalTokens, message: '学习已暂停' } };
        return;
      }

      const fileName = filePath.split('/').pop() || filePath;
      processed++;
      const fileStartTime = Date.now();
      yield { type: 'progress', data: { current: processed, total: totalAll, fileName, totalTokens, message: `正在学习: ${fileName}` } };

      try {
        let content = await this.readCosFileContent(projectId, userId, filePath, scope);
        if (!content) {
          const ext = (filePath.split('.').pop() || '').toLowerCase();
          if (ext === 'pdf' && visionConfig) {
            content = await this.readCosFileContent(projectId, userId, filePath, scope, visionConfig);
          }
          if (!content) {
            yield { type: 'skip', data: { current: processed, total: totalAll, fileName, totalTokens, message: `跳过: ${fileName}` } };
            completedSet.add(filePath);
            await this.updateTaskProgress(taskId, processed, totalTokens, [...completedSet], createdPaths);
            continue;
          }
        }

        yield { type: 'llm', data: { current: processed, total: totalAll, fileName, totalTokens, message: `AI 正在分析: ${fileName}` } };
        const { pages, tokens, rejected } = await this.ingestSingleFile(config, ingestPrompt, projectId, userId, filePath, scope, visionConfig, content);
        totalTokens += tokens;
        const elapsedMs = Date.now() - fileStartTime;

        if (rejected && rejected.length > 0) {
          yield { type: 'validation', data: { fileName, rejected, message: `校验拦截 ${rejected.length} 个页面` } };
        }

        for (const pg of pages) {
          if (!pg.path || !pg.content) continue;
          const pagePath = pg.path.startsWith('wiki/') ? pg.path : `wiki/${pg.path}`;
          await this.wikiService.upsertPage(projectId, userId, scope, pagePath, pg.content, undefined, { sourceFile: filePath });
          createdPaths.push(pagePath);
          yield { type: 'page', data: { current: processed, total: totalAll, fileName, pagePath, totalTokens, message: `生成知识页面: ${pagePath}` } };
        }

        await this.wikiService.addLog(projectId, userId, scope, 'ingest',
          `导入文件 ${fileName}，生成 ${pages.length} 个知识页面`,
          { sourceFile: filePath, pagesCreated: pages.length, paths: pages.map(p => p.path), rejected: rejected?.length || 0 },
        );
        completedSet.add(filePath);
        await this.updateTaskProgress(taskId, processed, totalTokens, [...completedSet], createdPaths);
        yield { type: 'done', data: { current: processed, total: totalAll, fileName, pagesCreated: pages.length, totalTokens, fileTokens: tokens, elapsedMs, message: `完成: ${fileName} → ${pages.length} 个页面` } };
      } catch (err: any) {
        this.logger.error(`Ingest failed for ${filePath}: ${err.message}`);
        await this.appendTaskError(taskId, filePath, err.message);
        completedSet.add(filePath);
        await this.updateTaskProgress(taskId, processed, totalTokens, [...completedSet], createdPaths);
        yield { type: 'file_error', data: { current: processed, total: totalAll, fileName, totalTokens, elapsedMs: Date.now() - fileStartTime, message: `失败: ${fileName} - ${err.message}` } };
      }
    }

    await this.prisma.wikiIngestTask.update({
      where: { id: taskId },
      data: { status: 'completed', processedFiles: processed, totalTokens, completedPaths: JSON.stringify([...completedSet]), createdPaths: JSON.stringify(createdPaths) },
    });
    yield { type: 'complete', data: { total: createdPaths.length, paths: createdPaths, totalTokens, message: `学习完成，共生成 ${createdPaths.length} 个知识页面` } };

    // Auto-score newly created pages
    try {
      await this.wikiScoringService.scoreAllPages(projectId, userId, scope);
    } catch (e) { this.logger.warn(`Auto-scoring failed: ${e}`); }
  }

  async *resumeIngestTask(taskId: string): AsyncGenerator<{ type: string; data: any }> {
    const task = await this.getTaskById(taskId);
    if (!task) { yield { type: 'error', data: { message: '任务不存在' } }; return; }
    if (task.status === 'completed') { yield { type: 'error', data: { message: '任务已完成' } }; return; }
    if (task.status === 'running') { yield { type: 'error', data: { message: '任务正在运行中' } }; return; }

    const allFiles: string[] = JSON.parse(task.filePaths || '[]');
    const completed = new Set<string>();
    try { (JSON.parse(task.completedPaths || '[]') as string[]).forEach(p => completed.add(p)); } catch { /* empty */ }

    const remainingFiles = allFiles.filter(f => !completed.has(f));
    if (remainingFiles.length === 0) {
      await this.prisma.wikiIngestTask.update({ where: { id: taskId }, data: { status: 'completed' } });
      yield { type: 'complete', data: { total: 0, paths: [], totalTokens: task.totalTokens, message: '所有文件已处理完毕' } };
      return;
    }

    yield* this.ingestStreamingWithTask(task.projectId, task.userId, task.scope, remainingFiles, taskId);
  }
}
