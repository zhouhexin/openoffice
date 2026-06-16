/**
 * 完整迁移脚本：SQLite → 本地MySQL → 腾讯云MySQL
 *
 * Phase 1: SQLite → 本地 MySQL (openoffice_db)
 * Phase 2: 本地 MySQL → 腾讯云 MySQL (open_office_dev)
 */
const { execSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');
const path = require('path');
const fs = require('fs');

const SQLITE_PATH = path.resolve(__dirname, '../storage/openoffice.db');

const LOCAL_DATABASE_URL = process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL;
const CLOUD_DATABASE_URL = process.env.CLOUD_DATABASE_URL;

if (!LOCAL_DATABASE_URL) {
  throw new Error('LOCAL_DATABASE_URL or DATABASE_URL is required');
}
if (!CLOUD_DATABASE_URL) {
  throw new Error('CLOUD_DATABASE_URL is required');
}

// 本地 MySQL
const localPrisma = new PrismaClient({
  datasources: { db: { url: LOCAL_DATABASE_URL } },
});

// 腾讯云 MySQL
const cloudPrisma = new PrismaClient({
  datasources: { db: { url: CLOUD_DATABASE_URL } },
});

function readSqlite(table) {
  try {
    const raw = execSync(`sqlite3 "${SQLITE_PATH}" ".mode json" "SELECT * FROM ${table};"`, { encoding: 'utf8' }).trim();
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function d(v) { if (!v) return null; const x = new Date(v); return isNaN(x) ? null : x; }
function n(v) { return Number(v) || 0; }
function b(v) { return v === 1 || v === true || v === '1'; }

// ─── Phase 1: SQLite → 本地 MySQL ─────────────────────────────────────────────

async function phase1() {
  console.log('\n═══ Phase 1: SQLite → 本地 MySQL ═══\n');

  // 1. users (已部分完成，用 skipDuplicates 处理)
  const sqliteUsers = readSqlite('users');
  if (sqliteUsers.length) {
    await localPrisma.user.createMany({
      data: sqliteUsers.map(r => ({
        id: r.id, username: r.username, passwordHash: r.password_hash || '',
        passwordPlain: r.password_plain || '', displayName: r.display_name || '',
        department: r.department || '', role: r.role || 'user',
        uid: r.uid || r.id, projectId: r.project_id || '',
        dingtalkOpenId: r.dingtalk_open_id || '', dingtalkUnionId: r.dingtalk_union_id || '',
        dingtalkAccessToken: r.dingtalk_access_token || '',
        dingtalkTokenExpires: n(r.dingtalk_token_expires),
        createdAt: d(r.created_at) || new Date(), updatedAt: d(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ users: ${sqliteUsers.length} 条（skipDuplicates）`);
  }

  // 构建 userId 映射：SQLite userId → 本地MySQL userId（按 username 匹配）
  const mysqlUsers = await localPrisma.user.findMany({ select: { id: true, username: true } });
  const usernameToMysqlId = {};
  mysqlUsers.forEach(u => { usernameToMysqlId[u.username] = u.id; });
  const sqliteUserIdToMysqlId = {};
  sqliteUsers.forEach(u => {
    const mysqlId = usernameToMysqlId[u.username];
    if (mysqlId) sqliteUserIdToMysqlId[u.id] = mysqlId;
  });
  console.log('  userId映射:', sqliteUserIdToMysqlId);

  function mapUserId(id) { return sqliteUserIdToMysqlId[id] || id; }

  // 2. agents（已完成，跳过）
  const agents = readSqlite('agents');
  if (agents.length) {
    await localPrisma.agent.createMany({
      data: agents.map(r => ({
        id: n(r.id), platformAgentId: r.platform_agent_id || String(r.id),
        agentKey: r.agent_key || '', name: r.name || '',
        iconText: r.icon_text || '', iconColor: r.icon_color || '',
        iconUrl: r.icon_url || '', avatar: r.avatar || '',
        description: r.description || null, type: r.type || '',
        status: n(r.status) || 1, isActive: b(r.is_active),
        syncedAt: d(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agents: ${agents.length} 条`);
  }

  // 3. system_settings
  const settings = readSqlite('system_settings');
  if (settings.length) {
    await localPrisma.systemSetting.createMany({
      data: settings.map(r => ({ key: r.key, value: r.value || '', updatedAt: d(r.updated_at) || new Date() })),
      skipDuplicates: true,
    });
    console.log(`✅ system_settings: ${settings.length} 条`);
  }

  // 4. projects
  const projects = readSqlite('projects');
  if (projects.length) {
    await localPrisma.project.createMany({
      data: projects.map(r => ({
        id: r.id, name: r.name || '', description: r.description || null,
        agentApiUrl: r.agent_api_url || '', agentApiKey: r.agent_api_key || '',
        createdAt: d(r.created_at) || new Date(), updatedAt: d(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ projects: ${projects.length} 条`);
  }

  // 5. sessions
  const sessions = readSqlite('sessions');
  if (sessions.length) {
    await localPrisma.session.createMany({
      data: sessions.map(r => ({
        id: r.id, userId: mapUserId(r.user_id), token: r.token,
        expiresAt: d(r.expires_at) || new Date(), createdAt: d(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ sessions: ${sessions.length} 条`);
  }

  // 6. chat_history（应用userId映射）
  const chats = readSqlite('chat_history');
  if (chats.length) {
    await localPrisma.chatHistory.createMany({
      data: chats.map(r => ({
        id: n(r.id), userId: mapUserId(r.user_id),
        role: r.role || '', content: r.content || '',
        plugin: r.plugin || '', command: r.command || '',
        createdAt: d(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ chat_history: ${chats.length} 条`);
  }

  // 7. user_memory
  const memories = readSqlite('user_memory');
  if (memories.length) {
    await localPrisma.userMemory.createMany({
      data: memories.map(r => ({
        id: n(r.id), userId: mapUserId(r.user_id),
        category: r.category || 'preference', key: r.key || '', value: r.value || '',
        source: r.source || 'auto',
        createdAt: d(r.created_at) || new Date(), updatedAt: d(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ user_memory: ${memories.length} 条`);
  }

  // 8. user_analysis
  const analyses = readSqlite('user_analysis');
  if (analyses.length) {
    await localPrisma.userAnalysis.createMany({
      data: analyses.map(r => ({
        id: n(r.id), userId: mapUserId(r.user_id),
        summary: r.summary || '', insights: r.insights || null,
        periodStart: r.period_start || '', periodEnd: r.period_end || '',
        createdAt: d(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ user_analysis: ${analyses.length} 条`);
  }

  // 9. user_agents
  const userAgents = readSqlite('user_agents');
  if (userAgents.length) {
    await localPrisma.userAgent.createMany({
      data: userAgents.map(r => ({
        userId: mapUserId(r.user_id), agentId: n(r.agent_id),
        createdAt: d(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ user_agents: ${userAgents.length} 条`);
  }

  // 10. agent_skills
  const skills = readSqlite('agent_skills');
  if (skills.length) {
    await localPrisma.agentSkill.createMany({
      data: skills.map(r => ({
        id: n(r.id), agentId: n(r.agent_id), name: r.name || '',
        description: r.description || null, content: r.content || null,
        syncedAt: d(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_skills: ${skills.length} 条`);
  }

  // 11. agent_mcp_servers
  const mcps = readSqlite('agent_mcp_servers');
  if (mcps.length) {
    await localPrisma.agentMcpServer.createMany({
      data: mcps.map(r => ({
        id: n(r.id), agentId: n(r.agent_id), name: r.name || '',
        url: r.url || '', type: r.type || '', status: n(r.status) || 1,
        syncedAt: d(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_mcp_servers: ${mcps.length} 条`);
  }

  // 12. agent_prompts
  const prompts = readSqlite('agent_prompts');
  if (prompts.length) {
    await localPrisma.agentPrompt.createMany({
      data: prompts.map(r => ({
        id: n(r.id), agentId: n(r.agent_id), name: r.name || '',
        description: r.description || null, content: r.content || null,
        syncedAt: d(r.synced_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ agent_prompts: ${prompts.length} 条`);
  }

  // 13. cos_files
  const cosFiles = readSqlite('cos_files');
  if (cosFiles.length) {
    await localPrisma.cosFile.createMany({
      data: cosFiles.map(r => ({
        id: r.id, userId: mapUserId(r.user_id), fileName: r.file_name || '',
        fileSize: n(r.file_size), fileType: r.file_type || 'files',
        cosKey: r.cos_key || '', cosUrl: r.cos_url || '',
        space: r.space || 'personal', mimeType: r.mime_type || 'application/octet-stream',
        createdAt: d(r.created_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ cos_files: ${cosFiles.length} 条`);
  }

  // 14. local_files
  const localFiles = readSqlite('local_files');
  if (localFiles.length) {
    await localPrisma.localFile.createMany({
      data: localFiles.map(r => ({
        id: r.id, userId: mapUserId(r.user_id), parentId: r.parent_id || '',
        name: r.name || '', type: r.type || 'file', format: r.format || '',
        filePath: r.file_path || '', fileSize: n(r.file_size), mimeType: r.mime_type || '',
        createdAt: d(r.created_at) || new Date(), updatedAt: d(r.updated_at) || new Date(),
      })),
      skipDuplicates: true,
    });
    console.log(`✅ local_files: ${localFiles.length} 条`);
  }

  console.log('\n✅ Phase 1 完成：SQLite → 本地MySQL\n');
}

// ─── Phase 2: 本地 MySQL → 腾讯云 MySQL ──────────────────────────────────────

async function phase2() {
  console.log('═══ Phase 2: 本地MySQL → 腾讯云MySQL ═══\n');

  const tables = [
    {
      name: 'users',
      read: () => localPrisma.user.findMany(),
      write: (data) => cloudPrisma.user.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'agents',
      read: () => localPrisma.agent.findMany(),
      write: (data) => cloudPrisma.agent.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'system_settings',
      read: () => localPrisma.systemSetting.findMany(),
      write: (data) => cloudPrisma.systemSetting.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'projects',
      read: () => localPrisma.project.findMany(),
      write: (data) => cloudPrisma.project.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'sessions',
      read: () => localPrisma.session.findMany(),
      write: (data) => cloudPrisma.session.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'chat_history',
      read: () => localPrisma.chatHistory.findMany(),
      write: (data) => cloudPrisma.chatHistory.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'user_memory',
      read: () => localPrisma.userMemory.findMany(),
      write: (data) => cloudPrisma.userMemory.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'user_analysis',
      read: () => localPrisma.userAnalysis.findMany(),
      write: (data) => cloudPrisma.userAnalysis.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'user_agents',
      read: () => localPrisma.userAgent.findMany(),
      write: (data) => cloudPrisma.userAgent.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'agent_skills',
      read: () => localPrisma.agentSkill.findMany(),
      write: (data) => cloudPrisma.agentSkill.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'agent_mcp_servers',
      read: () => localPrisma.agentMcpServer.findMany(),
      write: (data) => cloudPrisma.agentMcpServer.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'agent_prompts',
      read: () => localPrisma.agentPrompt.findMany(),
      write: (data) => cloudPrisma.agentPrompt.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'cos_files',
      read: () => localPrisma.cosFile.findMany(),
      write: (data) => cloudPrisma.cosFile.createMany({ data, skipDuplicates: true }),
    },
    {
      name: 'local_files',
      read: () => localPrisma.localFile.findMany(),
      write: (data) => cloudPrisma.localFile.createMany({ data, skipDuplicates: true }),
    },
  ];

  for (const t of tables) {
    try {
      const data = await t.read();
      if (data.length) {
        await t.write(data);
        console.log(`✅ ${t.name}: ${data.length} 条`);
      } else {
        console.log(`  ⏭ ${t.name}: 空表`);
      }
    } catch (e) {
      console.warn(`  ⚠ ${t.name} 失败: ${e.message}`);
    }
  }

  console.log('\n✅ Phase 2 完成：本地MySQL → 腾讯云MySQL\n');
}

async function main() {
  console.log('🚀 开始全量数据迁移\n');
  console.log('  SQLite:', SQLITE_PATH);
  console.log('  本地MySQL: 127.0.0.1:3306/openoffice_db');
  console.log('  腾讯云MySQL: open_office_dev\n');

  // 先建云端表结构
  console.log('⏳ 初始化腾讯云表结构...');
  try {
    await cloudPrisma.$executeRaw`SELECT 1`;
    console.log('✅ 腾讯云连接成功\n');
  } catch(e) {
    console.error('❌ 腾讯云连接失败:', e.message);
    process.exit(1);
  }

  await phase1();
  await phase2();

  console.log('🎉 迁移全部完成！');
  console.log('\n下一步: 更新 .env 的 DATABASE_URL 指向腾讯云');
}

main()
  .catch(e => { console.error('❌ 迁移失败:', e.message); process.exit(1); })
  .finally(() => Promise.all([localPrisma.$disconnect(), cloudPrisma.$disconnect()]));
