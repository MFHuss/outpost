import type { ReactNode } from 'react';
import { dayItems, formatWeekDate } from '@outpost/validation';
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
import { ShowMore } from './show-more';

/** What a column shows before "Show more". */
const COLUMN_MAX = 3;

/** The week as seven columns, for a wide window. Same content as the agenda. */
export function Board({ days, join, now }: { days: Day[]; join: JoinAction; now: Date }) {
  const spare = spareDay(days);
  return (
    // Two shared rows (subgrid), so the day headings are all as tall as the tallest one.
    <div className="grid grid-cols-7 grid-rows-[auto_1fr] gap-x-3.5 gap-y-5">
      {days.map((day) => {
        const items: ReactNode[] = [
          ...dayItems(day).map((item) =>
            item.kind === 'plan' ? (
              <OwnPlan key={item.event.id} event={item.event} variant="column" now={now} />
            ) : (
              <Decision key={`decides:${item.decision.event.id}`} decision={item.decision} boxed />
            ),
          ),
          ...day.people.map((event) => (
            <PeoplesPlan key={event.id} event={event} variant="column" join={join} now={now} />
          )),
        ];
        const rest = items.slice(COLUMN_MAX);
        return (
          <section key={day.date} className="row-span-2 grid min-w-0 grid-rows-subgrid">
            <header
              className={`flex flex-col gap-1 p-3 ${
                day.isToday
                  ? 'rounded-lg border border-border bg-surface-raised'
                  : 'border-b-2 border-border'
              }`}
            >
              <h2
                aria-current={day.isToday ? 'date' : undefined}
                className={day.isToday ? 'text-signal' : 'text-text'}
              >
                <span className="sr-only">{dayName(day)}</span>
                <span aria-hidden className="flex flex-col">
                  <span
                    className={`text-xs font-bold uppercase ${day.isToday ? '' : 'text-text-muted'}`}
                  >
                    {formatWeekDate(day.date, { weekday: 'long' })}
                  </span>
                  <span className="text-2xl/tight font-bold">
                    {formatWeekDate(day.date, { day: 'numeric' })}
                  </span>
                </span>
              </h2>
              <DayLine day={day} />
            </header>
            <div className="flex min-w-0 flex-col gap-7">
              {items.slice(0, COLUMN_MAX)}
              {rest.length > 0 && (
                <ShowMore count={rest.length}>
                  <div className="flex flex-col gap-7 pt-5">{rest}</div>
                </ShowMore>
              )}
              {day.date === spare && <MakePlan />}
            </div>
          </section>
        );
      })}
    </div>
  );
}
