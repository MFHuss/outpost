import { LimitPerMinute } from '../auth/throttle.js';
import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { ENV, type Env } from '../config/env.js';
import type { User } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TaxonomyModule, TaxonomyService } from '../taxonomy/taxonomy.js';
import {
  CachedPlacesProvider,
  DatabasePlacesProvider,
  GooglePlacesProvider,
  PLACES_PROVIDER,
  type PlacesProvider,
} from './places.js';

export class PlaceCandidateDto {
  @ApiProperty() placeId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() address!: string;
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
}

export class VenueDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() address!: string;
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
}

class PickVenueDto {
  @ApiProperty() placeId!: string;
}

@Injectable()
export class VenuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly taxonomy: TaxonomyService,
    @Inject(PLACES_PROVIDER) private readonly places: PlacesProvider,
  ) {}

  async search(q: string): Promise<PlaceCandidateDto[]> {
    if (q.trim().length < 2) return [];
    const city = await this.taxonomy.defaultCity();
    const [centre] = await this.prisma.$queryRaw<{ lat: number; lng: number }[]>`
      SELECT ST_Y(centre::geometry) AS lat, ST_X(centre::geometry) AS lng FROM cities WHERE id = ${city.id}::uuid`;
    return this.places.search(q.trim(), centre ?? { lat: 51.0447, lng: -114.0719 });
  }

  /** Stores the picked place as a venue (or returns the one already stored). */
  async pick(placeId: string, user: User): Promise<VenueDto> {
    const existing = await this.byPlaceId(placeId);
    if (existing) return existing;
    const place = await this.places.details(placeId);
    if (!place) throw new NotFoundException({ code: 'place_not_found' });
    const city = await this.taxonomy.defaultCity();
    await this.prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id, is_public_place, created_by)
      VALUES (${uuidv7()}::uuid, ${place.name}, ${place.address}, ${city.id}::uuid,
              ST_SetSRID(ST_MakePoint(${place.lng}, ${place.lat}), 4326)::geography,
              ${place.placeId}, true, ${user.id}::uuid)
      ON CONFLICT (google_place_id) DO NOTHING`;
    // Google can answer with a newer id for the same place (WRK-16): look up by
    // the id it gave back.
    const venue = (await this.byPlaceId(place.placeId)) ?? (await this.byPlaceId(placeId));
    if (!venue) throw new NotFoundException({ code: 'place_not_found' });
    return venue;
  }

  private async byPlaceId(placeId: string): Promise<VenueDto | null> {
    const rows = await this.prisma.$queryRaw<VenueDto[]>`
      SELECT id, name, address, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM venues WHERE google_place_id = ${placeId}`;
    return rows[0] ?? null;
  }

  async byId(id: string): Promise<VenueDto | null> {
    const rows = await this.prisma.$queryRaw<VenueDto[]>`
      SELECT id, name, address, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM venues WHERE id = ${id}::uuid`;
    return rows[0] ?? null;
  }
}

@ApiTags('venues')
@ApiBearerAuth()
@Controller('v1/venues')
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  /** Screen 5.2 venue search. */
  @LimitPerMinute(30)
  @Get('search')
  @ApiQuery({ name: 'q', required: true, type: String })
  @ApiOkResponse({ type: [PlaceCandidateDto] })
  search(
    @Query(
      'q',
      new ZodBody(
        z
          .string()
          .default('')
          .transform((s) => s.slice(0, 100)),
      ),
    )
    q: string,
  ): Promise<PlaceCandidateDto[]> {
    // A repeated ?q= arrives as an array; it is a 400 now, not a 500 (T19, WRK-16).
    return this.venues.search(q);
  }

  @LimitPerMinute(20)
  @Post()
  @ApiOkResponse({ type: VenueDto })
  pick(
    @CurrentUser() user: User,
    @Body(new ZodBody(z.object({ placeId: z.string().min(1).max(300) }))) body: PickVenueDto,
  ): Promise<VenueDto> {
    return this.venues.pick(body.placeId, user);
  }
}

@Module({
  imports: [TaxonomyModule],
  controllers: [VenuesController],
  providers: [
    VenuesService,
    {
      provide: PLACES_PROVIDER,
      inject: [ENV, PrismaService],
      useFactory: (env: Env, prisma: PrismaService): PlacesProvider =>
        env.GOOGLE_MAPS_API_KEY
          ? new CachedPlacesProvider(new GooglePlacesProvider(env.GOOGLE_MAPS_API_KEY))
          : new DatabasePlacesProvider(prisma),
    },
  ],
  exports: [VenuesService],
})
export class VenuesModule {}
