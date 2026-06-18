import {
  HydratedDocument,
  Schema as MongooseSchema,
} from 'mongoose';

import {
  Prop,
  Schema,
  SchemaFactory,
} from '@nestjs/mongoose';

export type PresentationDocument =
  HydratedDocument<Presentation>;

export enum PresentationStatus {
  QUEUED = 'queued',
  GENERATING = 'generating',
  EXPORTING = 'exporting',
  UPLOADING = 'uploading',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

@Schema({
  timestamps: true,
  collection: 'presentations',
})
export class Presentation {
  @Prop({
    required: true,
    trim: true,
  })
  topic!: string;

  @Prop({
    required: true,
    unique: true,
    index: true,
  })
  jobId!: string;

  @Prop({
    index: true,
    sparse: true,
  })
  classroomId?: string;

  @Prop({
    type: String,
    enum: Object.values(PresentationStatus),
    default: PresentationStatus.QUEUED,
    index: true,
  })
  status!: PresentationStatus;

  @Prop({
    default: 0,
    min: 0,
    max: 100,
  })
  progress!: number;

  @Prop()
  currentStep?: string;

  @Prop()
  message?: string;

  @Prop()
  classroomUrl?: string;

  @Prop()
  downloadUrl?: string;

  @Prop()
  cloudinaryPublicId?: string;

  @Prop()
  error?: string;

  @Prop({
    type: MongooseSchema.Types.Mixed,
  })
  providerResponse?: Record<string, unknown>;

  createdAt?: Date;

  updatedAt?: Date;
}

export const PresentationSchema =
  SchemaFactory.createForClass(Presentation);

PresentationSchema.index({
  createdAt: -1,
});