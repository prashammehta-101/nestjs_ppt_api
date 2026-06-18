import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
} from '@nestjs/common';

import { PptService } from './ppt.service';

import {
  GenerateCompleteDto,
} from './dto/generate-complete.dto';

@Controller('ppt')
export class PptController {
  constructor(
    private readonly pptService:
      PptService,
  ) {}

  /*
   * Existing basic generation route.
   */
  @Post('generate')
  generatePpt(
    @Body()
    body: {
      topic?: string;
      requirement?: string;
    },
  ) {
    const topic =
      body.topic ??
      body.requirement ??
      '';

    return this.pptService.generatePpt(
      topic,
    );
  }

  /*
   * New complete workflow:
   * generate → poll → export → upload → save.
   */
  @Post('generate-complete')
  generateComplete(
    @Body()
    body: GenerateCompleteDto,
  ) {
    return this.pptService.generateComplete(
      body.topic,
    );
  }

  @Get('status/:jobId')
  getStatus(
    @Param('jobId')
    jobId: string,
  ) {
    return this.pptService.getStatus(
      jobId,
    );
  }

  @Get('classroom/:id')
  getClassroom(
    @Param('id')
    classroomId: string,
  ) {
    return this.pptService.getClassroom(
      classroomId,
    );
  }

  @Get('download/:id')
  getDownloadUrl(
    @Param('id')
    classroomId: string,
  ) {
    return this.pptService.getDownloadUrl(
      classroomId,
    );
  }

  /*
   * MongoDB presentation history.
   */
  @Get()
  findAllPresentations() {
    return this.pptService
      .findAllPresentations();
  }

  @Get('record/:id')
  findPresentationById(
    @Param('id')
    id: string,
  ) {
    return this.pptService
      .findPresentationById(id);
  }

  @Get('job/:jobId')
  findPresentationByJobId(
    @Param('jobId')
    jobId: string,
  ) {
    return this.pptService
      .findPresentationByJobId(
        jobId,
      );
  }

  @Delete('record/:id')
  deletePresentation(
    @Param('id')
    id: string,
  ) {
    return this.pptService
      .deletePresentation(id);
  }
}