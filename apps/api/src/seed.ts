// Idempotent seed. Reference data (city, tags) in every environment; sample
// venues only with --dev. Run with `pnpm --filter @outpost/api db:seed [--dev]`.
import './load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { v7 as uuidv7 } from 'uuid';
import { PrismaClient } from './generated/prisma/client.js';
import { databaseUrlFromEnv } from './config/env.js';
import { CALGARY, DEV_VENUES } from './seed/calgary.js';
import { SENSITIVE_CATEGORIES, TAGS } from './seed/taxonomy.js';

// Database settings only: the seed runs on the migrate task, which has no app config.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrlFromEnv() }),
});
const dev = process.argv.includes('--dev');

async function seedCity() {
  const city = await prisma.city.upsert({
    where: { slug: CALGARY.slug },
    update: { name: CALGARY.name, timezone: CALGARY.timezone },
    create: {
      slug: CALGARY.slug,
      name: CALGARY.name,
      province: CALGARY.province,
      country: CALGARY.country,
      timezone: CALGARY.timezone,
    },
  });
  await prisma.$executeRaw`
    UPDATE cities SET centre = ST_SetSRID(ST_MakePoint(${CALGARY.centre.lng}, ${CALGARY.centre.lat}), 4326)::geography
    WHERE id = ${city.id}::uuid`;
  return city;
}

async function seedTags() {
  // Parents first, so children can point at them.
  const ordered = [...TAGS.filter((t) => !t.parent), ...TAGS.filter((t) => t.parent)];
  const ids = new Map<string, string>();
  for (const [i, tag] of ordered.entries()) {
    const data = {
      category: tag.category,
      labelI18n: { en: tag.en },
      isSensitive: SENSITIVE_CATEGORIES.includes(tag.category),
      parentId: tag.parent ? ids.get(tag.parent) : null,
      sortOrder: i,
    };
    const row = await prisma.tag.upsert({
      where: { slug: tag.slug },
      update: data,
      create: { slug: tag.slug, ...data },
    });
    ids.set(tag.slug, row.id);
  }
  return ids.size;
}

async function seedDevVenues(cityId: string) {
  for (const v of DEV_VENUES) {
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, is_public_place, google_place_id)
      VALUES (${uuidv7()}::uuid, ${v.name}, ${v.address}, ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(${v.lng}, ${v.lat}), 4326)::geography, true,
              ${`dev:${v.name}`})
      ON CONFLICT (google_place_id) DO UPDATE
        SET address = EXCLUDED.address, location = EXCLUDED.location`;
  }
  return DEV_VENUES.length;
}

const city = await seedCity();
const tagCount = await seedTags();
const venueCount = dev ? await seedDevVenues(city.id) : 0;
console.warn(`Seeded ${city.name}, ${tagCount} tags${dev ? `, ${venueCount} sample venues` : ''}.`);
await prisma.$disconnect();
