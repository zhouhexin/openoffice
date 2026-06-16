import { Module } from '@nestjs/common';
import { DingtalkService } from './dingtalk.service';
import { DingtalkController } from './dingtalk.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [DingtalkController],
  providers: [DingtalkService],
  exports: [DingtalkService],
})
export class DingtalkModule {}
