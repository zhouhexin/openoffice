import { Injectable, UnauthorizedException, ConflictException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CosService } from '../cos/cos.service';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';

@Injectable()
export class AuthService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly cosService: CosService) {}

  async onModuleInit() {
    await this.ensureAdminUser().catch(() => {});
  }

  private signToken(userId: string, username: string, role: string, projectId = ''): string {
    return jwt.sign(
      { userId, username, role, projectId },
      process.env.JWT_SECRET || 'openoffice-jwt-secret',
      { expiresIn: '30d' },
    );
  }

  async login(username: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { username } });
    if (!user) throw new UnauthorizedException('用户名或密码错误');

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('用户名或密码错误');

    let projectId = user.projectId || '';
    if (!projectId) {
      const s = await this.prisma.systemSetting.findUnique({ where: { key: 'active_project_id' } }).catch(() => null);
      projectId = (s as any)?.value || '';
    }

    const token = this.signToken(user.id, user.username, user.role, projectId);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await this.prisma.session.create({
      data: { userId: user.id, token, expiresAt },
    });

    if (projectId) {
      this.cosService.ensureUserDir(projectId, user.id).catch(() => {});
    }

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        department: user.department,
        role: user.role,
        uid: user.uid,
        projectId,
      },
    };
  }

  async register(username: string, password: string, displayName: string, department = '', role = 'user') {
    const exists = await this.prisma.user.findUnique({ where: { username } });
    if (exists) throw new ConflictException('用户名已存在');

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await this.prisma.user.create({
      data: {
        id: uuid(),
        username,
        passwordHash,
        passwordPlain: password,
        displayName: displayName || username,
        department,
        role,
        uid: uuid(),
      },
    });

    const token = this.signToken(user.id, user.username, user.role);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await this.prisma.session.create({ data: { userId: user.id, token, expiresAt } });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        department: user.department,
        role: user.role,
        uid: user.uid,
        projectId: user.projectId || '',
      },
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      department: user.department,
      role: user.role,
      uid: user.uid,
      projectId: user.projectId,
      dingtalkUnionId: user.dingtalkUnionId,
      createdAt: user.createdAt,
    };
  }

  async updateProfile(userId: string, data: { displayName?: string; department?: string }) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.displayName && { displayName: data.displayName }),
        ...(data.department !== undefined && { department: data.department }),
      },
    });
    return { ok: true, displayName: user.displayName, department: user.department };
  }

  async changePassword(userId: string, oldPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');

    const valid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!valid) throw new UnauthorizedException('原密码错误');

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, passwordPlain: newPassword },
    });
    return { ok: true };
  }

  async logout(token: string) {
    await this.prisma.session.deleteMany({ where: { token } });
    return { ok: true };
  }

  async ensureAdminUser() {
    const admin = await this.prisma.user.findUnique({ where: { username: 'admin' } });
    if (!admin) {
      const passwordHash = await bcrypt.hash('admin123', 10);
      await this.prisma.user.create({
        data: {
          id: uuid(),
          username: 'admin',
          passwordHash,
          passwordPlain: 'admin123',
          displayName: '管理员',
          department: '系统',
          role: 'admin',
          uid: uuid(),
        },
      });
      console.log('[Auth] 默认管理员账号已创建: admin / admin123');
    }
  }
}
