import { Controller, Get, Post, Delete, Param, Body, Query, UseGuards } from '@nestjs/common';
import { CosService } from './cos.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';

@Controller('api/cos')
@UseGuards(JwtAuthGuard)
export class CosController {
  constructor(private readonly cosService: CosService) {}

  @Post('presign')
  async getPresignedUrl(@CurrentUser() user: any, @Body() body: { fileName: string; space?: string; path?: string }) {
    const space = body.space || 'personal';
    const relPath = body.path ? `${body.path}/${body.fileName}` : body.fileName;
    const cosKey = this.cosService.buildCosKey(user.projectId || '', user.userId, space, relPath);
    const url = await this.cosService.getPresignedUrl(cosKey);
    return { uploadUrl: url, key: cosKey, cosUrl: this.cosService.cosUrl(cosKey) };
  }

  @Post('file')
  saveFile(@CurrentUser() user: any, @Body() body: any) {
    return this.cosService.saveFileRecord(user.userId, body);
  }

  @Get('files')
  async listFiles(@CurrentUser() user: any, @Query('space') space: string, @Query('path') dirPath: string) {
    const prefix = this.cosService.buildCosPrefix(user.projectId || '', user.userId, space || 'personal', dirPath || '');
    return { files: await this.cosService.listCosPrefix(prefix) };
  }

  @Delete('file/:id')
  deleteFile(@CurrentUser() user: any, @Param('id') id: string) {
    return this.cosService.deleteFile(user.userId, id);
  }
}
