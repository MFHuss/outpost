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
 * worker (after publish, resume, a cancelled date, whenever an occurrence ends,
 * and from the hourly sweep below). Idempotent:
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

  /**
   * Hourly backstop (housekeeping.ts, D005). New dates are otherwise asked for only
   * when a date completes, so a series whose upcoming dates were all cancelled (by
   * its host, or by a suspension later lifted) would stop for good. A series that
   * keeps up is always within two weeks of the horizon, so only one that fell
   * behind is picked. The same rules as materialize() keep out series it would
   * leave as they are (paused, ended, never published, a host who is not active),
   * so those never crowd out the rest: a suspended host gets no new dates, and a
   * restored one gets them again at the next run.
   */
  async sweep(now = new Date()): Promise<{ series: number; created: number; failed: string[] }> {
    const behind = new Date(now.getTime() + (SERIES_HORIZON_DAYS - 14) * 24 * 3600_000);
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM event_series s
      JOIN users u ON u.id = s.host_user_id
      WHERE s.paused_at IS NULL
        AND s.materialized_until < ${behind}
        AND (s.active_until IS NULL OR (s.active_until > ${now}
          AND s.active_until >= s.materialized_until + interval '7 days'))
        AND u.status = 'active'
        AND EXISTS (SELECT 1 FROM events e WHERE e.series_id = s.id AND e.status <> 'draft')
      ORDER BY s.materialized_until
      LIMIT ${SWEEP_BATCH}`;
    let created = 0;
    const failed: string[] = [];
    for (const { id } of due) {
      try {
        created += await this.materialize(id, now);
      } catch {
        // One series that keeps failing must not stop the others; the caller logs it.
        failed.push(id);
      }
    }
    return { series: due.length, created, failed };
  }
}

/** Series looked at per sweep; the rest wait an hour. */
const SWEEP_BATCH = 200;
