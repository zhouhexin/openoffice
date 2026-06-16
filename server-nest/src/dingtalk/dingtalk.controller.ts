import { Controller, Post, Get, Body, Query, UseGuards } from '@nestjs/common';
import { DingtalkService } from './dingtalk.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';
import { AuthService } from '../auth/auth.service';

@Controller('api/dingtalk')
export class DingtalkController {
  constructor(
    private readonly dingtalkService: DingtalkService,
    private readonly authService: AuthService,
  ) {}

  @Post('callback')
  async callback(@Body() body: any, @Query('signature') signature: string, @Query('timestamp') timestamp: string, @Query('nonce') nonce: string) {
    return { success: true };
  }

  @Post('login')
  async login(@Body() body: { code: string }) {
    const info = await this.dingtalkService.getUserByCode(body.code);
    const existingUser = await this.dingtalkService.findUserByDingId(info.openId);

    if (existingUser) {
      const session = await this.authService['createSession'](existingUser.id);
      return { token: session.token, user: { id: existingUser.id, username: existingUser.username, displayName: existingUser.displayName } };
    }

    return { needBind: true, openId: info.openId, unionId: info.unionId, name: info.name };
  }

  @Post('link')
  @UseGuards(JwtAuthGuard)
  async link(@CurrentUser() user: any, @Body() body: { openId: string; unionId: string; name: string }) {
    return this.dingtalkService.linkUser(user.userId, body.openId, body.unionId, body.name);
  }
}
