import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

    if (!token) throw new UnauthorizedException('未登录或 Token 无效');

    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET || 'openoffice-jwt-secret') as any;
      request.user = { userId: payload.userId, username: payload.username, role: payload.role, projectId: payload.projectId || '' };
      return true;
    } catch {
      throw new UnauthorizedException('Token 已过期或无效');
    }
  }
}
