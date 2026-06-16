import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AgentsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.syncFromPlatform().catch((err) => {
      console.warn('[Agents] Failed to sync on startup:', err.message);
    });
  }

  async syncFromPlatform() {
    const apiUrl = process.env.AGENT_API_URL || '';
    const apiKey = process.env.AGENT_API_KEY || '';
    if (!apiUrl || !apiKey) return;

    const resp = await fetch(`${apiUrl}/open/v1/agents`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!resp.ok) return;

    const data = await resp.json() as any;
    const agents: any[] = data.agents || data.data || [];

    for (const a of agents) {
      await this.prisma.agent.upsert({
        where: { platformAgentId: String(a.id) },
        create: {
          platformAgentId: String(a.id),
          name: a.name || '未命名智能体',
          description: a.description || '',
          avatar: a.avatar || '',
          isActive: true,
        },
        update: {
          name: a.name || '未命名智能体',
          description: a.description || '',
          avatar: a.avatar || '',
        },
      });
    }

    console.log(`[Agents] Synced ${agents.length} agents from platform.`);
    return { synced: agents.length };
  }

  async listAgents(userId?: string) {
    const agents = await this.prisma.agent.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
    return { agents: agents.map((a) => ({ id: a.id, platformAgentId: a.platformAgentId, name: a.name, description: a.description, avatar: a.avatar })) };
  }
}
