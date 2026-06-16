import { Module } from '@nestjs/common';
import { AgentProxyService } from './agent-proxy.service';
import { AgentProxyController } from './agent-proxy.controller';
import { MemoryModule } from '../memory/memory.module';

@Module({
  imports: [MemoryModule],
  controllers: [AgentProxyController],
  providers: [AgentProxyService],
  exports: [AgentProxyService],
})
export class AgentProxyModule {}
