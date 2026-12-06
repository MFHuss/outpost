-- Private places (ADR 0019): an event can be held at the host's own address.
-- The street address is encrypted by the application; only an area name and a
-- point rounded to about 1 km are readable here.

-- AlterTable
ALTER TABLE "events" ALTER COLUMN "venue_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "event_private_places" (
    "event_id" UUID NOT NULL,
    "address_enc" TEXT NOT NULL,
    "area_name" VARCHAR(80) NOT NULL,
    "area_lat" DOUBLE PRECISION NOT NULL,
    "area_lng" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_private_places_pkey" PRIMARY KEY ("event_id")
);

-- AddForeignKey
ALTER TABLE "event_private_places" ADD CONSTRAINT "event_private_places_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
