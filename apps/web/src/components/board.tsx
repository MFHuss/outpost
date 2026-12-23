import type { ElementType, ReactNode } from 'react';
import { Fastener, pinning } from './pinning';

/**
 * The Corkboard building blocks for screens (ADR 0028). Pages sit on the cork; what
 * they hold is paper. Paper that holds controls or long text stays straight; only
 * cards and photos get a tilt and a fastener (see pinning.tsx).
 */

const PAPER_TONES = {
  /** Plain paper: forms, settings groups, the event page's details. */
  paper: 'bg-surface text-text',
  /** A sticky note: hints and nudges ("New here?"). */
  note: 'bg-note text-text',
  /** A muted slip: banners and quiet statuses. */
  slip: 'bg-surface-muted text-text',
};

export const paperStyles = (tone: keyof typeof PAPER_TONES = 'paper', className = '') =>
  `rounded-hand shadow-card ${PAPER_TONES[tone]} ${className}`;

/** A straight sheet of paper on the board. */
export function Paper({
  as: Tag = 'div',
  tone = 'paper',
  className = 'p-5',
  children,
  ...rest
}: {
  as?: ElementType;
  tone?: keyof typeof PAPER_TONES;
  className?: string;
  children: ReactNode;
} & Record<string, unknown>) {
  return (
    <Tag className={paperStyles(tone, className)} {...rest}>
      {children}
    </Tag>
  );
}

/**
 * A page title, written on the board in marker with a highlighter stroke under it.
 * The stroke is decoration and sits below the letters, so the text pair stays ink
 * on cork.
 */
export function PageTitle({
  children,
  kicker,
  className = '',
}: {
  children: ReactNode;
  /** A short line above the title, in the body face (e.g. the date). */
  kicker?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {kicker && <p className="text-sm font-bold text-accent-pressed">{kicker}</p>}
      <h1 className="text-3xl leading-tight font-bold text-text sm:text-4xl">{children}</h1>
      <span aria-hidden className="mt-1 h-2 w-16 -rotate-1 rounded-pill bg-highlight" />
    </div>
  );
}

/**
 * A section heading on the board. 20px, so Shantell Sans reads well (ADR 0028: the
 * heading face from 18px up). Pass `id` to label the section.
 */
export function SectionHeading({
  id,
  icon,
  children,
  action,
}: {
  id?: string;
  icon?: ReactNode;
  children: ReactNode;
  /** A link at the end of the line, e.g. "See all". */
  action?: ReactNode;
}) {
  return (
    <div className="flex items-end justify-between gap-3 border-b-2 border-dashed border-border-strong pb-1.5">
      <h2 id={id} className="flex items-center gap-2 text-xl font-bold text-text">
        {icon}
        {children}
      </h2>
      {action}
    </div>
  );
}

/**
 * A photo pinned to the board as a polaroid: a paper margin, a tilt chosen from
 * `pinKey`, and tape. Photos count as cards, so they may tilt (ADR 0028).
 */
const ASPECTS = {
  wide: 'aspect-[16/9]',
  square: 'aspect-square',
};

export function Polaroid({
  src,
  pinKey,
  caption,
  className = '',
  alt = '',
  aspect = 'wide',
  lazy = false,
  onError,
}: {
  src: string;
  pinKey: string;
  caption?: ReactNode;
  className?: string;
  /** Empty (decorative) unless the photo says something the page doesn't. */
  alt?: string;
  aspect?: keyof typeof ASPECTS;
  /** Fetch it only when it nears the screen: photos in a list, not a page's cover. */
  lazy?: boolean;
  /** A signed link that ran out, for instance (event recaps). */
  onError?: () => void;
}) {
  const pin = pinning(pinKey);
  return (
    <figure
      className={`relative rounded-sm bg-surface p-2.5 pb-3 shadow-card ${pin.tilt} ${className}`}
    >
      <Fastener tape />
      {/* eslint-disable-next-line @next/next/no-img-element -- our CDN or a signed private link, already resized; never through the image optimizer */}
      <img
        loading={lazy ? 'lazy' : undefined}
        decoding="async"
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={onError}
        className={`${ASPECTS[aspect]} w-full bg-surface-muted object-cover`}
      />
      {caption && (
        <figcaption className="px-1 pt-2 font-heading text-lg text-text">{caption}</figcaption>
      )}
    </figure>
  );
}

/** A quiet "nothing here yet" note on the board. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className={paperStyles('paper', 'border-2 border-dashed border-border p-5 text-text-muted')}>
      {children}
    </p>
  );
}
