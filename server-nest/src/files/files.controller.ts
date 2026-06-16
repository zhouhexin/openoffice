import { Controller, Get, Post, Delete, Patch, Param, Body, Query, Res, UseGuards, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { FilesService } from './files.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/user.decorator';
import { Response } from 'express';
import * as fs from 'fs';

@Controller('api/local-files')
@UseGuards(JwtAuthGuard)
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Get()
  list(@CurrentUser() user: any, @Query('parentId') parentId: string) {
    return this.filesService.listFiles(user.userId, parentId || '');
  }

  @Post('folder')
  createFolder(@CurrentUser() user: any, @Body() body: { name: string; parentId?: string }) {
    return this.filesService.createFolder(user.userId, body.name, body.parentId || '');
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @CurrentUser() user: any,
    @UploadedFile() file: Express.Multer.File,
    @Body('parentId') parentId: string,
  ) {
    return this.filesService.saveUploadedFile(
      user.userId, parentId || '', file.originalname, file.path, file.size,
    );
  }

  @Get(':id/content')
  async getContent(@CurrentUser() user: any, @Param('id') id: string, @Res() res: Response) {
    const result = await this.filesService.parseFileContent(user.userId, id);
    if (!result) return res.status(404).json({ error: '文件不存在或不可解析' });
    return res.json(result);
  }

  @Get(':id/download')
  async download(@CurrentUser() user: any, @Param('id') id: string, @Res() res: Response) {
    const f = await this.filesService.getFile(user.userId, id);
    if (!f) return res.status(404).json({ error: '文件不存在' });

    const fileMeta = await this.filesService.getFileRecord(user.userId, id);
    if (!fileMeta?.filePath) return res.status(404).json({ error: '文件不存在' });

    const diskPath = this.filesService.getFilePath(fileMeta.filePath);
    if (!diskPath) return res.status(404).json({ error: '文件不存在' });

    res.download(diskPath, f.name);
  }

  @Patch(':id/rename')
  rename(@CurrentUser() user: any, @Param('id') id: string, @Body('name') name: string) {
    return this.filesService.renameItem(user.userId, id, name);
  }

  @Patch(':id/move')
  move(@CurrentUser() user: any, @Param('id') id: string, @Body('parentId') parentId: string) {
    return this.filesService.moveItem(user.userId, id, parentId);
  }

  @Delete(':id')
  delete(@CurrentUser() user: any, @Param('id') id: string) {
    return this.filesService.deleteItem(user.userId, id);
  }
}
