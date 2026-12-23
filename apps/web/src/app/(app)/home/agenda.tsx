import type { ReactNode } from 'react';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { dayItems, dayWords, formatWeekDate, isEmptyDay, notedPlans } from '@outpost/validation';
import { SectionHeading } from '@/components/surfaces';
import { weekDayId } from '@/components/week-strip';
import { Decision } from './decision';
import {
  DayLine,
  MakePlan,
  OwnPlan,
  PeoplesPlan,
  dayName,
  spareDay,
  type Day,
  type JoinAction,
} from './plan';

/** The photo is 150 px high, so on a tablet a wider card would only show a slice of it. */
const PHOTO = 'max-w-md';

/** The week as a list: a rail with the date, and beside it what is on that day. */
export function Agenda({ days, join, now }: { days: Day[]; join: JoinAction; now: Date }) {
  const noted = notedPlans(days);
  const spare = spareDay(days);
  return (
    <div>
      {days.map((day) => {
        // The cards speak for themselves, so a day only gets a line when it adds something.
        const line = day.isToday || isEmptyDay(day) || dayWords(day).some((w) => w.key === 'open');
        return (
          <DayRow key={day.date} day={day}>
            {line && <DayLine day={day} />}
            {dayItems(day).map((item) =>
              item.kind === 'plan' ? (
                <OwnPlan key={item.event.id} event={item.event} variant="row" now={now} />
              ) : (
                <Decision key={`decides:${item.decision.event.id}`} decision={item.decision} />
              ),
            )}
            {day.people.map((event, i) => (
              <div key={event.id} className={i === 0 ? PHOTO : ''}>
                <PeoplesPlan
                  event={event}
                  variant={i === 0 ? 'photo' : 'row'}
                  showNote={noted.has(event.id)}
                  join={join}
                  now={now}
                />
              </div>
            ))}
            {day.date === spare && <MakePlan />}
          </DayRow>
        );
      })}
    </div>
  );
}

/** First plans for a new person, each on its day and with the Explore list it came from. */
export function Picks({
  days,
  reasons,
  now,
}: {
  /** Only the days with a pick. */
  days: Day[];
  reasons: Map<string, Schemas['HomePickDto']['reason']>;
  now: Date;
}) {
  const noted = notedPlans(days);
  return (
    <section aria-labelledby="picks" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <SectionHeading id="picks">{t('week.picksTitle')}</SectionHeading>
        <p className="text-sm text-text-muted">{t('week.picksBody')}</p>
      </div>
      <div>
        {days.map((day) => (
          <DayRow key={day.date} day={day}>
            {day.people.map((event) => (
              <div key={event.id} className={PHOTO}>
                <PeoplesPlan
                  event={event}
                  variant="photo"
                  showNote={noted.has(event.id)}
                  // Never which interest matched: it can be a private one (ADR 0008).
                  reason={t(
                    reasons.get(event.id) === 'for_you' ? 'explore.forYou' : 'explore.popular',
                  )}
                  now={now}
                />
              </div>
            ))}
          </DayRow>
        ))}
      </div>
    </section>
  );
}

/** One day: its date on the rail, and beside it what is on. */
export function DayRow({ day, children }: { day: Day; children: ReactNode }) {
  return (
    <section id={weekDayId(day.date)} className="group/day grid grid-cols-[2.875rem_minmax(0,1fr)]">
      <h2
        aria-current={day.isToday ? 'date' : undefined}
        className={day.isToday ? 'text-signal' : 'text-text'}
      >
        <span className="sr-only">{dayName(day)}</span>
        <span aria-hidden className="flex flex-col">
          <span className={`text-xs font-bold uppercase ${day.isToday ? '' : 'text-text-muted'}`}>
            {formatWeekDate(day.date, { weekday: 'short' }).replace('.', '')}
          </span>
          <span className="text-2xl/none font-bold">
            {formatWeekDate(day.date, { day: 'numeric' })}
          </span>
        </span>
      </h2>
      <div className="flex min-w-0 flex-col gap-6 border-s-2 border-border ps-3 pb-9 group-last/day:pb-1">
        {children}
      </div>
    </section>
  );
}
