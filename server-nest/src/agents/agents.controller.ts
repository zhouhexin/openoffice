import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/agents')
@UseGuards(JwtAuthGuard)
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  listAgents(@CurrentUser() user: any) {
    return this.agentsService.listAgents(user.userId);
  }

  @Post('sync')
  syncAgents() {
    return this.agentsService.syncFromPlatform();
  }
}
