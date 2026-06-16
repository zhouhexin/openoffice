import { Controller, Post, Get, Body, Res, UseGuards } from '@nestjs/common';
import { AiService } from './ai.service';
import { MemoryService } from '../memory/memory.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';
import { Response } from 'express';

@Controller('api/ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly memoryService: MemoryService,
  ) {}

  @Post('chat')
  async chat(
    @CurrentUser() user: any,
    @Body() body: {
      messages: any[];
      stream?: boolean;
      fileExt?: string;
      fileName?: string;
      activeView?: any;
      plugin?: string;
      pluginPrompt?: string;
    },
    @Res() res: Response,
  ) {
    const memoryPrompt = await this.memoryService.getMemoryPrompt(user.userId);
    const systemPrompt = this.aiService.buildSystemPrompt({
      memoryPrompt,
      fileExt: body.fileExt,
      fileName: body.fileName,
      activeView: body.activeView,
      pluginPrompt: body.pluginPrompt,
    });
    await this.aiService.chat(body.messages, systemPrompt, body.stream !== false, res);
  }

  @Get('models')
  listModels() {
    return this.aiService.listModels();
  }

  @Post('generate-file')
  generateFile(@Body() body: { prompt: string; fileType: string; context?: string }) {
    return this.aiService.generateFile(body.prompt, body.fileType, body.context);
  }
}
