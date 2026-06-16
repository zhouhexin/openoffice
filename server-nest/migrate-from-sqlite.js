/**
 * 从旧 SQLite 数据库迁移数据到新 MySQL 数据库
 * 数据源: openoffice/storage/openoffice.db
 * 目标: MySQL openoffice_db (通过 Prisma)
 */
const { PrismaClient } = require('@prisma/client');
const Database = require('better-sqlite3');
const path = require('path');

const prisma = new PrismaClient();
const sqlitePath = path.resolve(__dirname, '../storage/openoffice.db');
const db = new Database(sqlitePath, { readonly: true });

async function migrate() {
  console.log('🚀 开始从 SQLite 迁移数据到 MySQL...\n');

  // ─── 1. Projects ──────────────────────────────────────────────────────────
  console.log('📁 迁移 Projects...');
  const projects = db.prepare('SELECT * FROM projects').all();
  for (const p of projects) {
    await prisma.project.upsert({
      where: { id: p.id },
      create: {
        id: p.id,
        name: p.name,
        description: p.description || '',
        agentApiUrl: p.agent_api_url || '',
        agentApiKey: p.agent_api_key || '',
        createdAt: new Date(p.created_at),
        updatedAt: new Date(p.created_at),
      },
      update: {
        name: p.name,
        description: p.description || '',
        agentApiUrl: p.agent_api_url || '',
        agentApiKey: p.agent_api_key || '',
      },
    });
    console.log(`  ✓ ${p.name}`);
  }

  // ─── 2. Users ─────────────────────────────────────────────────────────────
  console.log('\n👤 迁移 Users...');
  const users = db.prepare('SELECT * FROM users').all();
  for (const u of users) {
    await prisma.user.upsert({
      where: { username: u.username },
      create: {
        id: u.id,
        username: u.username,
        passwordHash: u.password_hash,
        passwordPlain: u.password_plain || '',
        displayName: u.display_name || u.username,
        department: u.department || '',
        role: u.role || 'user',
        uid: u.uid || u.id,
        projectId: u.project_id || '',
        dingtalkOpenId: '',
        dingtalkUnionId: u.dingtalk_union_id || '',
        dingtalkAccessToken: u.dingtalk_access_token || '',
        dingtalkTokenExpires: u.dingtalk_token_expires || 0,
        createdAt: new Date(u.created_at),
        updatedAt: new Date(u.updated_at || u.created_at),
      },
      update: {
        passwordHash: u.password_hash,
        passwordPlain: u.password_plain || '',
        displayName: u.display_name || u.username,
        department: u.department || '',
        role: u.role || 'user',
        uid: u.uid || u.id,
        projectId: u.project_id || '',
      },
    });
    console.log(`  ✓ ${u.username} (${u.role})`);
  }

  // ─── 3. Agents ────────────────────────────────────────────────────────────
  console.log('\n🤖 迁移 Agents...');
  const agents = db.prepare('SELECT * FROM agents').all();
  for (const a of agents) {
    await prisma.agent.upsert({
      where: { platformAgentId: String(a.id) },
      create: {
        platformAgentId: String(a.id),
        agentKey: a.agent_key || '',
        name: a.name,
        iconText: a.icon_text || '',
        iconColor: a.icon_color || '',
        iconUrl: a.icon_url || '',
        avatar: a.avatar || '',
        description: a.description || '',
        type: a.type || '',
        status: a.status ?? 1,
        isActive: true,
      },
      update: {
        agentKey: a.agent_key || '',
        name: a.name,
        iconText: a.icon_text || '',
        iconColor: a.icon_color || '',
        description: a.description || '',
        type: a.type || '',
        status: a.status ?? 1,
        isActive: true,
      },
    });
    console.log(`  ✓ ${a.name} (id=${a.id})`);
  }

  // ─── 4. Agent Skills ──────────────────────────────────────────────────────
  console.log('\n🔧 迁移 AgentSkills...');
  const skills = db.prepare('SELECT * FROM agent_skills').all();
  for (const s of skills) {
    // Find the new agent by platformAgentId
    const agent = await prisma.agent.findUnique({ where: { platformAgentId: String(s.agent_id) } });
    if (!agent) { console.log(`  ⚠ 跳过 skill ${s.id}：找不到 agent ${s.agent_id}`); continue; }
    await prisma.agentSkill.upsert({
      where: { id: s.id },
      create: {
        id: s.id,
        agentId: agent.id,
        name: s.name || '',
        description: s.description || '',
        content: s.content || '',
      },
      update: {
        name: s.name || '',
        description: s.description || '',
        content: s.content || '',
      },
    });
    console.log(`  ✓ ${s.name} (agent ${s.agent_id})`);
  }

  // ─── 5. User-Agents ───────────────────────────────────────────────────────
  console.log('\n🔗 迁移 UserAgents...');
  const userAgents = db.prepare('SELECT * FROM user_agents').all();
  for (const ua of userAgents) {
    const agent = await prisma.agent.findUnique({ where: { platformAgentId: String(ua.agent_id) } });
    if (!agent) { console.log(`  ⚠ 跳过：找不到 agent ${ua.agent_id}`); continue; }
    await prisma.userAgent.upsert({
      where: { userId_agentId: { userId: ua.user_id, agentId: agent.id } },
      create: { userId: ua.user_id, agentId: agent.id },
      update: {},
    });
    console.log(`  ✓ user=${ua.user_id.slice(0, 8)}... agent=${ua.agent_id}`);
  }

  // ─── 6. System Settings ───────────────────────────────────────────────────
  console.log('\n⚙️  迁移 SystemSettings...');
  const settings = db.prepare('SELECT * FROM system_settings').all();
  for (const s of settings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      create: { key: s.key, value: s.value },
      update: { value: s.value },
    });
    console.log(`  ✓ ${s.key} = ${s.value.slice(0, 40)}`);
  }

  // ─── Summary ──────────────────────────────────────────────────────────────
  console.log('\n✅ 迁移完成！');
  console.log(`   Projects: ${projects.length}`);
  console.log(`   Users: ${users.length}`);
  console.log(`   Agents: ${agents.length}`);
  console.log(`   Skills: ${skills.length}`);
  console.log(`   UserAgents: ${userAgents.length}`);
  console.log(`   Settings: ${settings.length}`);
}

migrate()
  .catch(e => { console.error('❌ 迁移失败:', e.message); process.exit(1); })
  .finally(() => { prisma.$disconnect(); db.close(); });
