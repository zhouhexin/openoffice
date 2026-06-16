import { Controller, Get, Post, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { MemoryService } from './memory.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/memory')
@UseGuards(JwtAuthGuard)
export class MemoryController {
  constructor(private readonly memoryService: MemoryService) {}

  @Get()
  getMemories(@CurrentUser() user: any) {
    return this.memoryService.getMemories(user.userId);
  }

  @Post()
  upsertMemory(@CurrentUser() user: any, @Body() body: { category?: string; key: string; value: string }) {
    return this.memoryService.upsertMemory(user.userId, body.category || 'preference', body.key, body.value);
  }

  @Delete(':id')
  deleteMemory(@CurrentUser() user: any, @Param('id') id: string) {
    return this.memoryService.deleteMemory(user.userId, parseInt(id));
  }

  @Get('analysis')
  getAnalyses(@CurrentUser() user: any) {
    return this.memoryService.getAnalyses(user.userId);
  }

  @Post('analyze')
  async triggerAnalysis(@CurrentUser() user: any) {
    const result = await this.memoryService.runUserAnalysis(user.userId);
    if (!result) return { error: '对话数据不足，无法分析' };
    return { ok: true, summary: result.summary, memories: result.memories };
  }
}
