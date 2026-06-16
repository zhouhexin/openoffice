import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  async getHistory(userId: string, limit = 50, offset = 0, plugin = '') {
    const where: any = { userId };
    if (plugin) where.plugin = plugin;

    const rows = await this.prisma.chatHistory.findMany({
      where,
      orderBy: { id: 'desc' },
      take: limit,
      skip: offset,
    });

    rows.reverse();
    return {
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        plugin: r.plugin,
        command: r.command,
        createdAt: r.createdAt,
      })),
    };
  }

  async save(userId: string, userMessage: string, assistantMessage: string, plugin = '', command = '') {
    await this.prisma.chatHistory.createMany({
      data: [
        { userId, role: 'user', content: userMessage, plugin, command },
        { userId, role: 'assistant', content: assistantMessage, plugin, command },
      ],
    });
    return { ok: true };
  }

  async clear(userId: string, plugin = '') {
    const where: any = { userId };
    if (plugin) where.plugin = plugin;
    await this.prisma.chatHistory.deleteMany({ where });
    return { ok: true };
  }

  async getRecentForAnalysis(userId: string): Promise<{ role: string; content: string; createdAt: Date }[]> {
    const since = new Date(Date.now() - 7 * 86400000);
    return this.prisma.chatHistory.findMany({
      where: { userId, createdAt: { gte: since } },
      orderBy: { id: 'asc' },
      take: 200,
      select: { role: true, content: true, createdAt: true },
    });
  }
}
