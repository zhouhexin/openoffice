/**
 * 从旧 SQLite 迁移 cos_files 到新 MySQL
 * - 处理 admin 用户 ID 变更映射
 * - 跳过已存在记录
 */
const { PrismaClient } = require('@prisma/client');
const Database = require('better-sqlite3');
const path = require('path');

const prisma = new PrismaClient();
const sqlitePath = path.resolve(__dirname, '../storage/openoffice.db');
const db = new Database(sqlitePath, { readonly: true });

async function migrateCosFiles() {
  console.log('🚀 开始迁移 cos_files...\n');

  // 获取 MySQL 中所有用户 (username -> id 映射)
  const mysqlUsers = await prisma.user.findMany({ select: { id: true, username: true } });
  const mysqlUserMap = Object.fromEntries(mysqlUsers.map(u => [u.username, u.id]));
  console.log('📋 MySQL 用户列表:', JSON.stringify(mysqlUserMap, null, 2));

  // 获取 SQLite 中所有用户 (id -> username 映射)
  const sqliteUsers = db.prepare('SELECT id, username FROM users').all();
  const sqliteUserIdToUsername = Object.fromEntries(sqliteUsers.map(u => [u.id, u.username]));
  console.log('📋 SQLite 用户映射:', JSON.stringify(sqliteUserIdToUsername, null, 2));

  // 获取旧 cos_files
  const cosFiles = db.prepare('SELECT * FROM cos_files').all();
  console.log(`\n📄 SQLite 中共 ${cosFiles.length} 条 cos_files 记录\n`);

  let migrated = 0, skipped = 0, failed = 0;

  for (const f of cosFiles) {
    // 将旧 user_id 转换为新 MySQL user_id（通过 username 匹配）
    const username = sqliteUserIdToUsername[f.user_id];
    const newUserId = username ? mysqlUserMap[username] : null;

    if (!newUserId) {
      console.warn(`⚠️  跳过文件 "${f.file_name}"：用户 ${f.user_id} (${username}) 在 MySQL 中不存在`);
      skipped++;
      continue;
    }

    try {
      await prisma.cosFile.upsert({
        where: { id: f.id },
        create: {
          id: f.id,
          userId: newUserId,
          fileName: f.file_name,
          fileSize: f.file_size || 0,
          fileType: f.file_type || 'files',
          cosKey: f.cos_key,
          cosUrl: f.cos_url,
          space: f.space || 'personal',
          mimeType: f.mime_type || 'application/octet-stream',
          createdAt: new Date(f.created_at),
        },
        update: {},
      });
      console.log(`✅ ${f.file_name} (${username} → ${newUserId.slice(0, 8)}...)`);
      migrated++;
    } catch (err) {
      console.error(`❌ 迁移失败 "${f.file_name}":`, err.message);
      failed++;
    }
  }

  console.log(`\n📊 迁移完成: ${migrated} 成功, ${skipped} 跳过, ${failed} 失败`);

  // 验证
  const total = await prisma.cosFile.count();
  console.log(`🔍 MySQL cos_files 当前总记录: ${total}`);
}

migrateCosFiles()
  .catch(console.error)
  .finally(() => { db.close(); prisma.$disconnect(); });
