import {
  BadGatewayException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  RequestTimeoutException,
} from '@nestjs/common';

import {
  InjectModel,
} from '@nestjs/mongoose';

import {
  Model,
} from 'mongoose';

import {
  v2 as cloudinary,
  UploadApiResponse,
} from 'cloudinary';

import {
  Presentation,
  PresentationDocument,
  PresentationStatus,
} from './schemas/presentation.schema';

type GenerateClassroomResponse = {
  success?: boolean;
  jobId?: string;
  status?: string;
  pollUrl?: string;
  pollIntervalMs?: number;
  error?: string;
};

type ClassroomStatusResponse = {
  success?: boolean;
  jobId?: string;
  status?: string;
  step?: string;
  progress?: number;
  message?: string;
  done?: boolean;
  error?: string;

  result?: {
    classroomId?: string;
    url?: string;
    scenesCount?: number;
  };
};

@Injectable()
export class PptService {
  private readonly openMaicBaseUrl =
    process.env.OPENMAIC_BASE_URL ||
    'http://localhost:3000';

  private readonly defaultPollIntervalMs = 5000;

  private readonly maxPollingAttempts = 120;

  constructor(
    @InjectModel(Presentation.name)
    private readonly presentationModel:
      Model<PresentationDocument>,
  ) {
    cloudinary.config({
      cloud_name:
        process.env.CLOUDINARY_CLOUD_NAME,

      api_key:
        process.env.CLOUDINARY_API_KEY,

      api_secret:
        process.env.CLOUDINARY_API_SECRET,
    });
  }

  async generatePpt(
    topic: string,
  ): Promise<GenerateClassroomResponse> {
    const response = await fetch(
      `${this.openMaicBaseUrl}/api/generate-classroom`,
      {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
        },

        body: JSON.stringify({
          requirement: topic,

          enableWebSearch: false,
          enableImageGeneration: false,
          enableVideoGeneration: false,
          enableTTS: false,

          agentMode: 'default',
        }),
      },
    );

    const result =
      (await response.json()) as GenerateClassroomResponse;

    if (!response.ok) {
      throw new BadGatewayException({
        success: false,
        message:
          'OpenMAIC generation request failed',
        error: result,
      });
    }

    if (!result.jobId) {
      throw new BadGatewayException({
        success: false,
        message:
          'OpenMAIC did not return a jobId',
        result,
      });
    }

    return result;
  }

  async getStatus(
    jobId: string,
  ): Promise<ClassroomStatusResponse> {
    const response = await fetch(
      `${this.openMaicBaseUrl}/api/generate-classroom/${encodeURIComponent(
        jobId,
      )}`,
    );

    const result =
      (await response.json()) as ClassroomStatusResponse;

    if (!response.ok) {
      throw new BadGatewayException({
        success: false,
        message:
          'Failed to fetch generation status',
        error: result,
      });
    }

    return result;
  }

  async getClassroom(
    classroomId: string,
  ) {
    const response = await fetch(
      `${this.openMaicBaseUrl}/api/classroom?id=${encodeURIComponent(
        classroomId,
      )}`,
    );

    const result = await response.json();

    if (response.status === 404) {
      throw new NotFoundException({
        success: false,
        message: 'Classroom not found',
        classroomId,
      });
    }

    if (!response.ok) {
      throw new BadGatewayException({
        success: false,
        message:
          'Failed to fetch classroom',
        error: result,
      });
    }

    return result;
  }

  async getDownloadUrl(
    classroomId: string,
  ) {
    const exportUrl =
      `${this.openMaicBaseUrl}/api/export-pptx/` +
      encodeURIComponent(classroomId);

    const response = await fetch(exportUrl);

    if (response.status === 404) {
      throw new NotFoundException({
        success: false,
        message:
          'Classroom or presentation not found',
        classroomId,
      });
    }

    if (!response.ok) {
      const errorText =
        await response.text();

      throw new BadGatewayException({
        success: false,
        message:
          'OpenMAIC PPTX export failed',
        statusCode: response.status,
        error: errorText,
      });
    }

    const contentType =
      response.headers.get('content-type') || '';

    /*
     * Support a future OpenMAIC endpoint that may
     * already return JSON containing a URL.
     */
    if (
      contentType.includes('application/json')
    ) {
      const result =
        (await response.json()) as {
          downloadUrl?: string;
          publicId?: string;
        };

      if (!result.downloadUrl) {
        throw new BadGatewayException({
          success: false,
          message:
            'Export endpoint returned JSON without downloadUrl',
          result,
        });
      }

      return {
        success: true,
        classroomId,
        downloadUrl: result.downloadUrl,
        publicId: result.publicId ?? null,
      };
    }

    /*
     * Current behavior:
     * OpenMAIC returns the actual PPTX binary.
     */
    const arrayBuffer =
      await response.arrayBuffer();

    const pptxBuffer =
      Buffer.from(arrayBuffer);

    if (pptxBuffer.length === 0) {
      throw new InternalServerErrorException({
        success: false,
        message:
          'Generated PPTX file is empty',
      });
    }

    const uploadResult =
      await this.uploadPptxToCloudinary(
        pptxBuffer,
        classroomId,
      );

    return {
      success: true,
      classroomId,

      downloadUrl:
        uploadResult.secure_url,

      publicId:
        uploadResult.public_id,

      bytes:
        uploadResult.bytes,

      format:
        uploadResult.format,
    };
  }

  async generateComplete(
    topic: string,
  ) {
    let presentation:
      PresentationDocument | null = null;

    try {
      /*
       * Step 1:
       * Start OpenMAIC generation.
       */
      const generation =
        await this.generatePpt(topic);

      const jobId = generation.jobId;

      if (!jobId) {
        throw new BadGatewayException(
          'OpenMAIC did not return a jobId',
        );
      }

      /*
       * Step 2:
       * Create initial MongoDB record.
       */
      presentation =
        await this.presentationModel.create({
          topic,
          jobId,

          status:
            PresentationStatus.QUEUED,

          progress: 0,

          currentStep: 'queued',

          message:
            'Presentation generation queued',

          providerResponse:
            generation as Record<
              string,
              unknown
            >,
        });

      /*
       * Step 3:
       * Poll OpenMAIC until the job finishes.
       */
      const completedStatus =
        await this.pollUntilComplete(
          jobId,
          presentation._id.toString(),
          generation.pollIntervalMs,
        );

      const classroomId =
        completedStatus.result?.classroomId;

      if (!classroomId) {
        throw new BadGatewayException({
          success: false,
          message:
            'Generation completed without classroomId',
          status: completedStatus,
        });
      }

      const classroomUrl =
        completedStatus.result?.url ||
        `${this.openMaicBaseUrl}/classroom/${classroomId}`;

      /*
       * Step 4:
       * Mark export stage.
       */
      await this.presentationModel.findByIdAndUpdate(
        presentation._id,
        {
          classroomId,
          classroomUrl,

          status:
            PresentationStatus.EXPORTING,

          progress: 95,

          currentStep: 'exporting',

          message:
            'Exporting presentation to PPTX',
        },
      );

      /*
       * Step 5:
       * Export and upload to Cloudinary.
       */
      const download =
        await this.getDownloadUrl(
          classroomId,
        );

      /*
       * Step 6:
       * Save final Cloudinary URL.
       */
      const completedPresentation =
        await this.presentationModel.findByIdAndUpdate(
          presentation._id,
          {
            classroomId,
            classroomUrl,

            status:
              PresentationStatus.COMPLETED,

            progress: 100,

            currentStep: 'completed',

            message:
              'Presentation generated successfully',

            downloadUrl:
              download.downloadUrl,

            cloudinaryPublicId:
              download.publicId,

            error: null,
          },
          {
            new: true,
          },
        );

      return {
        success: true,

        presentationId:
          completedPresentation?._id,

        jobId,

        classroomId,

        status:
          PresentationStatus.COMPLETED,

        progress: 100,

        classroomUrl,

        downloadUrl:
          download.downloadUrl,

        publicId:
          download.publicId,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Unknown presentation generation error';

      if (presentation) {
        await this.presentationModel.findByIdAndUpdate(
          presentation._id,
          {
            status:
              PresentationStatus.FAILED,

            currentStep: 'failed',

            message:
              'Presentation generation failed',

            error: errorMessage,
          },
        );
      }

      throw error;
    }
  }

  async findAllPresentations() {
    return this.presentationModel
      .find()
      .sort({
        createdAt: -1,
      })
      .lean()
      .exec();
  }

  async findPresentationById(
    id: string,
  ) {
    const presentation =
      await this.presentationModel
        .findById(id)
        .lean()
        .exec();

    if (!presentation) {
      throw new NotFoundException({
        success: false,
        message:
          'Presentation record not found',
        id,
      });
    }

    return presentation;
  }

  async findPresentationByJobId(
    jobId: string,
  ) {
    const presentation =
      await this.presentationModel
        .findOne({
          jobId,
        })
        .lean()
        .exec();

    if (!presentation) {
      throw new NotFoundException({
        success: false,
        message:
          'Presentation record not found',
        jobId,
      });
    }

    return presentation;
  }

  async deletePresentation(
    id: string,
  ) {
    const presentation =
      await this.presentationModel
        .findByIdAndDelete(id)
        .lean()
        .exec();

    if (!presentation) {
      throw new NotFoundException({
        success: false,
        message:
          'Presentation record not found',
        id,
      });
    }

    /*
     * Optional:
     * Delete the Cloudinary file too.
     */
    if (
      presentation.cloudinaryPublicId
    ) {
      await cloudinary.uploader.destroy(
        presentation.cloudinaryPublicId,
        {
          resource_type: 'raw',
          invalidate: true,
        },
      );
    }

    return {
      success: true,
      message:
        'Presentation deleted successfully',
      id,
    };
  }

  private async pollUntilComplete(
    jobId: string,
    presentationId: string,
    requestedIntervalMs?: number,
  ): Promise<ClassroomStatusResponse> {
    const pollIntervalMs =
      requestedIntervalMs &&
      requestedIntervalMs >= 1000
        ? requestedIntervalMs
        : this.defaultPollIntervalMs;

    for (
      let attempt = 1;
      attempt <= this.maxPollingAttempts;
      attempt += 1
    ) {
      const status =
        await this.getStatus(jobId);

      await this.presentationModel.findByIdAndUpdate(
        presentationId,
        {
          status:
            PresentationStatus.GENERATING,

          progress:
            status.progress ?? 0,

          currentStep:
            status.step ??
            status.status ??
            'generating',

          message:
            status.message ??
            'Generating presentation',

          providerResponse:
            status as Record<
              string,
              unknown
            >,
        },
      );

      if (
        status.status === 'failed' ||
        status.step === 'failed'
      ) {
        throw new BadGatewayException({
          success: false,
          message:
            'OpenMAIC classroom generation failed',
          error:
            status.error ||
            status.message ||
            'Unknown provider error',
          jobId,
        });
      }

      if (
        status.done === true &&
        status.status === 'succeeded'
      ) {
        return status;
      }

      await this.sleep(
        pollIntervalMs,
      );
    }

    throw new RequestTimeoutException({
      success: false,
      message:
        'Presentation generation timed out',
      jobId,
      maxAttempts:
        this.maxPollingAttempts,
    });
  }

  private uploadPptxToCloudinary(
  buffer: Buffer,
  classroomId: string,
): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const baseFileName = `presentation-${classroomId}`;

    const uploadStream = cloudinary.uploader.upload_stream(
      {
        resource_type: 'raw',

        folder: 'openmaic-presentations',

        // Do not include the extension here.
        public_id: baseFileName,

        // This makes Cloudinary generate a .pptx delivery URL.
        format: 'pptx',

        filename_override: `${baseFileName}.pptx`,

        overwrite: true,
        invalidate: true,
      },
      (error, result) => {
        if (error) {
          reject(
            new InternalServerErrorException({
              success: false,
              message: 'Cloudinary upload failed',
              error: error.message,
            }),
          );
          return;
        }

        if (!result?.secure_url) {
          reject(
            new InternalServerErrorException({
              success: false,
              message: 'Cloudinary did not return a secure URL',
            }),
          );
          return;
        }

        console.log('Cloudinary result:', {
          publicId: result.public_id,
          secureUrl: result.secure_url,
          format: result.format,
        });

        resolve(result);
      },
    );

    uploadStream.end(buffer);
  });
}

  private sleep(
    milliseconds: number,
  ): Promise<void> {
    return new Promise(
      (resolve) => {
        setTimeout(
          resolve,
          milliseconds,
        );
      },
    );
  }
}