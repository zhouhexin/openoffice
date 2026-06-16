import { Controller, Post, Get, Put, Body, UseGuards, Req, Headers } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: { username: string; password: string }) {
    return this.authService.login(body.username, body.password);
  }

  @Post('register')
  register(@Body() body: { username: string; password: string; displayName?: string; department?: string; role?: string }) {
    return this.authService.register(body.username, body.password, body.displayName, body.department, body.role);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@CurrentUser() user: any) {
    return this.authService.getMe(user.userId);
  }

  @Put('profile')
  @UseGuards(JwtAuthGuard)
  updateProfile(@CurrentUser() user: any, @Body() body: { displayName?: string; department?: string }) {
    return this.authService.updateProfile(user.userId, body);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(@CurrentUser() user: any, @Body() body: { oldPassword: string; newPassword: string }) {
    return this.authService.changePassword(user.userId, body.oldPassword, body.newPassword);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  logout(@Headers('authorization') auth: string) {
    const token = auth?.replace('Bearer ', '') || '';
    return this.authService.logout(token);
  }
}
