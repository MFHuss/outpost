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

      // Templates saved before every field was required may lack these.
      const template = series.template as unknown as Omit<
        SeriesTemplate,
        'communityId' | 'coverMediaId' | 'guestsCanInvite' | 'hostNote' | 'arrivalNote' | 'dayPlan'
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

      const soon = now.getTime() + 60 * 60_000;
      let created = 0;
      const make = async (next: Date) => {
        const endsAt = new Date(next.getTime() + series.durationMinutes * 60_000);
        const event = await tx.event.create({
          data: {
            slug: eventSlug(template.title),
            hostUserId: series.hostUserId,
            seriesId,
            title: template.title,
            description: template.description,
            hostNote: template.hostNote ?? null,
            arrivalNote: template.arrivalNote ?? null,
            dayPlan: template.dayPlan ?? null,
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
      };

      // Dates a suspension cancelled come back once the host is restored (E023).
      // Each slot still to come, up to the horizon already made, whose only dates
      // nearby are ones the suspension cancelled gets a new date. A slot with any
      // other date (live, or one the host skipped or cancelled) is left as it is,
      // so a second run makes nothing. Followers are not told: like every date the
      // materializer makes, these are not announced (only a publish is).
      const from = new Date(soon - SLOT_SLACK_MS);
      const to = new Date(series.materializedUntil.getTime() + SLOT_SLACK_MS);
      const nearby = await tx.event.findMany({
        where: { seriesId, startsAt: { gt: from, lte: to } },
        select: { id: true, startsAt: true },
      });
      // A host can type the suspension's reason when cancelling a date, and times
      // can't tell the two apart, so a date counts only if the same transaction
      // that cancelled it (xmin, unchanged since) recorded a suspension.
      const suspended = new Set(
        (
          await tx.$queryRaw<{ id: string }[]>`
            SELECT e.id FROM events e
            WHERE e.series_id = ${seriesId}::uuid AND e.starts_at > ${from} AND e.starts_at <= ${to}
              AND e.status = 'cancelled_by_host' AND e.removed_at IS NULL
              AND e.cancel_reason = ${SUSPENSION_CANCEL_REASON}
              AND EXISTS (SELECT 1 FROM moderation_actions m
                WHERE m.xmin = e.xmin AND m.action = 'suspend')`
        ).map((r) => r.id),
      );
      if (suspended.size) {
        for (
          let slot = series.materializedUntil;
          slot.getTime() >= soon;
          slot = addLocalDays(slot, -stepDays, series.timezone)
        ) {
          if (slot > until) continue;
          const rows = nearby.filter(
            (e) => Math.abs(e.startsAt.getTime() - slot.getTime()) < SLOT_SLACK_MS,
          );
          if (rows.length && rows.every((e) => suspended.has(e.id))) await make(slot);
        }
      }

      let last = series.materializedUntil;
      for (
        let next = addLocalDays(last, stepDays, series.timezone);
        next <= until;
        next = addLocalDays(next, stepDays, series.timezone)
      ) {
        last = next;
        // After a pause, skip dates that have already gone by.
        if (next.getTime() < soon) continue;
        await make(next);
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
    const soon = new Date(now.getTime() + 60 * 60_000);
    // Behind, or with a date to come that a lifted suspension cancelled and
    // nothing else stands in for (materialize() makes it again, E023).
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM event_series s
      JOIN users u ON u.id = s.host_user_id
      WHERE s.paused_at IS NULL
        AND (s.active_until IS NULL OR s.active_until > ${now})
        AND ((s.materialized_until < ${behind}
            AND (s.active_until IS NULL OR s.active_until >= s.materialized_until + interval '7 days'))
          OR EXISTS (SELECT 1 FROM events c
            WHERE c.series_id = s.id AND c.status = 'cancelled_by_host'
              AND c.cancel_reason = ${SUSPENSION_CANCEL_REASON} AND c.removed_at IS NULL
              AND c.starts_at > ${soon}
              AND EXISTS (SELECT 1 FROM moderation_actions m
                WHERE m.xmin = c.xmin AND m.action = 'suspend')
              AND NOT EXISTS (SELECT 1 FROM events o
                WHERE o.series_id = s.id
                  AND o.starts_at > c.starts_at - interval '3 days'
                  AND o.starts_at < c.starts_at + interval '3 days'
                  AND NOT EXISTS (SELECT 1 FROM moderation_actions m
                    WHERE m.xmin = o.xmin AND m.action = 'suspend'))))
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

/**
 * The reason a suspension writes on each date it cancels (moderation.service.ts,
 * suspendUser). Only those dates are made again when the host is restored; a
 * date the host cancelled themselves stays cancelled. The suspend and restore
 * test in events-core.e2e-spec covers the two staying in step.
 */
export const SUSPENSION_CANCEL_REASON = 'The host is no longer available.';

/** How near a date must be to a slot to count as that slot's date (a time-of-day change moves it). */
const SLOT_SLACK_MS = 3 * 24 * 3600_000;
