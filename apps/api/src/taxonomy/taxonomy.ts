import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators.js';
import type { Tag } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const CATEGORIES = [
  'activity',
  'culture_heritage',
  'faith',
  'language',
  'identity',
  'life_stage',
  'inclusion',
  'practice',
] as const;

export class TagDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ enum: CATEGORIES }) category!: (typeof CATEGORIES)[number];
  @ApiPropertyOptional({ type: String, nullable: true }) parentSlug!: string | null;
  @ApiProperty({ description: 'Culture, faith, identity and language (ADR 0008).' })
  isSensitive!: boolean;
}

export class CityDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty() timezone!: string;
}

export function toTagDto(tag: Tag & { parent?: { slug: string } | null }): TagDto {
  const label = (tag.labelI18n as Record<string, string>).en ?? tag.slug;
  return {
    id: tag.id,
    slug: tag.slug,
    label,
    category: tag.category,
    parentSlug: tag.parent?.slug ?? null,
    isSensitive: tag.isSensitive,
  };
}

@Injectable()
export class TaxonomyService {
  constructor(private readonly prisma: PrismaService) {}

  async tags(): Promise<TagDto[]> {
    const rows = await this.prisma.tag.findMany({
      where: { status: 'active' },
      include: { parent: { select: { slug: true } } },
      orderBy: { sortOrder: 'asc' },
    });
    return rows.map(toTagDto);
  }

  /** The launch city. Multi-city arrives when a second city does. */
  async defaultCity() {
    return this.prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } });
  }
}

@ApiTags('taxonomy')
@Controller('v1')
export class TaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get('tags')
  @Public()
  @ApiOkResponse({ type: [TagDto] })
  tags(): Promise<TagDto[]> {
    return this.taxonomy.tags();
  }

  @Get('cities')
  @Public()
  @ApiOkResponse({ type: [CityDto] })
  async cities(): Promise<CityDto[]> {
    const c = await this.taxonomy.defaultCity();
    return [{ id: c.id, slug: c.slug, name: c.name, timezone: c.timezone }];
  }
}

@Module({
  controllers: [TaxonomyController],
  providers: [TaxonomyService],
  exports: [TaxonomyService],
})
export class TaxonomyModule {}
