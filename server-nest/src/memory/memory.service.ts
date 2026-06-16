import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Cron } from '@nestjs/schedule';

@Injectable()
export class MemoryService {
  constructor(private readonly prisma: PrismaService) {}

  buildMemoryPrompt(memories: any[], latestAnalysis: any): string {
    if (!memories.length && !latestAnalysis) return '';

    let prompt = '\n## 用户画像（长期记忆）\n\n';
    const categoryLabels: Record<string, string> = {
      preference: '偏好设置', habit: '使用习惯', context: '背景信息',
      skill: '技能水平', style: '沟通风格',
    };

    if (memories.length > 0) {
      const grouped: Record<string, any[]> = {};
      for (const m of memories) {
        if (!grouped[m.category]) grouped[m.category] = [];
        grouped[m.category].push(m);
      }
      for (const [cat, items] of Object.entries(grouped)) {
        prompt += `### ${categoryLabels[cat] || cat}\n`;
        for (const item of items) prompt += `- **${item.key}**: ${item.value}\n`;
        prompt += '\n';
      }
    }

    if (latestAnalysis) {
      prompt += `### 最近分析 (${latestAnalysis.periodStart} ~ ${latestAnalysis.periodEnd})\n`;
      prompt += `${latestAnalysis.summary}\n\n`;
      try {
        const insights = JSON.parse(latestAnalysis.insights);
        if (Array.isArray(insights) && insights.length > 0) {
          prompt += '**洞察要点:**\n';
          for (const insight of insights) prompt += `- ${insight}\n`;
          prompt += '\n';
        }
      } catch { /* ignore */ }
    }

    prompt += '请根据以上用户画像，个性化你的回答风格和内容。\n\n';
    return prompt;
  }

  async getMemoryPrompt(userId: string): Promise<string> {
    const [memories, latestAnalysis] = await Promise.all([
      this.prisma.userMemory.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
      this.prisma.userAnalysis.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return this.buildMemoryPrompt(memories, latestAnalysis);
  }

  async getMemories(userId: string) {
    const rows = await this.prisma.userMemory.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
    return {
      memories: rows.map((r) => ({
        id: r.id, category: r.category, key: r.key,
        value: r.value, source: r.source, updatedAt: r.updatedAt,
      })),
    };
  }

  async upsertMemory(userId: string, category: string, key: string, value: string, source = 'manual') {
    await this.prisma.userMemory.upsert({
      where: { userId_category_key: { userId, category, key } },
      create: { userId, category, key, value, source },
      update: { value, source, updatedAt: new Date() },
    });
    return { ok: true };
  }

  async deleteMemory(userId: string, id: number) {
    await this.prisma.userMemory.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  async getAnalyses(userId: string) {
    const rows = await this.prisma.userAnalysis.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    return {
      analyses: rows.map((r) => ({
        id: r.id, summary: r.summary,
        insights: JSON.parse(r.insights || '[]'),
        periodStart: r.periodStart, periodEnd: r.periodEnd, createdAt: r.createdAt,
      })),
    };
  }

  async runUserAnalysis(userId: string): Promise<{ summary: string; memories: any[] } | null> {
    const since = new Date(Date.now() - 7 * 86400000);
    const rows = await this.prisma.chatHistory.findMany({
      where: { userId, createdAt: { gte: since } },
      orderBy: { id: 'asc' },
      take: 200,
    });

    if (rows.length < 4) return null;

    const aiApiUrl = process.env.AI_API_URL || 'https://api.vectorengine.ai/v1';
    const aiApiKey = process.env.AI_API_KEY || '';
    const aiModel = process.env.AI_MODEL || 'claude-opus-4-6';

    const chatSummary = rows.map((r) => `[${r.role}] ${r.content.slice(0, 300)}`).join('\n');
    const analysisPrompt = `你是用户行为分析专家，分析以下对话历史，提取用户偏好、习惯和工作风格。

## 对话历史（最近7天）
${chatSummary}

## 请输出JSON格式：
{"summary":"行为总结（100字以内）","insights":["洞察1","洞察2"],"memories":[{"category":"preference","key":"偏好名称","value":"偏好描述"}]}

category可选: preference, habit, context, skill, style。只输出JSON。`;

    try {
      const res = await fetch(`${aiApiUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aiApiKey}` },
        body: JSON.stringify({ model: aiModel, messages: [{ role: 'user', content: analysisPrompt }], stream: false }),
      });
      if (!res.ok) return null;
      const data = await res.json() as any;
      const content = data.choices?.[0]?.message?.content || '';
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;

      const result = JSON.parse(jsonMatch[0]);
      const now = new Date().toISOString().slice(0, 10);
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);

      await this.prisma.userAnalysis.create({
        data: {
          userId, summary: result.summary || '',
          insights: JSON.stringify(result.insights || []),
          periodStart: weekAgo, periodEnd: now,
        },
      });

      if (Array.isArray(result.memories)) {
        for (const m of result.memories) {
          if (m.category && m.key && m.value) {
            await this.upsertMemory(userId, m.category, m.key, m.value, 'auto');
          }
        }
      }

      return result;
    } catch (err) {
      console.error('[Memory] Analysis failed:', err);
      return null;
    }
  }

  @Cron('0 0 * * 0')
  async weeklyAnalysisScheduler() {
    console.log('[Memory] Running weekly user analysis...');
    const users = await this.prisma.chatHistory.findMany({
      distinct: ['userId'],
      select: { userId: true },
    });

    for (const { userId } of users) {
      const since6d = new Date(Date.now() - 6 * 86400000);
      const recent = await this.prisma.userAnalysis.findFirst({
        where: { userId, createdAt: { gte: since6d } },
      });
      if (recent) continue;

      try {
        const result = await this.runUserAnalysis(userId);
        if (result) console.log(`[Memory] Analyzed user ${userId}: ${result.summary?.slice(0, 60)}`);
      } catch (err) {
        console.error(`[Memory] Failed for user ${userId}:`, err);
      }
    }
    console.log('[Memory] Weekly analysis complete.');
  }
}
