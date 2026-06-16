import { Module } from '@nestjs/common';
import { FilesService } from './files.service';
import { FilesController } from './files.controller';
import { FilesLegacyController } from './files-legacy.controller';
import { ExternalFilesController } from './external-files.controller';
import { MulterModule } from '@nestjs/platform-express';
import { CosModule } from '../cos/cos.module';
import { PdfModule } from '../pdf/pdf.module';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

const uploadTmp = path.join(os.tmpdir(), 'openoffice-uploads');
fs.mkdirSync(uploadTmp, { recursive: true });

@Module({
  imports: [
    MulterModule.register({ dest: uploadTmp }),
    CosModule,
    PdfModule,
  ],
  controllers: [FilesController, FilesLegacyController, ExternalFilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
