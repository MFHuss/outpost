import { Injectable } from '@nestjs/common';
import { addLocalDays } from '@outpost/validation';
import { eventSlug, inviteToken } from '../common/slug.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hostsCommunity } from './community-host.js';
import type { SeriesTemplate } from './events.service.js';
import { repeatFromRrule } from './event-view.js';

/** How far ahead a series keeps concrete events (data-model.md: "a few weeks"). */
export const SERIES_HORIZON_DAYS = 56;

/**
 * Turns a published series into concrete events up to the horizon. Runs in the
 * worker (after publish, resume, and whenever an occurrence ends). Idempotent:
 * materialized_until only moves forward, under a row lock.
 */
@Injectable()
export class SeriesMaterializer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobScheduler,
  ) {}

  async materialize(seriesId: string, now = new Date()): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM event_series WHERE id = ${seriesId}::uuid FOR UPDATE`;
      const series = await tx.eventSeries.findUnique({ where: { id: seriesId } });
      if (!series || series.pausedAt) return 0;
      // A suspended or deleted host's series makes no new events (T07, WRK-4).
      const host = await tx.user.findUnique({
        where: { id: series.hostUserId },
        select: { status: true },
      });
      if (host?.status !== 'active') return 0;
      const published = await tx.event.count({
        where: { seriesId, status: { not: 'draft' } },
      });
      if (!published) return 0;

      // Templates saved before every field was required may lack the last three.
      const template = series.template as unknown as Omit<
        SeriesTemplate,
        'communityId' | 'coverMediaId' | 'guestsCanInvite'
      > &
        Partial<SeriesTemplate>;
      // Checked again for every run, as create and publish check them: the host
      // may have stepped down or the community closed since (B015), and the cover
      // may have been removed or rejected (a dangling id would fail every run).
      let communityId = template.communityId ?? null;
      if (communityId && !(await hostsCommunity(tx, communityId, series.hostUserId))) {
        communityId = null;
      }
      let coverMediaId = template.coverMediaId ?? null;
      if (coverMediaId) {
        const media = await tx.media.findUnique({ where: { id: coverMediaId } });
        if (
          !media ||
          media.ownerId !== series.hostUserId ||
          media.purpose !== 'event_cover' ||
          !['pending', 'approved'].includes(media.moderationStatus)
        ) {
          coverMediaId = null;
        }
      }
      const stepDays = repeatFromRrule(series.rrule) === 'biweekly' ? 14 : 7;
      const horizon = new Date(now.getTime() + SERIES_HORIZON_DAYS * 24 * 3600_000);
      const until =
        series.activeUntil && series.activeUntil < horizon ? series.activeUntil : horizon;

      let created = 0;
      let last = series.materializedUntil;
      for (
        let next = addLocalDays(last, stepDays, series.timezone);
        next <= until;
        next = addLocalDays(next, stepDays, series.timezone)
      ) {
        last = next;
        // After a pause, skip dates that have already gone by.
        if (next.getTime() < now.getTime() + 60 * 60_000) continue;
        const endsAt = new Date(next.getTime() + series.durationMinutes * 60_000);
        const event = await tx.event.create({
          data: {
            slug: eventSlug(template.title),
            hostUserId: series.hostUserId,
            seriesId,
            title: template.title,
            description: template.description,
            cityId: template.cityId,
            venueId: template.venueId,
            locationReveal: template.locationReveal,
            startsAt: next,
            endsAt,
            timezone: series.timezone,
            minSpots: template.minSpots,
            maxSpots: template.maxSpots,
            visibility: template.visibility,
            inviteLinkToken: inviteToken(),
            guestsCanInvite: template.guestsCanInvite ?? template.visibility === 'open',
            communityId,
            coverMediaId,
            status: 'open',
            publishedAt: now,
            tags: { create: template.tagIds.map((tagId) => ({ tagId })) },
          },
        });
        await this.jobs.scheduleEventJobs(tx, event, now);
        created += 1;
      }
      await tx.eventSeries.update({ where: { id: seriesId }, data: { materializedUntil: last } });
      return created;
    });
  }
}
