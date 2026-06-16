import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const LOG_FILE = path.join(os.tmpdir(), 'openoffice-server.log');
const LOG_MAX_SIZE = 10 * 1024 * 1024; // 10MB
function writeLog(level: string, msg: string) {
  const line = `${new Date().toISOString()} [${level}] ${msg}\n`;
  process.stderr.write(line);
  try {
    const stat = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE) : null;
    if (stat && stat.size > LOG_MAX_SIZE) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    }
    fs.appendFileSync(LOG_FILE, line);
  } catch {}
}
process.on('uncaughtException', (err: Error) => {
  writeLog('CRASH', `uncaughtException: ${err.message}\n${err.stack || ''}`);
  process.exit(1);
});
process.on('unhandledRejection', (reason: unknown) => {
  const msg = reason instanceof Error ? `${reason.message}\n${reason.stack || ''}` : String(reason);
  writeLog('CRASH', `unhandledRejection: ${msg}`);
});

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { cors: true });

  // Disable ETag to prevent 304 stale cache issues
  app.getHttpAdapter().getInstance().set('etag', false);

  app.enableCors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Ensure storage directories exist
  const storageDir = path.resolve(__dirname, '../../../storage');
  fs.mkdirSync(path.join(storageDir, 'users'), { recursive: true });
  fs.mkdirSync(path.join(storageDir, 'shared'), { recursive: true });

  const port = parseInt(process.env.OPENOFFICE_PORT || '18791', 10);
  await app.listen(port, '0.0.0.0');

  console.log(`
╔══════════════════════════════════════════════════════╗
║  OpenOffice Server (NestJS) v0.2.0                   ║
╠══════════════════════════════════════════════════════╣
║  HTTP API:  http://0.0.0.0:${port}
║  Storage:   ${storageDir}
╚══════════════════════════════════════════════════════╝
  `);
}

bootstrap();
