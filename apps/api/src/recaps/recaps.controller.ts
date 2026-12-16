import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { LimitPerHour } from '../auth/throttle.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { EventDetailDto } from '../events/dto.js';
import type { User } from '../generated/prisma/client.js';
import { RecapsService } from './recaps.service.js';
import {
  AddRecapBody,
  CommunityRecapsDto,
  MyRecapsDto,
  PhotosSwitchBody,
  RECAP_AUDIENCES,
  RecapDto,
  RecapGalleryDto,
  TakeDownResultDto,
} from './recaps.dto.js';

const cursorQuery = new ZodBody(z.string().max(200).optional());

/**
 * The routes that return photo links: signed, short-lived and per viewer, so no
 * browser or proxy keeps them.
 */
const NO_STORE = ['Cache-Control', 'private, no-store'] as const;

/** Event recap photos (screen 4.14, ADR 0050). Every route needs an active account. */
@ApiTags('recaps')
@ApiBearerAuth()
@Controller('v1')
export class RecapsController {
  constructor(private readonly recaps: RecapsService) {}

  @Get('events/:id/recaps')
  @Header(...NO_STORE)
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiOkResponse({ type: RecapGalleryDto })
  gallery(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('cursor', cursorQuery) cursor?: string,
  ): Promise<RecapGalleryDto> {
    return this.recaps.gallery(user, id, cursor);
  }

  @LimitPerHour(30)
  @Post('events/:id/recaps')
  @Header(...NO_STORE)
  @ApiCreatedResponse({ type: RecapDto })
  add(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(
      new ZodBody(z.object({ mediaId: z.uuid(), audience: z.enum(RECAP_AUDIENCES).optional() })),
    )
    body: AddRecapBody,
  ): Promise<RecapDto> {
    return this.recaps.add(user, id, body);
  }

  @Delete('recaps/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.recaps.remove(user, id);
  }

  @LimitPerHour(30)
  @Post('recaps/:id/take-me-out')
  @HttpCode(200)
  @ApiOkResponse({ type: TakeDownResultDto })
  takeMeOut(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TakeDownResultDto> {
    return this.recaps.takeMeOut(user, id);
  }

  @Get('me/recaps')
  @Header(...NO_STORE)
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiOkResponse({ type: MyRecapsDto })
  mine(
    @CurrentUser() user: User,
    @Query('cursor', cursorQuery) cursor?: string,
  ): Promise<MyRecapsDto> {
    return this.recaps.mine(user, cursor);
  }

  @Put('events/:id/photos')
  @ApiOkResponse({ type: EventDetailDto })
  setPhotos(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(z.object({ allowed: z.boolean() }))) body: PhotosSwitchBody,
  ): Promise<EventDetailDto> {
    return this.recaps.setPhotos(user, id, body.allowed);
  }

  @Get('communities/:slug/recaps')
  @Header(...NO_STORE)
  @ApiOkResponse({ type: CommunityRecapsDto })
  community(
    @CurrentUser() user: User,
    @Param('slug', new ZodBody(z.string().min(1).max(80))) slug: string,
  ): Promise<CommunityRecapsDto> {
    return this.recaps.community(user, slug);
  }
}
