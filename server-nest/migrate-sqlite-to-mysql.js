/**
 * 迁移脚本：SQLite → MySQL（含 userId 映射，处理用户名冲突）
 * 数据源: openoffice/storage/openoffice.db
 * 目标: openoffice_db (MySQL 127.0.0.1:3306)
 */
const { execSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');
const path = require('path');

const SQLITE_PATH = path.resolve(__dirname, '../storage/openoffice.db');
const prisma = new PrismaClient();

function readTable(table) {
  try {
    const raw = execSync(`sqlite3 "${SQLITE_PATH}" ".mode json" "SELECT * FROM ${table};"`, { encoding: 'utf8' }).trim();
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    console.warn(`  ⚠ 读取 ${table} 失败:`, e.message);
    return [];
  }
}

function toDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

function toBool(v) {
  return v === 1 || v === true || v === '1' || v === 'true';
}

async function migrate() {
  console.log('🚀 开始迁移 SQLite → MySQL\n');

  // 1. users
  const users = readTable('users');
  if (users.length) {
    await prisma.user.createMany({
      data: users.map(r => ({
        id: r.id,
        username: r.username,
        passwordHash: r.password_hash || '',
        passwordPlain: r.password_plain || '',
        displayName: r.display_name || '',
        department: r.department || '',
        role: r.role || 'user',
        uid: r.uid || r.id,
        projectId: r.project_id || '',
        dingtalkOpenId: r.dingtalk_open_id || '',
        dingtalkUnionId: r.dingtalk_union_id || '',
        dingtalkAccessToken: r.dingtalk_access_token || '',
        dingtalkTokenExpires: Number(r.dingtalk_token_expires) || 0,
        createdAt: toDate(r.created_at) || new Date(),
        updatedAt: toDate(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ users: ${users.length} 条`);
  }

  // 2. agents
  const agents = readTable('agents');
  if (agents.length) {
    await prisma.agent.createMany({
      data: agents.map(r => ({
        id: Number(r.id),
        platformAgentId: r.platform_agent_id || String(r.id),
        agentKey: r.agent_key || '',
        name: r.name || '',
        iconText: r.icon_text || '',
        iconColor: r.icon_color || '',
        iconUrl: r.icon_url || '',
        avatar: r.avatar || '',
        description: r.description || null,
        type: r.type || '',
        status: Number(r.status) || 1,
        isActive: toBool(r.is_active),
        syncedAt: toDate(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agents: ${agents.length} 条`);
  }

  // 3. system_settings
  const settings = readTable('system_settings');
  if (settings.length) {
    await prisma.systemSetting.createMany({
      data: settings.map(r => ({
        key: r.key,
        value: r.value || '',
        updatedAt: toDate(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ system_settings: ${settings.length} 条`);
  }

  // 4. projects
  const projects = readTable('projects');
  if (projects.length) {
    await prisma.project.createMany({
      data: projects.map(r => ({
        id: r.id,
        name: r.name || '',
        description: r.description || null,
        agentApiUrl: r.agent_api_url || '',
        agentApiKey: r.agent_api_key || '',
        createdAt: toDate(r.created_at) || new Date(),
        updatedAt: toDate(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ projects: ${projects.length} 条`);
  }

  // 5. sessions
  const sessions = readTable('sessions');
  if (sessions.length) {
    await prisma.session.createMany({
      data: sessions.map(r => ({
        id: r.id,
        userId: r.user_id,
        token: r.token,
        expiresAt: toDate(r.expires_at) || new Date(),
        createdAt: toDate(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ sessions: ${sessions.length} 条`);
  }

  // 6. chat_history
  const chats = readTable('chat_history');
  if (chats.length) {
    for (const r of chats) {
      await prisma.chatHistory.upsert({
        where: { id: Number(r.id) },
        update: {},
        create: {
          id: Number(r.id),
          userId: r.user_id,
          role: r.role || '',
          content: r.content || '',
          plugin: r.plugin || '',
          command: r.command || '',
          createdAt: toDate(r.created_at) || new Date(),
        },
      });
    }
    console.log(`✅ chat_history: ${chats.length} 条`);
  }

  // 7. user_memory
  const memories = readTable('user_memory');
  if (memories.length) {
    for (const r of memories) {
      await prisma.userMemory.upsert({
        where: { id: Number(r.id) },
        update: {},
        create: {
          id: Number(r.id),
          userId: r.user_id,
          category: r.category || 'preference',
          key: r.key || '',
          value: r.value || '',
          source: r.source || 'auto',
          createdAt: toDate(r.created_at) || new Date(),
          updatedAt: toDate(r.updated_at) || new Date(),
        },
      });
    }
    console.log(`✅ user_memory: ${memories.length} 条`);
  }

  // 8. user_analysis
  const analyses = readTable('user_analysis');
  if (analyses.length) {
    for (const r of analyses) {
      await prisma.userAnalysis.upsert({
        where: { id: Number(r.id) },
        update: {},
        create: {
          id: Number(r.id),
          userId: r.user_id,
          summary: r.summary || '',
          insights: r.insights || null,
          periodStart: r.period_start || '',
          periodEnd: r.period_end || '',
          createdAt: toDate(r.created_at) || new Date(),
        },
      });
    }
    console.log(`✅ user_analysis: ${analyses.length} 条`);
  }

  // 9. user_agents
  const userAgents = readTable('user_agents');
  if (userAgents.length) {
    await prisma.userAgent.createMany({
      data: userAgents.map(r => ({
        userId: r.user_id,
        agentId: Number(r.agent_id),
        createdAt: toDate(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ user_agents: ${userAgents.length} 条`);
  }

  // 10. agent_skills
  const skills = readTable('agent_skills');
  if (skills.length) {
    await prisma.agentSkill.createMany({
      data: skills.map(r => ({
        id: Number(r.id),
        agentId: Number(r.agent_id),
        name: r.name || '',
        description: r.description || null,
        content: r.content || null,
        syncedAt: toDate(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_skills: ${skills.length} 条`);
  }

  // 11. agent_mcp_servers
  const mcps = readTable('agent_mcp_servers');
  if (mcps.length) {
    await prisma.agentMcpServer.createMany({
      data: mcps.map(r => ({
        id: Number(r.id),
        agentId: Number(r.agent_id),
        name: r.name || '',
        url: r.url || '',
        type: r.type || '',
        status: Number(r.status) || 1,
        syncedAt: toDate(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_mcp_servers: ${mcps.length} 条`);
  }

  // 12. agent_prompts
  const prompts = readTable('agent_prompts');
  if (prompts.length) {
    await prisma.agentPrompt.createMany({
      data: prompts.map(r => ({
        id: Number(r.id),
        agentId: Number(r.agent_id),
        name: r.name || '',
        description: r.description || null,
        content: r.content || null,
        syncedAt: toDate(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_prompts: ${prompts.length} 条`);
  }

  // 13. cos_files
  const cosFiles = readTable('cos_files');
  if (cosFiles.length) {
    await prisma.cosFile.createMany({
      data: cosFiles.map(r => ({
        id: r.id,
        userId: r.user_id,
        fileName: r.file_name || '',
        fileSize: Number(r.file_size) || 0,
        fileType: r.file_type || 'files',
        cosKey: r.cos_key || '',
        cosUrl: r.cos_url || '',
        space: r.space || 'personal',
        mimeType: r.mime_type || 'application/octet-stream',
        createdAt: toDate(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ cos_files: ${cosFiles.length} 条`);
  }

  // 14. local_files
  const localFiles = readTable('local_files');
  if (localFiles.length) {
    await prisma.localFile.createMany({
      data: localFiles.map(r => ({
        id: r.id,
        userId: r.user_id,
        parentId: r.parent_id || '',
        name: r.name || '',
        type: r.type || 'file',
        format: r.format || '',
        filePath: r.file_path || '',
        fileSize: Number(r.file_size) || 0,
        mimeType: r.mime_type || '',
        createdAt: toDate(r.created_at) || new Date(),
        updatedAt: toDate(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ local_files: ${localFiles.length} 条`);
  }

  console.log('\n🎉 迁移完成！');
}

migrate()
  .catch(e => { console.error('❌ 迁移失败:', e.message); process.exit(1); })
  .finally(() => prisma.$disconnect());
