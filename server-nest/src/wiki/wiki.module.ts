import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CosModule } from '../cos/cos.module';
import { PdfModule } from '../pdf/pdf.module';
import { WikiService } from './wiki.service';
import { WikiLlmService } from './wiki-llm.service';
import { WikiSkillService } from './wiki-skill.service';
import { WikiWatchService } from './wiki-watch.service';
import { WikiScoringService } from './wiki-scoring.service';
import { WikiSearchIndexService } from './wiki-search-index.service';
import { WikiController } from './wiki.controller';
import { WikiExternalController } from './wiki-external.controller';

@Module({
  imports: [PrismaModule, CosModule, PdfModule],
  controllers: [WikiController, WikiExternalController],
  providers: [WikiService, WikiLlmService, WikiSkillService, WikiWatchService, WikiScoringService, WikiSearchIndexService],
  exports: [WikiService, WikiLlmService, WikiSkillService, WikiWatchService, WikiScoringService, WikiSearchIndexService],
})
export class WikiModule {}
