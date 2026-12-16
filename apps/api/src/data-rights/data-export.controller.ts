import { Body, Controller, Delete, Get, HttpCode, Module, Post, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { LimitPerHour } from '../auth/throttle.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { ENV, type Env } from '../config/env.js';
import type { User } from '../generated/prisma/client.js';
import { DataExportService, type DataExportState } from './data-export.service.js';
import { createExportStorage, EXPORT_STORAGE } from './export-storage.js';

class DataExportDto {
  @ApiProperty({ enum: ['queued', 'building', 'ready', 'failed', 'expired'] })
  status!: 'queued' | 'building' | 'ready' | 'failed' | 'expired';
  @ApiProperty() includeAddresses!: boolean;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) readyAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiresAt!: string | null;
  @ApiProperty({ type: Number, nullable: true }) jsonBytes!: number | null;
  @ApiProperty({ type: Number, nullable: true }) htmlBytes!: number | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    nullable: true,
    description: 'Numbers for the screen (events, people, notifications), never content.',
  })
  counts!: Record<string, number> | null;
}

class DataExportContentsDto {
  @ApiProperty({ type: [String], description: "Headings of the file's sections, in order." })
  sections!: string[];
  @ApiProperty({
    type: [String],
    description: 'What the file leaves out, in the same sentences the file uses.',
  })
  notIncluded!: string[];
}

class DataExportStateDto implements DataExportState {
  @ApiProperty() available!: boolean;
  @ApiProperty({
    type: String,
    enum: ['feature_unavailable', 'export_retention_unset'],
    nullable: true,
    description: 'Why the feature is off: no exports bucket, or no retention chosen yet.',
  })
  unavailableReason!: 'feature_unavailable' | 'export_retention_unset' | null;
  @ApiProperty({ description: '0 when private places are not available; hides the tick box.' })
  privateAddressCount!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) nextAllowedAt!: string | null;
  @ApiProperty({ type: DataExportDto, nullable: true }) export!: DataExportDto | null;
  @ApiProperty({ type: DataExportContentsDto }) contents!: DataExportContentsDto;
}

class RequestExportBody {
  @ApiPropertyOptional({ description: 'Include the street addresses of private events you host.' })
  includeAddresses?: boolean;
}

class DownloadBody {
  @ApiProperty({ enum: ['json', 'html'] }) format!: 'json' | 'html';
}

class DownloadLinkDto {
  @ApiProperty({ description: 'Works for 60 seconds. Never logged or emailed.' }) url!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

/** Screen 9.10 (ADR 0051). Signed in, active accounts only (AuthGuard); own copy only. */
@ApiTags('me')
@ApiBearerAuth()
@Controller('v1/me/data-export')
export class DataExportController {
  constructor(private readonly exports: DataExportService) {}

  @Get()
  @ApiOkResponse({ type: DataExportStateDto })
  state(@CurrentUser() user: User): Promise<DataExportStateDto> {
    return this.exports.state(user);
  }

  @Post()
  @HttpCode(202)
  @LimitPerHour(5)
  @ApiResponse({ status: 202, type: DataExportStateDto, description: 'A new copy is queued.' })
  @ApiResponse({
    status: 200,
    type: DataExportStateDto,
    description: 'One was already being made.',
  })
  @ApiResponse({ status: 429, description: '`export_too_soon`' })
  @ApiResponse({ status: 503, description: '`feature_unavailable` or `export_retention_unset`' })
  async request(
    @CurrentUser() user: User,
    @Body(new ZodBody(z.object({ includeAddresses: z.boolean().optional() }).strict()))
    body: RequestExportBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DataExportStateDto> {
    const { created, state } = await this.exports.request(user, body.includeAddresses ?? false);
    if (!created) res.status(200);
    return state;
  }

  @Post('download')
  @HttpCode(200)
  @LimitPerHour(20)
  @ApiOkResponse({ type: DownloadLinkDto })
  @ApiResponse({ status: 409, description: '`export_not_ready`' })
  @ApiResponse({ status: 410, description: '`export_expired`' })
  download(
    @CurrentUser() user: User,
    @Body(new ZodBody(z.object({ format: z.enum(['json', 'html']) }).strict())) body: DownloadBody,
  ): Promise<DownloadLinkDto> {
    return this.exports.download(user, body.format);
  }

  @Delete()
  @HttpCode(204)
  @ApiResponse({ status: 409, description: '`export_not_ready` while a copy is being made' })
  async remove(@CurrentUser() user: User): Promise<void> {
    await this.exports.remove(user);
  }
}

@Module({
  controllers: [DataExportController],
  providers: [
    DataExportService,
    { provide: EXPORT_STORAGE, inject: [ENV], useFactory: (env: Env) => createExportStorage(env) },
  ],
})
export class DataRightsModule {}
