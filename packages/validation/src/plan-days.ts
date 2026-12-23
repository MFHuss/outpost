import { formatInZone } from './time.js';

/** A day of a list, in words ("Thursday, December 24"), with the plans that start on it. */
export interface PlanDay<E> {
  day: string;
  events: E[];
}

/** For Explore and Plans: soonest first in, days in order out. */
export function groupByDay<E extends { startsAtLocal: string; timezone: string }>(
  events: E[],
): PlanDay<E>[] {
  const days: PlanDay<E>[] = [];
  for (const e of events) {
    const day = formatInZone(e.startsAtLocal, e.timezone, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
    const last = days.at(-1);
    if (last?.day === day) last.events.push(e);
    else days.push({ day, events: [e] });
  }
  return days;
}
