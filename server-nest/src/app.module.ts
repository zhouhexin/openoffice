import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { MemoryModule } from './memory/memory.module';
import { AgentProxyModule } from './agent-proxy/agent-proxy.module';
import { AiModule } from './ai/ai.module';
import { FilesModule } from './files/files.module';
import { CosModule } from './cos/cos.module';
import { AdminModule } from './admin/admin.module';
import { AgentsModule } from './agents/agents.module';
import { DingtalkModule } from './dingtalk/dingtalk.module';
import { PdfModule } from './pdf/pdf.module';
import { WikiModule } from './wiki/wiki.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    ChatModule,
    MemoryModule,
    AgentProxyModule,
    AiModule,
    FilesModule,
    CosModule,
    AdminModule,
    AgentsModule,
    DingtalkModule,
    PdfModule,
    WikiModule,
  ],
})
export class AppModule {}
