/**
 * Step 2 of migration: Import cos_files from JSON into MySQL via Prisma
 * Run AFTER: python3 export-cos-files.py
 * Run: node import-cos-files.js
 */
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const path = require('path');

const prisma = new PrismaClient();

async function importCosFiles() {
  const jsonPath = path.join(__dirname, 'cos_files_export.json');
  if (!fs.existsSync(jsonPath)) {
    console.error('❌ cos_files_export.json not found. Run: python3 export-cos-files.py first');
    process.exit(1);
  }

  const { users: sqliteUsers, cos_files } = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  console.log(`📄 Found ${cos_files.length} records to import\n`);

  // Build MySQL username → id map
  const mysqlUsers = await prisma.user.findMany({ select: { id: true, username: true } });
  const mysqlUserMap = Object.fromEntries(mysqlUsers.map(u => [u.username, u.id]));
  console.log('📋 MySQL users:', JSON.stringify(Object.keys(mysqlUserMap)));

  let migrated = 0, skipped = 0, failed = 0;

  for (const f of cos_files) {
    const newUserId = f.username ? mysqlUserMap[f.username] : null;
    if (!newUserId) {
      console.warn(`⚠️  Skip "${f.file_name}": user "${f.username}" not in MySQL`);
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
          createdAt: f.created_at ? new Date(f.created_at) : new Date(),
        },
        update: {},
      });
      console.log(`✅ ${f.file_name} (${f.username} → ${newUserId.slice(0, 8)}...)`);
      migrated++;
    } catch (err) {
      console.error(`❌ Failed "${f.file_name}": ${err.message}`);
      failed++;
    }
  }

  const total = await prisma.cosFile.count();
  console.log(`\n📊 Done: ${migrated} migrated, ${skipped} skipped, ${failed} failed`);
  console.log(`🔍 MySQL cos_files total: ${total}`);
}

importCosFiles()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
