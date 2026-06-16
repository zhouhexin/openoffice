import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as crypto from 'crypto';

@Injectable()
export class DingtalkService {
  constructor(private readonly prisma: PrismaService) {}

  private get appKey() { return process.env.DINGTALK_APP_KEY || ''; }
  private get appSecret() { return process.env.DINGTALK_APP_SECRET || ''; }

  verifyCallback(signature: string, timestamp: string, nonce: string, content: string): boolean {
    const token = process.env.DINGTALK_TOKEN || '';
    const arr = [token, timestamp, nonce, content].sort();
    const sha1 = crypto.createHash('sha1').update(arr.join('')).digest('hex');
    return sha1 === signature;
  }

  async getAccessToken(): Promise<string> {
    const cached = await this.prisma.systemSetting.findUnique({ where: { key: 'dingtalk_access_token' } });
    const expiry = await this.prisma.systemSetting.findUnique({ where: { key: 'dingtalk_token_expiry' } });

    if (cached?.value && expiry?.value && Date.now() < parseInt(expiry.value)) {
      return cached.value;
    }

    const resp = await fetch(
      `https://oapi.dingtalk.com/gettoken?appkey=${this.appKey}&appsecret=${this.appSecret}`,
    );
    const data = await resp.json() as any;
    if (data.errcode !== 0) throw new Error(`DingTalk gettoken failed: ${data.errmsg}`);

    const token = data.access_token;
    const expiresAt = Date.now() + (data.expires_in - 60) * 1000;

    await Promise.all([
      this.prisma.systemSetting.upsert({ where: { key: 'dingtalk_access_token' }, create: { key: 'dingtalk_access_token', value: token }, update: { value: token } }),
      this.prisma.systemSetting.upsert({ where: { key: 'dingtalk_token_expiry' }, create: { key: 'dingtalk_token_expiry', value: String(expiresAt) }, update: { value: String(expiresAt) } }),
    ]);

    return token;
  }

  async getUserByCode(code: string) {
    const token = await this.getAccessToken();
    const userResp = await fetch('https://oapi.dingtalk.com/user/getuserinfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query_auth_code: code }),
    });
    const userData = await userResp.json() as any;
    if (!userData.user_info) throw new Error('Failed to get DingTalk user info');

    const info = userData.user_info;
    const detailResp = await fetch(`https://oapi.dingtalk.com/user/get?access_token=${token}&userid=${info.userid}`);
    const detail = await detailResp.json() as any;

    return { openId: info.userid, unionId: info.unionid, name: info.nick, dept: detail.department };
  }

  async linkUser(userId: string, openId: string, unionId: string, dingName: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { dingtalkOpenId: openId, dingtalkUnionId: unionId },
    });
    return { ok: true };
  }

  async findUserByDingId(openId: string) {
    return this.prisma.user.findFirst({ where: { dingtalkOpenId: openId } });
  }
}
