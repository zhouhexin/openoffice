import { Module } from '@nestjs/common';
import { PdfController } from './pdf.controller';
import { PdfExtractService } from './pdf-extract.service';

@Module({
  controllers: [PdfController],
  providers: [PdfExtractService],
  exports: [PdfExtractService],
})
export class PdfModule {}
