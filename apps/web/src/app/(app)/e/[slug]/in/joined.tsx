import type { ReactNode } from 'react';
import Link from 'next/link';
import { CalendarPlus, Check, Clock, CreditCard } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import {
  buildWeek,
  dayItems,
  formatInZone,
  isEmptyDay,
  joinedMoment,
  stripDays,
} from '@outpost/validation';
import { Paper, SectionHeading } from '@/components/board';
import { buttonStyles } from '@/components/button-styles';
import { EventSummaryCard } from '@/components/event-summary-card';
import type { CardProvider } from '@/components/payments/card-form';
import { ShareButtons } from '@/components/share-buttons';
import { WeekStrip, weekDayId } from '@/components/week-strip';
import { deadline, eventDay, eventDayTime } from '@/lib/format';
import { DayRow } from '../../../home/agenda';
import { FocusOnArrival } from '../focus-on-arrival';
import { InviteFriends, GoQuietly } from '../social';
import { noPhotoText, type EventDetail, type MyPayment } from '../view';
import { CardName } from './card-name';
import { Leave } from './leave';
import { SharePlan } from './share-plan';
import { leaveCost, moneyLine } from './view';

const H1 = 'text-2xl font-bold text-text wrap-anywhere md:text-3xl';
const CIRCLE =
  'flex size-10 shrink-0 items-center justify-center rounded-pill forced-colors:border';

export interface JoinedProps {
  /** Read after the person joined, so `spots.taken` counts them. */
  event: EventDetail;
  /** The person's own name for themselves. */
  name: string;
  paid: { mine: MyPayment; provider: CardProvider; card?: { brand: string; last4: string } } | null;
  /** The plan's public address, or null for an invite-only plan: its link is the host's to give. */
  shareUrl: string | null;
  /** Who could be invited to an invite-only plan, where the host lets guests invite. */
  invite?: Pick<React.ComponentProps<typeof InviteFriends>, 'friends' | 'crews'> | null;
  now: Date;
}

/** Screen 4.5. The page has already checked that this person is going (`confirmsJoin`). */
export function Joined({ event, name, paid, shareUrl, invite, now }: JoinedProps) {
  const moment = joinedMoment(event, now);
  const { form, decision } = moment;
  const youreIn = t('joined.title', { name });
  const started = new Date(event.startsAt) <= now;
  const cost = leaveCost(event, paid?.mine ?? null, now);

  const moneyCard = paid && (
    <Paper className="flex items-start gap-3.5 p-4">
      <span className={`${CIRCLE} bg-accent-surface text-accent-pressed`}>
        <CreditCard aria-hidden className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-base font-bold text-text">{moneyLine(event, paid.mine)}</p>
        {paid.card && <CardName card={paid.card} />}
      </div>
    </Paper>
  );
  const calendar = (tone: 'primary' | 'secondary') => (
    // A file from a route, not a page: a plain link.
    <a
      href={`/e/${event.slug}/calendar.ics`}
      className={buttonStyles({
        tone,
        size: 'lg',
        block: true,
        className:
          'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
      })}
    >
      <CalendarPlus aria-hidden className="size-5" />
      {t('event.addToCalendar')}
    </a>
  );
  const invitePeople = invite && (
    <InviteFriends eventId={event.id} friends={invite.friends} crews={invite.crews} />
  );

  return (
    <article className="mx-auto flex w-full max-w-[36rem] flex-col gap-7">
      {form === 'short' && decision ? (
        <>
          <header className="flex flex-col gap-2">
            {/* One heading, so the news and the number are read out together. */}
            <FocusOnArrival as="h1" className={H1}>
              <span className="mb-1 block text-base text-signal">{youreIn}</span>{' '}
              {t(decision.needed === 1 ? 'joined.oneMore' : 'joined.moreNeeded', {
                count: event.spots.taken,
                need: decision.needed,
              })}
            </FocusOnArrival>
            <p className="text-base text-text-muted wrap-anywhere">
              {t('joined.needsBy', {
                title: event.title,
                count: decision.needed,
                when: deadline(decision.at, event.timezone, now) ?? '',
              })}
            </p>
          </header>
          <section aria-labelledby="know-someone" className="flex flex-col gap-3.5">
            <SectionHeading id="know-someone">{t('joined.knowSomeone')}</SectionHeading>
            <LinkCard event={event} />
            {shareUrl ? <ShareButtons url={shareUrl} title={event.title} /> : invitePeople}
          </section>
          {moneyCard}
          <DecisionRow
            when={eventDayTime(decision.at, event.timezone)}
            taken={event.spots.taken}
            min={event.spots.min}
          />
          {calendar('secondary')}
        </>
      ) : (
        <>
          <header className="flex flex-col gap-2">
            <span
              aria-hidden
              className="mb-2 flex size-12 items-center justify-center rounded-pill bg-accent text-on-accent forced-colors:border"
            >
              <Check weight="bold" className="size-6" />
            </span>
            <FocusOnArrival as="h1" className={H1}>
              {youreIn}
            </FocusOnArrival>
            <p className="text-lg text-text wrap-anywhere">
              {t(moment.inWeek ? 'joined.inWeek' : 'joined.inPlans', { title: event.title })}
            </p>
          </header>
          <Days event={event} inWeek={moment.inWeek} decidedAt={decision?.at} now={now} />
          {moneyCard}
          <div className="flex flex-col gap-3">
            {calendar('primary')}
            {shareUrl ? <SharePlan url={shareUrl} title={event.title} /> : invitePeople}
          </div>
        </>
      )}
      <div className="flex flex-col gap-4 border-t border-border pt-4">
        <GoQuietly
          eventId={event.id}
          slug={event.slug}
          visibility={event.attendanceVisibility ?? 'friends'}
        />
        {/* The API refuses leaving once it has started. */}
        {!started && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3">
            {/* Opened, the leave sheet takes the whole line. */}
            <div className="min-w-0 has-[[role=group]]:basis-full">
              <Leave eventId={event.id} slug={event.slug} provider={paid?.provider ?? null} />
            </div>
            {cost && <p className="text-sm text-text-muted">{cost}</p>}
          </div>
        )}
      </div>
    </article>
  );
}

/** The plan as a friend would know it: the photo, the title, when, and who is in. */
function LinkCard({ event }: { event: EventDetail }) {
  const { time, line } = noPhotoText(event);
  return (
    <Paper className="relative overflow-hidden has-[a:focus-visible]:outline-3 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-info">
      {event.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
        <img
          decoding="async"
          src={event.coverUrl}
          alt=""
          className="h-[150px] w-full bg-surface-muted object-cover"
        />
      ) : (
        // The lines under it say the same, so it is hidden from screen readers.
        <div
          aria-hidden
          className="flex min-h-[110px] flex-col justify-end gap-1 bg-signal-surface p-4 text-text forced-colors:border-b"
        >
          <span className="text-3xl leading-none font-bold">{time}</span>
          <span className="text-sm wrap-anywhere">{line}</span>
        </div>
      )}
      <div className="flex flex-col gap-0.5 px-4 py-3 wrap-anywhere">
        <h3 className="text-base font-bold text-text">
          <Link
            href={`/e/${event.slug}`}
            dir="auto"
            className="outline-none after:absolute after:inset-0 after:content-['']"
          >
            {event.title}
          </Link>
        </h3>
        <p className="text-sm text-text-muted">
          {t('planCard.dateTime', {
            date: formatInZone(event.startsAtLocal, event.timezone, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            }),
            time: formatInZone(event.startsAtLocal, event.timezone, TIME),
          })}
        </p>
        <p className="text-sm text-text-muted">
          {t('event.spots', { count: event.spots.taken, max: event.spots.max })}
        </p>
      </div>
    </Paper>
  );
}

const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/** When it is decided, and how many are in so far. */
function DecisionRow({ when, taken, min }: { when: string; taken: number; min: number }) {
  return (
    <div className="flex items-start gap-3.5">
      <span className={`${CIRCLE} bg-signal-surface text-on-signal-surface`}>
        <Clock aria-hidden className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col text-sm">
        <p className="font-bold text-signal">{when}</p>
        <p className="text-base font-bold text-text">{t('eventPage.decision')}</p>
        <p className="text-text-muted">
          {taken < min
            ? t('joined.decisionBody', { count: taken, min })
            : t('joined.decisionEnough')}
        </p>
      </div>
    </div>
  );
}

/** The go/no-go and the plan, each under its day, with the week's strip above when it fits one. */
function Days({
  event,
  inWeek,
  decidedAt,
  now,
}: {
  event: EventDetail;
  inWeek: boolean;
  decidedAt?: string;
  now: Date;
}) {
  const decision = (when: string) => (
    <DecisionRow when={when} taken={event.spots.taken} min={event.spots.min} />
  );
  const card = <EventSummaryCard event={event} variant="row" showDate={false} brief now={now} />;

  if (!inWeek) {
    const day = (date: string, children: ReactNode) => (
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold text-text">{date}</h2>
        {children}
      </section>
    );
    return (
      <>
        {decidedAt &&
          day(
            eventDay(decidedAt, event.timezone),
            decision(formatInZone(decidedAt, event.timezone, TIME)),
          )}
        {day(eventDay(event.startsAtLocal, event.timezone), card)}
      </>
    );
  }

  const week = buildWeek({ yours: [event], events: [], now });
  return (
    <div className="flex flex-col gap-6">
      {/* The days lead to Home, where the rest of the week is. */}
      <WeekStrip days={stripDays(week)} hrefFor={(date) => `/home#${weekDayId(date)}`} />
      <div>
        {week.days
          .filter((day) => !isEmptyDay(day))
          .map((day) => (
            <DayRow key={day.date} day={day}>
              {dayItems(day).map((item) => (
                <div key={item.kind}>
                  {item.kind === 'plan'
                    ? card
                    : decision(formatInZone(item.decision.at, event.timezone, TIME))}
                </div>
              ))}
            </DayRow>
          ))}
      </div>
    </div>
  );
}
