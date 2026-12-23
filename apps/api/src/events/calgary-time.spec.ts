// Alberta stays on UTC-6 all year (ADR 0035): the series, the event DTO and
// the emails, checked directly.
import { wallTimeIn } from '@outpost/validation';
import type { JobScheduler } from '../platform/jobs.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { formatWhen } from '../notifications/email-templates.js';
import { toSummary, type SummaryEvent } from './event-view.js';
import { SeriesMaterializer } from './series-materializer.js';

const TZ = 'America/Edmonton';

/** Runs the materializer over a weekly series and returns the new start times. */
async function materialize(lastStart: string, now: string): Promise<Date[]> {
  const starts: Date[] = [];
  const tx = {
    $queryRaw: async () => [],
    eventSeries: {
      findUnique: async () => ({
        id: 'series',
        pausedAt: null,
        hostUserId: 'host',
        rrule: 'FREQ=WEEKLY;INTERVAL=1',
        timezone: TZ,
        durationMinutes: 90,
        materializedUntil: new Date(lastStart),
        activeUntil: null,
        template: { title: 'Thursday pickup soccer', tagIds: [] },
      }),
      update: async () => ({}),
    },
    user: { findUnique: async () => ({ status: 'active' }) },
    event: {
      count: async () => 1,
      findMany: async () => [],
      create: async ({ data }: { data: { startsAt: Date } }) => {
        starts.push(data.startsAt);
        return data;
      },
    },
  };
  const prisma = { $transaction: (run: (t: typeof tx) => unknown) => run(tx) };
  const jobs = { scheduleEventJobs: async () => {} };
  await new SeriesMaterializer(
    prisma as unknown as PrismaService,
    jobs as unknown as JobScheduler,
  ).materialize('series', new Date(now));
  return starts;
}

describe('Calgary time', () => {
  it.each([
    ['1 November 2026', '2026-10-23T00:30:00Z', '2026-10-24T12:00:00Z', '2026-11-01'],
    ['14 March 2027', '2027-02-19T00:30:00Z', '2027-02-20T12:00:00Z', '2027-03-14'],
  ])('keeps a weekly series at 6:30 pm across %s', async (_name, last, now, oldSwitch) => {
    const starts = await materialize(last, now);
    expect(starts.some((s) => s < new Date(oldSwitch))).toBe(true);
    expect(starts.some((s) => s > new Date(oldSwitch))).toBe(true);
    for (const start of starts) {
      expect(start.toISOString().slice(11)).toBe('00:30:00.000Z');
      expect(wallTimeIn(start, TZ)).toMatchObject({ hour: 18, minute: 30 });
    }
  });

  it('sends each event its local time and offset', () => {
    const summary = toSummary(
      {
        startsAt: new Date('2026-12-04T00:30:00Z'),
        endsAt: new Date('2026-12-04T02:00:00Z'),
        timezone: TZ,
        locationReveal: 'public',
        venue: null,
        privatePlace: null,
        city: { name: 'Calgary' },
        host: { profile: { username: 'sam', displayName: 'Sam', avatar: null } },
        tags: [],
        community: null,
        coverMedia: null,
        seriesId: null,
      } as unknown as SummaryEvent,
      {
        role: 'none',
        participationStatus: null,
        wasThere: false,
        primaryHost: false,
        paymentState: null,
      },
      { urls: { url: () => null } as never },
    );
    expect(summary.startsAt).toBe('2026-12-04T00:30:00.000Z');
    expect(summary.startsAtLocal).toBe('2026-12-03T18:30:00-06:00');
    expect(summary.endsAtLocal).toBe('2026-12-03T20:00:00-06:00');
  });

  it('writes the evening time in emails', () => {
    expect(formatWhen(new Date('2026-12-04T00:30:00Z'), TZ)).toContain('6:30 p.m.');
  });
});
