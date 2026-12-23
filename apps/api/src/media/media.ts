import { LimitPerHour } from '../auth/throttle.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Get,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { ENV, type Env } from '../config/env.js';
import type { Media, MediaPurpose, User } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import {
  ALLOWED_IMAGE_TYPES,
  extensionFor,
  MAX_UPLOAD_BYTES,
  MEDIA_STORAGE,
  MediaStorage,
  uploadKey,
} from './storage.js';
import { v7 as uuidv7 } from 'uuid';
import { MediaPurgeQueue } from './purge.js';
import { TOO_MANY_PIXELS } from './image-bytes.js';

const PURPOSES = ['avatar', 'event_cover', 'community_cover', 'recap'] as const;

/**
 * Upload tickets a person may hold open at once (T11, API-7): each is a row and
 * a presigned URL, and each finished upload is a paid moderation call.
 */
export const OPEN_UPLOADS_MAX = 10;

const createUploadSchema = z.object({
  purpose: z.enum(PURPOSES),
  contentType: z.enum(ALLOWED_IMAGE_TYPES, 'errors.media.type'),
  byteSize: z.number().int().min(1).max(MAX_UPLOAD_BYTES, 'errors.media.tooBig'),
});

class CreateUploadDto {
  @ApiProperty({ enum: PURPOSES }) purpose!: (typeof PURPOSES)[number];
  @ApiProperty({ enum: ALLOWED_IMAGE_TYPES }) contentType!: (typeof ALLOWED_IMAGE_TYPES)[number];
  @ApiProperty({ maximum: MAX_UPLOAD_BYTES }) byteSize!: number;
}

class UploadTicketDto {
  @ApiProperty({ format: 'uuid' }) mediaId!: string;
  @ApiProperty({ description: 'PUT the file here within 10 minutes, with the same Content-Type.' })
  uploadUrl!: string;
}

export class MediaDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['awaiting_upload', 'pending', 'approved', 'rejected'] })
  status!: 'awaiting_upload' | 'pending' | 'approved' | 'rejected';
  @ApiProperty({ type: String, nullable: true, description: 'Set once approved.' })
  url!: string | null;
  @ApiProperty({
    type: String,
    enum: [TOO_MANY_PIXELS],
    nullable: true,
    description:
      'Why a rejected photo was refused, when the person can fix it: too_many_pixels means over about 67 million pixels (a 50-megapixel photo fits), over 10,000 pixels on a side, an interlaced or progressive file too big to check, or a file over the upload limit once redrawn. Null otherwise.',
  })
  rejection!: typeof TOO_MANY_PIXELS | null;
}

/** Public URL for approved media; nothing for anything still being checked. */
@Injectable()
export class MediaUrls {
  constructor(@Inject(ENV) private readonly env: Env) {}

  url(media: Pick<Media, 'id' | 'mime' | 'moderationStatus'> | null | undefined): string | null {
    if (!media || media.moderationStatus !== 'approved') return null;
    return `${this.env.MEDIA_PUBLIC_BASE_URL.replace(/\/$/, '')}/${media.id}.${extensionFor(media.mime)}`;
  }

  dto(media: Media): MediaDto {
    // A recap photo has no public address: it is read through a signed link that
    // the recap routes give only to people allowed to see it (ADR 0050).
    const url = media.purpose === 'recap' ? null : this.url(media);
    // Only a reason the person can act on; moderation labels stay with staff.
    const labels = media.moderationLabels as { name?: string }[] | null;
    const rejection =
      media.moderationStatus === 'rejected' &&
      Array.isArray(labels) &&
      labels.some((l) => l?.name === TOO_MANY_PIXELS)
        ? TOO_MANY_PIXELS
        : null;
    return { id: media.id, status: media.moderationStatus, url, rejection };
  }
}

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly urls: MediaUrls,
  ) {}

  async createUpload(
    user: User,
    input: z.infer<typeof createUploadSchema>,
  ): Promise<UploadTicketDto> {
    const open = await this.prisma.media.count({
      where: { ownerId: user.id, moderationStatus: 'awaiting_upload' },
    });
    if (open >= OPEN_UPLOADS_MAX) {
      throw new HttpException({ code: 'too_many_open_uploads' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    // One insert with the final key; an empty key against the unique column
    // could collide between two requests (WRK-16).
    const id = uuidv7();
    const media = await this.prisma.media.create({
      data: {
        id,
        ownerId: user.id,
        purpose: input.purpose,
        mime: input.contentType,
        byteSize: input.byteSize,
        s3Key: uploadKey(id),
      },
    });
    return {
      mediaId: media.id,
      uploadUrl: await this.storage.presignUpload(media.id, input.contentType, input.byteSize),
    };
  }

  /** The browser finished its PUT: check it, then queue moderation. */
  async complete(user: User, id: string): Promise<MediaDto> {
    const media = await this.prisma.media.findUnique({ where: { id } });
    if (!media || media.ownerId !== user.id)
      throw new NotFoundException({ code: 'media_not_found' });
    if (media.moderationStatus !== 'awaiting_upload') return this.urls.dto(media);
    const size = await this.storage.uploadedSize(id);
    if (size === null) throw new ConflictException({ code: 'upload_missing' });
    if (size > MAX_UPLOAD_BYTES) {
      await this.storage.discardUpload(id);
      throw new BadRequestException({ code: 'upload_too_big' });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      // Two calls at once queue one check (B095).
      const { count } = await tx.media.updateMany({
        where: { id, moderationStatus: 'awaiting_upload' },
        data: { moderationStatus: 'pending', byteSize: size },
      });
      if (count === 1) {
        await this.outbox.add(
          tx,
          'platform.media_moderate',
          { type: 'media', id },
          { mediaId: id },
        );
      }
      return tx.media.findUniqueOrThrow({ where: { id } });
    });
    return this.urls.dto(updated);
  }

  async get(user: User, id: string): Promise<MediaDto> {
    const media = await this.prisma.media.findUnique({ where: { id } });
    if (!media || media.ownerId !== user.id)
      throw new NotFoundException({ code: 'media_not_found' });
    return this.urls.dto(media);
  }

  /**
   * For attaching to a profile, event or community: theirs, the right kind, uploaded.
   * Call it inside the transaction that saves the reference: the photo's row is
   * locked (FOR SHARE) until that commits, so `MediaPurgeQueue.purgeIfUnused`
   * leaves it alone, and a photo purged a moment before is read as gone here.
   */
  async assertAttachable(
    client: Tx | PrismaService,
    userId: string,
    mediaId: string,
    purpose: MediaPurpose,
  ): Promise<void> {
    await client.$queryRaw`SELECT id FROM media WHERE id = ${mediaId}::uuid FOR SHARE`;
    const media = await client.media.findUnique({ where: { id: mediaId } });
    if (
      !media ||
      media.ownerId !== userId ||
      media.purpose !== purpose ||
      !['pending', 'approved'].includes(media.moderationStatus)
    ) {
      throw new BadRequestException({ code: 'media_not_attachable' });
    }
  }
}

@ApiTags('media')
@ApiBearerAuth()
@Controller('v1/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Step 1 of an upload: get a URL to PUT the image to. */
  @LimitPerHour(30)
  @Post()
  @ApiOkResponse({ type: UploadTicketDto })
  create(
    @CurrentUser() user: User,
    @Body(new ZodBody(createUploadSchema)) body: CreateUploadDto,
  ): Promise<UploadTicketDto> {
    return this.media.createUpload(user, body);
  }

  /** Step 2: the PUT is done. Moderation runs in the worker; poll GET until approved. */
  @Post(':id/complete')
  @HttpCode(200)
  @ApiOkResponse({ type: MediaDto })
  complete(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string): Promise<MediaDto> {
    return this.media.complete(user, id);
  }

  @Get(':id')
  @HttpCode(200)
  @ApiOkResponse({ type: MediaDto })
  status(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string): Promise<MediaDto> {
    return this.media.get(user, id);
  }
}

@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    MediaUrls,
    MediaPurgeQueue,
    { provide: MEDIA_STORAGE, inject: [ENV], useFactory: (env: Env) => new MediaStorage(env) },
  ],
  exports: [MediaService, MediaUrls, MediaPurgeQueue, MEDIA_STORAGE],
})
export class MediaModule {}
