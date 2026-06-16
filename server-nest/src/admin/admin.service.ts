import { Injectable, NotFoundException, ConflictException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import * as bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';

type AdminUserContext = { userId: string; role: string; projectId: string };

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService, private readonly cosService: CosService) {}

  // ─── Users ───────────────────────────────────────────────────────────────

  private async assertCanManageUser(userId: string, currentUser?: AdminUserContext, requireNormalUser = false) {
    if (!currentUser || !['admin', 'project_admin'].includes(currentUser.role)) {
      throw new ForbiddenException('无权限管理用户');
    }

    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('用户不存在');

    if (currentUser.role === 'admin') {
      if (requireNormalUser && target.role !== 'user') throw new ForbiddenException('只能为普通用户分配智能体');
      return target;
    }

    if (!currentUser.projectId) throw new BadRequestException('当前项目管理员未绑定项目，无法管理用户');
    if (target.projectId !== currentUser.projectId || target.role !== 'user') {
      throw new ForbiddenException('项目管理员只能管理本项目普通用户');
    }
    return target;
  }

  async listUsers(currentUser?: { userId: string; role: string; projectId: string }) {
    if (!currentUser || !['admin', 'project_admin'].includes(currentUser.role)) {
      throw new ForbiddenException('无权限查看用户');
    }
    const where: any = {};
    if (currentUser.role !== 'admin') {
      if (!currentUser.projectId) throw new BadRequestException('当前项目管理员未绑定项目，无法查看用户');
      where.projectId = currentUser.projectId;
    }
    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: { userAgents: { select: { agentId: true } } },
    });
    return {
      users: users.map((u) => ({
        id: u.id, username: u.username, display_name: u.displayName,
        department: u.department, role: u.role, uid: u.uid,
        project_id: u.projectId || '', created_at: u.createdAt,
        agent_ids: u.userAgents.map((ua) => ua.agentId),
      })),
    };
  }

  async createUser(
    data: { username: string; password: string; displayName?: string; department?: string; role?: string; agentIds?: number[]; projectId?: string },
    currentUser?: { userId: string; role: string; projectId: string },
  ) {
    const username = (data.username || '').trim();
    const password = data.password || '';
    if (!username || !password) throw new BadRequestException('用户名和密码不能为空');
    if (!currentUser || !['admin', 'project_admin'].includes(currentUser.role)) {
      throw new ForbiddenException('无权限创建用户');
    }

    const isSuperAdmin = currentUser?.role === 'admin';
    const projectId = isSuperAdmin ? (data.projectId || '').trim() : (currentUser?.projectId || '').trim();
    if (!isSuperAdmin && !projectId) throw new BadRequestException('当前项目管理员未绑定项目，无法创建用户');
    if (projectId) {
      const project = await this.prisma.project.findUnique({ where: { id: projectId } }).catch(() => null);
      if (!project) throw new BadRequestException('目标项目不存在');
    }

    const role = isSuperAdmin ? (data.role || 'user') : 'user';
    const exists = await this.prisma.user.findUnique({ where: { username } });
    if (exists) throw new ConflictException('用户名已存在');
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await this.prisma.user.create({
      data: {
        id: uuid(), username, passwordHash,
        passwordPlain: password,
        displayName: data.displayName || username,
        department: data.department || '', role, uid: uuid(), projectId,
      },
    });
    if (projectId) {
      this.cosService.ensureUserDir(projectId, user.id).catch(() => {});
    }
    if (role === 'user' && data.agentIds?.length) {
      await this.setUserAgents(user.id, data.agentIds, currentUser);
    }
    return { ok: true, id: user.id, username: user.username, project_id: user.projectId || '' };
  }

  async updateUser(userId: string, data: { username?: string; displayName?: string; department?: string; role?: string; password?: string }, currentUser?: AdminUserContext) {
    const target = await this.assertCanManageUser(userId, currentUser);
    const updateData: any = {};
    const username = (data.username || '').trim();
    if (username && username !== target.username) {
      const exists = await this.prisma.user.findUnique({ where: { username } });
      if (exists && exists.id !== userId) throw new ConflictException('用户名已存在');
      updateData.username = username;
    }
    if (data.displayName !== undefined) updateData.displayName = data.displayName;
    if (data.department !== undefined) updateData.department = data.department;
    if (data.role && currentUser?.role === 'admin') updateData.role = data.role;
    if (data.role && currentUser?.role !== 'admin' && data.role !== target.role) {
      throw new ForbiddenException('项目管理员不能修改用户角色');
    }
    if (data.password) {
      updateData.passwordHash = await bcrypt.hash(data.password, 10);
      updateData.passwordPlain = data.password;
    }
    const user = await this.prisma.user.update({ where: { id: userId }, data: updateData });
    return { ok: true, id: user.id, username: user.username, project_id: user.projectId || '' };
  }

  async deleteUser(userId: string, currentUser?: AdminUserContext) {
    await this.assertCanManageUser(userId, currentUser);
    await this.prisma.user.delete({ where: { id: userId } });
    return { ok: true };
  }

  async setUserAgents(userId: string, agentIds: number[], currentUser?: AdminUserContext) {
    await this.assertCanManageUser(userId, currentUser, true);
    await this.prisma.userAgent.deleteMany({ where: { userId } });
    if (agentIds.length) {
      await this.prisma.userAgent.createMany({
        data: agentIds.map((agentId) => ({ userId, agentId })),
        skipDuplicates: true,
      });
    }
    return { ok: true };
  }

  // ─── System Settings ─────────────────────────────────────────────────────

  async getSetting(key: string) {
    const s = await this.prisma.systemSetting.findUnique({ where: { key } });
    return { key, value: s?.value || '' };
  }

  async setSetting(key: string, value: string) {
    await this.prisma.systemSetting.upsert({
      where: { key }, create: { key, value }, update: { value },
    });
    return { ok: true };
  }

  async getAllSettings() {
    const settings = await this.prisma.systemSetting.findMany();
    return { settings: Object.fromEntries(settings.map((s) => [s.key, s.value])) };
  }

  // ─── ASR Config ──────────────────────────────────────────────────────────

  private maskApiKey(key?: string): string {
    if (!key) return '';
    return key.length > 8 ? key.slice(0, 4) + '****' + key.slice(-4) : '****';
  }

  async getAsrConfig() {
    const s = await this.prisma.systemSetting.findUnique({ where: { key: 'asr_config' } });
    const defaults = { enabled: false, provider: 'dashscope', model: 'fun-asr-realtime-2026-02-28', apiKey: '', vocabularyId: '' };
    const cfg = s?.value ? JSON.parse(s.value) : defaults;
    return {
      enabled: cfg.enabled || false,
      provider: cfg.provider || 'dashscope',
      model: cfg.model || '',
      apiKeyMasked: this.maskApiKey(cfg.apiKey),
      vocabularyId: cfg.vocabularyId || '',
    };
  }

  async updateAsrConfig(data: { enabled?: boolean; provider?: string; model?: string; apiKey?: string; vocabularyId?: string }) {
    const s = await this.prisma.systemSetting.findUnique({ where: { key: 'asr_config' } });
    const old = s?.value ? JSON.parse(s.value) : {};
    const cfg = {
      enabled: data.enabled !== undefined ? data.enabled : (old.enabled || false),
      provider: data.provider || old.provider || 'dashscope',
      model: data.model || old.model || 'fun-asr-realtime-2026-02-28',
      apiKey: (data.apiKey && !data.apiKey.includes('****')) ? data.apiKey : (old.apiKey || ''),
      vocabularyId: data.vocabularyId !== undefined ? data.vocabularyId : (old.vocabularyId || ''),
    };
    await this.prisma.systemSetting.upsert({
      where: { key: 'asr_config' },
      create: { key: 'asr_config', value: JSON.stringify(cfg) },
      update: { value: JSON.stringify(cfg) },
    });
    return { ok: true };
  }

  // ─── Agent Config ─────────────────────────────────────────────────────────

  async getAgentConfig() {
    const [urlSetting, keySetting] = await Promise.all([
      this.prisma.systemSetting.findUnique({ where: { key: 'agent_api_url' } }),
      this.prisma.systemSetting.findUnique({ where: { key: 'agent_api_key' } }),
    ]);
    return {
      apiUrl: urlSetting?.value || process.env.AGENT_API_URL || '',
      apiKey: keySetting?.value || process.env.AGENT_API_KEY || '',
    };
  }

  async saveAgentConfig(apiUrl: string, apiKey: string) {
    await Promise.all([
      this.prisma.systemSetting.upsert({ where: { key: 'agent_api_url' }, create: { key: 'agent_api_url', value: apiUrl }, update: { value: apiUrl } }),
      this.prisma.systemSetting.upsert({ where: { key: 'agent_api_key' }, create: { key: 'agent_api_key', value: apiKey }, update: { value: apiKey } }),
    ]);
    return { ok: true };
  }

  async checkAgentConnection() {
    const { apiUrl, apiKey } = await this.getAgentConfig();
    if (!apiUrl || !apiKey) return { connected: false, error: '未配置 Agent API' };
    try {
      const resp = await fetch(`${apiUrl}/open/v1/agents`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return { connected: false, error: `Agent API 返回 ${resp.status}` };
      return { connected: true, project: { name: 'AI Agent 平台' } };
    } catch (e: any) {
      return { connected: false, error: e.message || '连接失败' };
    }
  }

  // ─── Active Project ───────────────────────────────────────────────────────

  async getActiveProject() {
    const s = await this.prisma.systemSetting.findUnique({ where: { key: 'active_project_id' } });
    const projectId = s?.value || '';
    if (!projectId) return { projectId: '', project: null };
    const project = await this.prisma.project.findUnique({ where: { id: projectId } }).catch(() => null);
    return { projectId, project: project ? { id: project.id, name: project.name } : null };
  }

  async setActiveProject(projectId: string) {
    await this.prisma.systemSetting.upsert({
      where: { key: 'active_project_id' },
      create: { key: 'active_project_id', value: projectId },
      update: { value: projectId },
    });
    if (projectId) {
      await this.cosService.ensureProjectDirs(projectId).catch(() => {});
    }
    return { ok: true };
  }

  // ─── Projects ─────────────────────────────────────────────────────────────

  async listProjects() {
    const projects = await this.prisma.project.findMany({ orderBy: { createdAt: 'desc' } });
    const userCounts = await this.prisma.user.groupBy({ by: ['projectId'], _count: { id: true } });
    const countMap = Object.fromEntries(userCounts.map((r) => [r.projectId, r._count.id]));
    const adminUsers = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'project_admin'] }, NOT: { projectId: '' } },
      select: { id: true, username: true, displayName: true, passwordPlain: true, projectId: true },
    });
    const adminMap = Object.fromEntries(adminUsers.map((u) => [u.projectId, u]));
    return {
      projects: projects.map((p) => {
        const admin = adminMap[p.id];
        return {
          id: p.id, name: p.name, description: p.description,
          agent_api_url: p.agentApiUrl, agent_api_key: p.agentApiKey,
          adminUser: admin ? { id: admin.id, username: admin.username, display_name: admin.displayName, password_plain: admin.passwordPlain } : null,
          userCount: countMap[p.id] || 0, created_at: p.createdAt,
        };
      }),
    };
  }

  async createProject(data: { name: string; description?: string; agentApiUrl?: string; agentApiKey?: string; adminUsername?: string; adminPassword?: string; adminDisplayName?: string }) {
    const project = await this.prisma.project.create({
      data: {
        id: uuid(), name: data.name, description: data.description || '',
        agentApiUrl: data.agentApiUrl || '', agentApiKey: data.agentApiKey || '',
      },
    });
    if (data.adminUsername && data.adminPassword) {
      const passwordHash = await bcrypt.hash(data.adminPassword, 10);
      await this.prisma.user.create({
        data: {
          id: uuid(), username: data.adminUsername, passwordHash,
          passwordPlain: data.adminPassword,
          displayName: data.adminDisplayName || data.adminUsername,
          department: '管理', role: 'admin', uid: uuid(), projectId: project.id,
        },
      });
    }
    return { ok: true, id: project.id, name: project.name };
  }

  async updateProject(projectId: string, data: { name?: string; description?: string; agentApiUrl?: string; agentApiKey?: string }) {
    const updateData: any = {};
    if (data.name) updateData.name = data.name;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.agentApiUrl !== undefined) updateData.agentApiUrl = data.agentApiUrl;
    if (data.agentApiKey !== undefined) updateData.agentApiKey = data.agentApiKey;
    await this.prisma.project.update({ where: { id: projectId }, data: updateData });
    return { ok: true };
  }

  async deleteProject(projectId: string) {
    await this.prisma.project.delete({ where: { id: projectId } });
    return { ok: true };
  }

  async updateProjectAdmin(projectId: string, data: { username?: string; password?: string; displayName?: string }) {
    const admin = await this.prisma.user.findFirst({ where: { projectId, role: { in: ['admin', 'project_admin'] } } });
    if (!admin) throw new NotFoundException('项目管理员不存在');
    const updateData: any = {};
    if (data.username) updateData.username = data.username;
    if (data.displayName) updateData.displayName = data.displayName;
    if (data.password) {
      updateData.passwordHash = await bcrypt.hash(data.password, 10);
      updateData.passwordPlain = data.password;
    }
    await this.prisma.user.update({ where: { id: admin.id }, data: updateData });
    return { ok: true };
  }

  // ─── Agents ───────────────────────────────────────────────────────────────

  async listAgents() {
    const agents = await this.prisma.agent.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    return { agents: agents.map((a) => ({ id: a.id, platformAgentId: a.platformAgentId, name: a.name, description: a.description, avatar: a.avatar })) };
  }

  async listProjectAgents(projectId: string) {
    const agents = await this.prisma.agent.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    return { agents: agents.map((a) => ({ id: a.id, platformAgentId: a.platformAgentId, name: a.name, description: a.description, avatar: a.avatar })) };
  }

  async syncAgents() {
    const { apiUrl, apiKey } = await this.getAgentConfig();
    if (!apiUrl || !apiKey) return { synced: 0, error: '未配置 Agent API' };
    const resp = await fetch(`${apiUrl}/open/v1/agents`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return { synced: 0, error: `Agent API 返回 ${resp.status}` };
    const data = await resp.json() as any;
    const agents: any[] = data.agents || data.data || [];
    for (const a of agents) {
      await this.prisma.agent.upsert({
        where: { platformAgentId: String(a.id) },
        create: { platformAgentId: String(a.id), name: a.name || '未命名', description: a.description || '', avatar: a.avatar || '', isActive: true },
        update: { name: a.name || '未命名', description: a.description || '', avatar: a.avatar || '' },
      });
    }
    return { synced: agents.length };
  }

  // ─── External API Keys ───────────────────────────────────────────────────

  async listApiKeys() {
    const keys = await this.prisma.externalApiKey.findMany({ orderBy: { createdAt: 'desc' } });
    return { keys };
  }

  async createApiKey(data: { name: string; projectId: string; scope?: string; createdBy: string }) {
    const apiKey = `oo_${uuid().replace(/-/g, '')}`;
    const record = await this.prisma.externalApiKey.create({
      data: {
        id: uuid(),
        name: data.name,
        apiKey,
        projectId: data.projectId,
        scope: data.scope || 'shared',
        createdBy: data.createdBy,
      },
    });
    return { ok: true, id: record.id, apiKey: record.apiKey };
  }

  async deleteApiKey(id: string) {
    await this.prisma.externalApiKey.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Status ───────────────────────────────────────────────────────────────

  async getStatus() {
    const [userCount, chatMessages] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.chatHistory.count(),
    ]);
    const mem = process.memoryUsage();
    return {
      users: userCount,
      activeSessions: 0,
      chatMessages,
      uptime: Math.floor(process.uptime()),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      version: '0.2.0',
    };
  }
}
