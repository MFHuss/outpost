import Link from 'next/link';
import { MapPin, UsersThree } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { AvatarStack, type Person } from './person-chip';
import { SpotsBar } from './spots-bar';

export interface EventCardProps {
  title: string;
  /** A Date, or the API's `startsAtLocal`, which is shown as written. */
  startsAt: Date | string;
  timeZone?: string;
  place: string;
  neighbourhood?: string;
  spots: { taken: number; min: number; max: number };
  /** All-in price in cents; null means free. */
  priceCents: number | null;
  currency?: string;
  tags?: string[];
  friendsGoing?: Person[];
  comingSolo?: number;
  /** Makes the whole card a link to the event page. */
  href?: string;
  /** A short status, e.g. "You're in" or "Cancelled by the host". */
  badge?: { label: string; tone: 'success' | 'muted' | 'accent' };
  /** An approved cover photo from our CDN. */
  coverUrl?: string | null;
  /** The community it's posted in. */
  community?: string | null;
  /**
   * Pinned to the board: a slight tilt and a piece of tape or a pin. Turn it off
   * where the card sits inside a panel with controls.
   */
  pinned?: boolean;
}

const BADGE_TONES = {
  success: 'bg-success-surface text-success',
  muted: 'bg-surface-muted text-text-muted',
  accent: 'bg-accent-surface text-accent-pressed',
};

// Full class names so Tailwind sees them. Tilt only under motion-safe: with reduced
// motion the card stays straight and still (ADR 0028).
const TILTS = [
  'motion-safe:rotate-(--rotate-card-1)',
  'motion-safe:rotate-(--rotate-card-2)',
  'motion-safe:rotate-(--rotate-card-3)',
  'motion-safe:rotate-(--rotate-card-4)',
];

/** The same card always gets the same tilt and fastener, on the server and in the browser. */
function pinning(key: string) {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return { tilt: TILTS[hash % TILTS.length]!, tape: (hash >> 3) % 3 !== 0 };
}

/** Washi tape or a push pin holding the card to the board. Decoration only. */
function Fastener({ tape }: { tape: boolean }) {
  return tape ? (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-2.5 left-1/2 z-10 h-5 w-20 -translate-x-1/2 -rotate-3 bg-tape"
    />
  ) : (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-1.5 left-1/2 z-10 size-4 -translate-x-1/2 rounded-pill bg-pin shadow-card ring-2 ring-surface"
    />
  );
}

/**
 * The hero element of the product (design-system.md, rule 1): date block, place,
 * who's in, and friends' faces. Everything shown must be real data.
 */
export function EventCard({
  title,
  startsAt,
  timeZone = 'America/Edmonton',
  place,
  neighbourhood,
  spots,
  priceCents,
  currency = 'CAD',
  tags = [],
  friendsGoing = [],
  comingSolo,
  href,
  badge,
  coverUrl,
  community,
  pinned = true,
}: EventCardProps) {
  const part = (opts: Intl.DateTimeFormatOptions) => formatInZone(startsAt, timeZone, opts);
  const price =
    priceCents === null
      ? t('event.free')
      : new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(priceCents / 100);
  const [firstFriend] = friendsGoing;
  const pin = pinning(href ?? title);

  return (
    <article
      className={`relative flex w-full flex-col gap-4 rounded-hand bg-surface p-4 shadow-card has-[a:focus-visible]:outline-3 has-[a:focus-visible]:outline-info ${
        pinned
          ? `${pin.tilt} transition-transform duration-200 ease-out motion-safe:hover:rotate-0`
          : ''
      }`}
    >
      {pinned && <Fastener tape={pin.tape} />}
      {coverUrl && (
        // A polaroid: the photo sits inside the paper margin.
        // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
        <img
          src={coverUrl}
          alt=""
          className="aspect-[16/9] w-full rounded-sm bg-surface-muted object-cover"
        />
      )}
      <div className="flex gap-4">
        <div className="flex w-16 shrink-0 flex-col items-center justify-center rounded-sm bg-note py-2 text-text">
          <span className="text-xs font-bold uppercase">{part({ weekday: 'short' })}</span>
          <span className="font-heading text-2xl leading-none font-bold">
            {part({ day: 'numeric' })}
          </span>
          <span className="text-xs">{part({ month: 'short' })}</span>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          {badge && (
            <span
              className={`self-start rounded-pill px-2 py-0.5 text-xs font-semibold ${BADGE_TONES[badge.tone]}`}
            >
              {badge.label}
            </span>
          )}
          <h3 className="text-lg leading-snug font-semibold text-text">
            {href ? (
              // The link covers the card, so the whole card is one tap target.
              <Link
                href={href}
                className="outline-none after:absolute after:inset-0 after:content-['']"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>
          <p className="text-sm text-text-muted">
            {part({ hour: 'numeric', minute: '2-digit' })} · {price}
          </p>
          <p className="flex items-center gap-1 text-sm text-text-muted">
            <MapPin aria-hidden weight="fill" className="size-4 shrink-0 text-pin" />
            <span className="truncate">
              {place}
              {neighbourhood && `, ${neighbourhood}`}
            </span>
          </p>
          {community && (
            <p className="truncate text-sm font-medium text-accent-pressed">
              {t('event.inCommunity', { name: community })}
            </p>
          )}
        </div>
      </div>

      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag}
              className="rounded-pill bg-surface-muted px-2.5 py-1 text-xs font-medium text-text"
            >
              {tag}
            </li>
          ))}
        </ul>
      )}

      <SpotsBar {...spots} mode={priceCents === null ? 'free' : 'threshold'} />

      {(firstFriend || comingSolo) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-muted">
          {firstFriend && (
            <span className="flex items-center gap-2">
              <AvatarStack people={friendsGoing} />
              {t('event.friendsGoing', { name: firstFriend.name, count: friendsGoing.length - 1 })}
            </span>
          )}
          {!!comingSolo && (
            <span className="flex items-center gap-1">
              <UsersThree aria-hidden className="size-4" />
              {t('event.comingSolo', { count: comingSolo })}
            </span>
          )}
        </div>
      )}

      {priceCents !== null && <p className="text-xs text-text-muted">{t('event.chargeNotice')}</p>}
    </article>
  );
}
