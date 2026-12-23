import type { ReactNode } from 'react';
import type { Schemas } from '@outpost/api-client';
import { tagStyles } from './chip-styles';
import { EventSummaryCard } from './event-summary-card';
import { eventDay } from '@/lib/format';

type Summary = Schemas['EventSummaryDto'];

/*
 * Plans as compact rows, for Explore and Plans: one plan on a day doesn't leave half a grid
 * empty. The layout follows the page's own width in rem, so put `@container` on its root:
 *   40rem  the heading moves beside its rows
 *   58rem  two rows side by side
 */

/** Soonest first in, days in order out. */
export function groupByDay(events: Summary[]): { day: string; events: Summary[] }[] {
  const days: { day: string; events: Summary[] }[] = [];
  for (const e of events) {
    const day = eventDay(e.startsAtLocal, e.timezone);
    const last = days.at(-1);
    if (last?.day === day) last.events.push(e);
    else days.push({ day, events: [e] });
  }
  return days;
}

export function PlanRows({
  events,
  showDate = true,
  showTags = false,
}: {
  events: Summary[];
  /** Off under a heading that gives the day. */
  showDate?: boolean;
  /** For someone choosing: "Beginner friendly", who a plan is for. The row has no tags of its own. */
  showTags?: boolean;
}) {
  return (
    <ul className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-6 @min-[58rem]:grid-cols-2">
      {events.map((e) => {
        const tags = showTags ? e.tags.filter((tag) => tag.category !== 'activity') : [];
        return (
          <li key={e.id} className="flex min-w-0 flex-col gap-2">
            <EventSummaryCard event={e} variant="row" showDate={showDate} />
            {tags.length > 0 && (
              // In line with the text: past the 76 px picture and its gap.
              <ul className="flex flex-wrap gap-1.5 ps-22.5">
                {tags.slice(0, 3).map((tag) => (
                  <li key={tag.id} className={tagStyles}>
                    {tag.label}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A heading (a day, a part of the city) with its rows under it, or beside it when there is room. */
export function PlanGroup({
  heading: Heading = 'h3',
  title,
  children,
}: {
  heading?: 'h2' | 'h3';
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border pt-5 @min-[40rem]:grid-cols-[10rem_minmax(0,1fr)]">
      <Heading className="text-lg leading-snug font-bold text-text">{title}</Heading>
      {children}
    </section>
  );
}

/** `dayHeading` is h2 straight under the page title, h3 inside a section with its own heading. */
export function PlanDays({
  events,
  dayHeading,
  showTags,
}: {
  events: Summary[];
  dayHeading?: 'h2' | 'h3';
  showTags?: boolean;
}) {
  return (
    <div className="flex flex-col gap-8">
      {groupByDay(events).map((d) => (
        <PlanGroup key={d.day} heading={dayHeading} title={d.day}>
          <PlanRows events={d.events} showDate={false} showTags={showTags} />
        </PlanGroup>
      ))}
    </div>
  );
}
