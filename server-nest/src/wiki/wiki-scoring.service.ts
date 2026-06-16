import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

interface PageForScoring {
  id: string;
  path: string;
  content: string;
  pageType: string;
  frontmatter: string | null;
  sourceFile: string | null;
  queryHitCount: number;
}

@Injectable()
export class WikiScoringService {
  private readonly logger = new Logger(WikiScoringService.name);

  constructor(private readonly prisma: PrismaService) {}

  private scopeWhere(projectId: string, userId: string, scope: string) {
    return scope === 'user'
      ? { userId, scope: 'user' as const }
      : { projectId, scope: 'project' as const };
  }

  // ── Quantity score (15%) — data density ──
  scoreQuantity(content: string): number {
    if (!content || content.length < 10) return 0;

    const plainText = content.replace(/^---[\s\S]*?---/, '').trim();
    const totalChars = plainText.length;
    if (totalChars === 0) return 0;

    // Count data-rich patterns: numbers, percentages, dates, currency
    const numberMatches = plainText.match(/\d[\d,.]*\d|\d/g) || [];
    const percentMatches = plainText.match(/\d+(\.\d+)?%/g) || [];
    const dateMatches = plainText.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g) || [];
    const currencyMatches = plainText.match(/[¥$€£]\s?\d/g) || [];

    const dataChars = numberMatches.join('').length;
    const dataDensity = dataChars / totalChars;

    // Bonus for structured data patterns
    const patternBonus = Math.min(
      (percentMatches.length * 3 + dateMatches.length * 2 + currencyMatches.length * 4) / 100,
      0.3,
    );

    return Math.min(Math.round((dataDensity * 70 + patternBonus * 100) * 100) / 100, 100);
  }

  // ── Quality score (30%) — structural quality ──
  scoreQuality(content: string, frontmatter: string | null): number {
    if (!content || content.length < 10) return 0;

    let score = 0;

    // 1. Frontmatter completeness (0-20)
    if (frontmatter) {
      try {
        const fm = typeof frontmatter === 'string' ? JSON.parse(frontmatter) : frontmatter;
        const fmStr = typeof fm === 'string' ? fm : JSON.stringify(fm);
        if (fmStr.includes('title')) score += 5;
        if (fmStr.includes('type')) score += 5;
        if (fmStr.includes('tags')) score += 5;
        if (fmStr.includes('source')) score += 5;
      } catch {
        score += 5; // has frontmatter but can't parse
      }
    }

    // 2. Heading structure (0-25)
    const h1Count = (content.match(/^# [^\n]+/gm) || []).length;
    const h2Count = (content.match(/^## [^\n]+/gm) || []).length;
    const h3Count = (content.match(/^### [^\n]+/gm) || []).length;
    if (h1Count > 0) score += 5;
    if (h2Count > 0) score += 10;
    if (h3Count > 0) score += 5;
    if (h2Count >= 2) score += 5; // multi-section bonus

    // 3. Structured elements (0-25)
    const tableCount = (content.match(/\|.*\|.*\|/g) || []).length;
    const listCount = (content.match(/^[-*+] /gm) || []).length;
    const codeBlockCount = (content.match(/```/g) || []).length / 2;
    if (tableCount > 2) score += 10;
    if (listCount > 3) score += 8;
    if (codeBlockCount > 0) score += 7;

    // 4. Content length reasonableness (0-15)
    const plainLen = content.replace(/^---[\s\S]*?---/, '').trim().length;
    if (plainLen >= 200 && plainLen <= 8000) score += 15;
    else if (plainLen >= 100 && plainLen <= 15000) score += 10;
    else if (plainLen >= 50) score += 5;

    // 5. Wikilinks (0-15)
    const wikilinkCount = (content.match(/\[\[.*?\]\]/g) || []).length;
    if (wikilinkCount > 0) score += Math.min(wikilinkCount * 3, 15);

    return Math.min(score, 100);
  }

  // ── Change/interconnection score (20%) ──
  scoreChange(content: string, sameSourcePageCount: number): number {
    let score = 0;

    // Wikilink density
    const wikilinkCount = (content.match(/\[\[.*?\]\]/g) || []).length;
    score += Math.min(wikilinkCount * 8, 40);

    // Same source file pages — more related pages = higher interconnection
    score += Math.min(sameSourcePageCount * 5, 30);

    // Cross-references (markdown links)
    const mdLinkCount = (content.match(/\[.*?\]\(.*?\)/g) || []).length;
    score += Math.min(mdLinkCount * 3, 15);

    // Tags connectivity
    const tagMatch = content.match(/tags:\s*\[(.*?)\]/);
    if (tagMatch) {
      const tagCount = tagMatch[1].split(',').length;
      score += Math.min(tagCount * 3, 15);
    }

    return Math.min(score, 100);
  }

  // ── Value score (35%) — practical value ──
  scoreValue(pageType: string, inboundLinkCount: number, queryHitCount: number): number {
    let score = 0;

    // Page type weight
    const typeWeights: Record<string, number> = {
      concept: 30,
      entity: 25,
      summary: 20,
      other: 10,
    };
    score += typeWeights[pageType] || 10;

    // Inbound links (other pages reference this page)
    score += Math.min(inboundLinkCount * 5, 30);

    // Query hit rate — pages that get used in Q&A are more valuable
    score += Math.min(queryHitCount * 3, 40);

    return Math.min(score, 100);
  }

  // ── Compute weighted total ──
  computeTotal(quantity: number, quality: number, change: number, value: number): number {
    return Math.round((0.15 * quantity + 0.30 * quality + 0.20 * change + 0.35 * value) * 100) / 100;
  }

  // ── Score a single page ──
  async scoreSinglePage(
    page: PageForScoring,
    allPages: { path: string; content: string; sourceFile: string | null }[],
  ): Promise<{ scoreQuantity: number; scoreQuality: number; scoreChange: number; scoreValue: number; scoreTotal: number }> {
    const sameSourceCount = page.sourceFile
      ? allPages.filter(p => p.sourceFile === page.sourceFile && p.path !== page.path).length
      : 0;

    // Count inbound links (other pages that link to this page)
    const pageName = page.path.split('/').pop()?.replace('.md', '') || '';
    const inboundCount = allPages.filter(p =>
      p.path !== page.path && p.content.includes(`[[${pageName}]]`),
    ).length;

    const sq = this.scoreQuantity(page.content);
    const sql = this.scoreQuality(page.content, page.frontmatter);
    const sc = this.scoreChange(page.content, sameSourceCount);
    const sv = this.scoreValue(page.pageType, inboundCount, page.queryHitCount);
    const st = this.computeTotal(sq, sql, sc, sv);

    return { scoreQuantity: sq, scoreQuality: sql, scoreChange: sc, scoreValue: sv, scoreTotal: st };
  }

  // ── Batch score all pages ──
  async scoreAllPages(projectId: string, userId: string, scope: string): Promise<{ scored: number; avgScore: number }> {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: {
        id: true, path: true, content: true, pageType: true,
        frontmatter: true, sourceFile: true, queryHitCount: true,
      },
    });

    if (pages.length === 0) return { scored: 0, avgScore: 0 };

    const allPagesContext = pages.map(p => ({
      path: p.path,
      content: p.content,
      sourceFile: p.sourceFile,
    }));

    let totalScore = 0;

    for (const page of pages) {
      const scores = await this.scoreSinglePage(page, allPagesContext);
      await this.prisma.wikiPage.update({
        where: { id: page.id },
        data: scores,
      });
      totalScore += scores.scoreTotal;
    }

    const avgScore = Math.round((totalScore / pages.length) * 100) / 100;
    this.logger.log(`Scored ${pages.length} pages, avg: ${avgScore}`);
    return { scored: pages.length, avgScore };
  }

  // ── Get score statistics ──
  async getScoreStats(projectId: string, userId: string, scope: string) {
    const pages = await this.prisma.wikiPage.findMany({
      where: this.scopeWhere(projectId, userId, scope),
      select: {
        path: true, scoreTotal: true, scoreQuantity: true,
        scoreQuality: true, scoreChange: true, scoreValue: true,
        queryHitCount: true,
      },
      orderBy: { scoreTotal: 'desc' },
    });

    if (pages.length === 0) {
      return { total: 0, avgScore: 0, topPages: [], distribution: {} };
    }

    const scores = pages.map(p => p.scoreTotal);
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;

    // Distribution buckets
    const distribution: Record<string, number> = {
      '0-20': 0, '20-40': 0, '40-60': 0, '60-80': 0, '80-100': 0,
    };
    for (const s of scores) {
      if (s < 20) distribution['0-20']++;
      else if (s < 40) distribution['20-40']++;
      else if (s < 60) distribution['40-60']++;
      else if (s < 80) distribution['60-80']++;
      else distribution['80-100']++;
    }

    return {
      total: pages.length,
      avgScore: avg,
      maxScore: scores[0] || 0,
      minScore: scores[scores.length - 1] || 0,
      topPages: pages.slice(0, 10).map(p => ({ path: p.path, score: p.scoreTotal })),
      distribution,
    };
  }

  // ── Increment query hit count for pages used in Q&A ──
  async incrementQueryHit(pageIds: string[]) {
    if (!pageIds.length) return;
    await this.prisma.wikiPage.updateMany({
      where: { id: { in: pageIds } },
      data: { queryHitCount: { increment: 1 } },
    });
  }
}
