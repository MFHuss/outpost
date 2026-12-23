import type { ReactNode } from 'react';
import Link from 'next/link';
import { Check, Info } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { deadline } from '@/lib/format';
import { shortMoney } from '@/lib/money';
import { Note } from './surfaces';
import { tagStyles } from './chip-styles';
import { Avatar, AvatarStack, type Person } from './person-chip';

export interface EventCardProps {
  /**
   * photo: the full card. row: a small picture beside the text, for the person's own plans
   * and the second and later plans of a day. column: for the seven-column board on Home.
   */
  variant?: 'photo' | 'row' | 'column';
  title: string;
  /** A Date, or the API's `startsAtLocal`, which is shown as written. */
  startsAt: Date | string;
  timeZone?: string;
  /** The card stands outside a list grouped by day, so its time says the date too. */
  showDate?: boolean;
  /** Replaces the time and place line, e.g. "On now, until 2:00 a.m.". */
  when?: string;
  /** Null while the host keeps the place hidden. */
  place: string | null;
  /** A private place: `place` is then "Near Bridgeland", for everyone. */
  placePrivate?: boolean;
  host?: Person;
  /** The viewer is the host: the card doesn't tell them who is hosting. */
  hosting?: boolean;
  /** The community it's posted in. Shown in place of the host. */
  community?: string | null;
  spots: { taken: number; min: number; max: number; open: number };
  /** All-in price in cents; null means free. */
  priceCents: number | null;
  currency?: string;
  /** When a paid plan is decided. */
  goNoGoAt?: string | null;
  /**
   * open: people can join and, if it is paid, it isn't decided yet. confirmed: it goes ahead
   * and people can still join. closed: started, over, called off or a draft, so nothing about
   * joining or deciding is said.
   */
  stage?: 'open' | 'confirmed' | 'closed';
  tags?: string[];
  /** A row leaves its tags out unless someone is choosing (Explore). */
  showTags?: boolean;
  friendsGoing?: Person[];
  /** Makes the whole card a link to the event page. */
  href?: string;
  /** Where the viewer or the plan stands, e.g. "You're in" or "Cancelled by the host". */
  badge?: { label: string; tone: 'success' | 'muted' };
  /** An approved cover photo from our CDN. */
  coverUrl?: string | null;
  /** The host's own words, on the photo card only. At most two on a screen. */
  note?: { text: string; by: string } | null;
  /** Why it is here, e.g. "Popular in Calgary this week". */
  reason?: string | null;
  /** The viewer's own payment on this event, in plain words (e.g. "Refund on its way"). */
  paymentNote?: string | null;
  /** The page around the card says whether it happens and what it costs, so the card doesn't. */
  brief?: boolean;
  /** "You won't be charged unless it happens", on an open paid plan. Off while nobody knows. */
  noChargeLine?: boolean;
  /** One button or link. It sits above the link that covers the card. */
  action?: ReactNode;
  /** Decides whether a deadline needs its date. */
  now?: Date;
}

const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const SHORT_DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const;

/**
 * A plan: when, what, who is in, and whether it happens (ADR 0062). Everything on it is
 * real, and a line with nothing to say is left out.
 */
export function EventCard({
  variant = 'photo',
  title,
  startsAt,
  timeZone = 'America/Edmonton',
  showDate = false,
  when,
  place,
  placePrivate = false,
  host,
  hosting = false,
  community,
  spots,
  priceCents,
  currency = 'CAD',
  goNoGoAt,
  stage = 'open',
  tags = [],
  showTags = variant === 'photo',
  friendsGoing = [],
  href,
  badge,
  coverUrl,
  note,
  reason,
  paymentNote,
  brief = false,
  noChargeLine = true,
  action,
  now = new Date(),
}: EventCardProps) {
  const part = (opts: Intl.DateTimeFormatOptions) => formatInZone(startsAt, timeZone, opts);
  const time = part(TIME);
  const day = part({ weekday: 'long' });
  const joinable = stage !== 'closed';
  const free = priceCents === null;
  const photo = variant === 'photo';
  const small = photo ? 'text-sm' : 'text-caption';
  const needed = Math.max(spots.min - spots.taken, 0);

  const fullTime = showDate
    ? t('planCard.dateTime', {
        date: part(SHORT_DATE),
        time,
      })
    : time;
  const whenLine =
    when ??
    (place
      ? t(placePrivate ? 'planCard.timeNear' : 'planCard.timeAt', { time: fullTime, place })
      : joinable
        ? t('planCard.timePlaceHidden', { time: fullTime })
        : fullTime);

  // Who it's from. "Is hosting" is only true of a plan that is still to come.
  const from = community
    ? { name: community, line: community }
    : host && !hosting
      ? {
          ...host,
          line: t(joinable ? 'planCard.isHosting' : 'event.hostedBy', { name: host.name }),
        }
      : null;
  const fromLine = from && (
    <>
      <Avatar person={from} size="sm" square={!!community} />
      <span className={photo ? 'truncate' : 'min-w-0'}>{from.line}</span>
    </>
  );

  const count = { count: spots.taken, max: spots.max };
  const meta = [
    // In a row there is no photo to put it on.
    variant === 'row' && from && `${from.line}.`,
    free
      ? t('planCard.metaFree', count)
      : t('planCard.metaPaid', { ...count, price: shortMoney(priceCents, currency) }),
    // Only a paid plan has a waitlist, and only someone without a place is offered it.
    joinable && spots.open <= 0 && `${t(free || badge ? 'event.fullFree' : 'event.full')}.`,
    joinable &&
      free &&
      host &&
      !hosting &&
      spots.min > 1 &&
      needed > 0 &&
      t('planCard.hopingFor', { name: host.name, min: spots.min }),
  ].filter(Boolean);

  const decidedAt = deadline(goNoGoAt, timeZone, now);
  const undecided = !free && stage === 'open';
  const short = undecided && needed > 0;
  const fate =
    !free && stage === 'confirmed'
      ? t('event.happening')
      : short
        ? decidedAt
          ? t('planCard.happensIf', { count: needed, when: decidedAt })
          : !goNoGoAt && t('event.needed', { count: needed })
        : undecided && decidedAt && t('planCard.enoughIn', { when: decidedAt });

  const [firstFriend] = friendsGoing;

  const picture =
    variant === 'row' ? (
      <Thumbnail coverUrl={coverUrl} time={time} />
    ) : (
      <div className="relative">
        {coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
          <img
            loading="lazy"
            decoding="async"
            src={coverUrl}
            alt=""
            className={`w-full rounded-lg bg-surface-muted object-cover ${photo ? 'h-[150px]' : 'h-[116px]'}`}
          />
        ) : (
          // The lines under it say the same, so it is hidden from screen readers.
          <div
            aria-hidden
            className={`@container flex flex-col justify-end rounded-lg bg-signal-surface text-text forced-colors:border ${
              photo
                ? `min-h-[150px] gap-1 px-3 pt-13 ${note ? 'pb-10' : 'pb-3'}`
                : 'min-h-[116px] p-3'
            }`}
          >
            {/* cqi: at twice the text size on a phone, "10:00" is wider than the whole card. */}
            <span
              className={`leading-none font-bold ${photo ? 'text-[length:min(var(--text-3xl),40cqi)]' : 'text-xl'}`}
            >
              {time}
            </span>
            <span className={`wrap-anywhere ${small}`}>
              {place
                ? t(placePrivate ? 'planCard.dayNear' : 'planCard.dayAt', { day, place })
                : day}
            </span>
          </div>
        )}
        {photo && fromLine && (
          <p className="absolute start-2 top-2 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-pill bg-surface-raised/95 py-1 ps-1 pe-3 text-caption font-bold text-text forced-colors:border">
            {fromLine}
          </p>
        )}
      </div>
    );

  return (
    <article
      className={`relative flex w-full min-w-0 rounded-lg has-[h3_a:focus-visible]:outline-3 has-[h3_a:focus-visible]:outline-offset-4 has-[h3_a:focus-visible]:outline-info ${
        // A row whose words have no room beside the picture (large text) puts them under it.
        variant === 'row' ? 'flex-wrap gap-3.5' : 'flex-col gap-2.5'
      }`}
    >
      {picture}
      {photo && note && (
        <div className="-mt-9 flex justify-end ps-8 pe-2 pb-1">
          <Note by={note.by}>{note.text}</Note>
        </div>
      )}
      <div
        className={`flex min-w-0 flex-col items-start gap-1 wrap-anywhere ${
          variant === 'row' ? 'flex-[1_1_8rem]' : 'flex-1'
        }`}
      >
        {variant === 'column' && fromLine && (
          <p className="flex max-w-full items-center gap-2 text-caption font-bold text-text">
            {fromLine}
          </p>
        )}
        {badge && (
          <p
            className={`mb-0.5 inline-flex min-h-6 items-center gap-1 rounded-pill px-2.5 text-caption font-semibold forced-colors:border ${
              badge.tone === 'success'
                ? 'bg-accent-surface text-accent-pressed'
                : 'border border-border bg-surface-muted text-text-muted'
            }`}
          >
            {badge.tone === 'success' && (
              <Check aria-hidden weight="bold" className="size-3.5 shrink-0" />
            )}
            {badge.label}
          </p>
        )}
        <p className={`font-bold ${small} ${joinable || when ? 'text-signal' : 'text-text-muted'}`}>
          {whenLine}
        </p>
        <h3 className={`leading-snug font-bold text-text ${photo ? 'text-lg' : 'text-base'}`}>
          {href ? (
            // The link covers the card, so the whole card is one tap target.
            <Link
              href={href}
              dir="auto"
              className="outline-none after:absolute after:inset-0 after:content-['']"
            >
              {title}
            </Link>
          ) : (
            <span dir="auto">{title}</span>
          )}
        </h3>
        <p className={`${small} ${photo ? 'text-text' : 'text-text-muted'}`}>{meta.join(' ')}</p>
        {fate && !brief && (
          <p
            className={`font-bold ${small} ${
              short ? 'text-signal' : stage === 'confirmed' ? 'text-accent-pressed' : 'text-text'
            }`}
          >
            {fate}
          </p>
        )}
        {firstFriend && (
          <div
            className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-text-muted ${small}`}
          >
            <AvatarStack people={friendsGoing} />
            {/* Beside the faces while 8rem are left, under them with large text. */}
            <span className={photo ? 'min-w-0 flex-[1_1_8rem]' : ''}>
              {t('event.friendsGoing', { name: firstFriend.name, count: friendsGoing.length - 1 })}
            </span>
          </div>
        )}
        {showTags && tags.length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {tags.slice(0, 3).map((tag) => (
              <li key={tag} className={tagStyles}>
                {tag}
              </li>
            ))}
          </ul>
        )}
        {reason && (
          <p className="mt-1 flex items-start gap-1.5 text-caption text-text-muted">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            {reason}
          </p>
        )}
        {!free && paymentNote && !brief && (
          <p className="text-caption font-semibold text-text">{paymentNote}</p>
        )}
        {undecided && !hosting && noChargeLine && !brief && (
          <p className="text-caption text-text-muted">{t('event.chargeNotice')}</p>
        )}
        {action && (
          <div
            className={`relative mt-2 flex ${variant === 'column' ? 'w-full flex-col' : 'flex-wrap gap-2'}`}
          >
            {action}
          </div>
        )}
      </div>
    </article>
  );
}

/** The 76 px picture of a row: the photo, or the start time when there is none. */
function Thumbnail({ coverUrl, time }: { coverUrl?: string | null; time: string }) {
  const box = 'size-19 shrink-0 rounded-md';
  if (coverUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
      <img
        loading="lazy"
        decoding="async"
        src={coverUrl}
        alt=""
        className={`${box} bg-surface-muted object-cover`}
      />
    );
  }
  const [clock, ...rest] = time.split(/\s/);
  return (
    <div
      aria-hidden
      className={`${box} flex flex-col items-center justify-center bg-signal-surface text-text forced-colors:border`}
    >
      <span className="text-lg leading-tight font-bold">{clock}</span>
      <span className="text-xs">{rest.join(' ')}</span>
    </div>
  );
}
