import { Controller, Get, Post, Delete, Query, Body, UseGuards } from '@nestjs/common';
import { ChatService } from './chat.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('history')
  getHistory(
    @CurrentUser() user: any,
    @Query('limit') limit: string,
    @Query('offset') offset: string,
    @Query('plugin') plugin: string,
  ) {
    return this.chatService.getHistory(user.userId, parseInt(limit || '50'), parseInt(offset || '0'), plugin || '');
  }

  @Post('save')
  save(
    @CurrentUser() user: any,
    @Body() body: { userMessage: string; assistantMessage: string; plugin?: string; command?: string },
  ) {
    return this.chatService.save(user.userId, body.userMessage, body.assistantMessage, body.plugin, body.command);
  }

  @Delete('clear')
  clear(@CurrentUser() user: any, @Query('plugin') plugin: string) {
    return this.chatService.clear(user.userId, plugin || '');
  }
}
