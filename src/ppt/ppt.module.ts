import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { PptController } from './ppt.controller';
import { PptService } from './ppt.service';

import {
  Presentation,
  PresentationSchema,
} from './schemas/presentation.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: Presentation.name,
        schema: PresentationSchema,
      },
    ]),
  ],

  controllers: [
    PptController,
  ],

  providers: [
    PptService,
  ],

  exports: [
    PptService,
  ],
})
export class PptModule {}