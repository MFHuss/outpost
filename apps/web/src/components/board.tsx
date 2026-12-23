import type { ElementType, ReactNode } from 'react';

/**
 * The building blocks for screens (ADR 0062): a sand page, flat warm-white cards with
 * a hairline edge, photos with rounded corners. The file keeps its old name until the
 * clean-up (X1).
 */

const PAPER_TONES = {
  /** A card: forms, settings groups, the event page's details. */
  paper: 'border border-border bg-surface text-text',
  /** A hint from Outpost ("New here?"). Not the yellow note: that is <Note>. */
  note: 'bg-accent-surface text-text',
  /** A muted slip: banners and quiet statuses. */
  slip: 'bg-surface-muted text-text',
};

export const paperStyles = (tone: keyof typeof PAPER_TONES = 'paper', className = '') =>
  `rounded-lg ${PAPER_TONES[tone]} ${className}`;

/** A flat card or panel. */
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

/** A page title, with an optional short line above it. */
export function PageTitle({
  children,
  kicker,
  className = '',
}: {
  children: ReactNode;
  /** A short line above the title (e.g. the date). */
  kicker?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {kicker && <p className="text-sm font-semibold text-text-muted">{kicker}</p>}
      {/* wrap-anywhere: at twice the text size "Notifications" alone is wider than a phone. */}
      <h1 className="text-2xl font-bold wrap-anywhere text-text md:text-3xl">{children}</h1>
    </div>
  );
}

/** A section heading. Pass `id` to label the section. */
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
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={id} className="flex items-center gap-2 text-xl font-bold text-text">
        {icon}
        {children}
      </h2>
      {action}
    </div>
  );
}

/**
 * The yellow note: something a person wrote, with their name under it (the host's note,
 * what happens when you arrive). Never for a hint from Outpost, which is
 * <Paper tone="note">. At most two on a screen. It is the one thing that tilts.
 */
export function Note({
  children,
  by,
  wide = false,
}: {
  children: ReactNode;
  by: ReactNode;
  /** For a longer text: what happens on arrival is up to 280 characters. */
  wide?: boolean;
}) {
  return (
    <figure
      className={`${wide ? 'max-w-[300px]' : 'max-w-[236px]'} rotate-(--rotate-note) bg-note px-3.5 pt-2.5 pb-3 text-on-note shadow-note forced-colors:border`}
    >
      <blockquote dir="auto" className="text-[0.9375rem] leading-snug wrap-anywhere">
        {children}
      </blockquote>
      <figcaption dir="auto" className="mt-1 text-caption font-bold text-on-note-muted">
        {by}
      </figcaption>
    </figure>
  );
}

const ASPECTS = {
  wide: 'aspect-[16/9]',
  square: 'aspect-square',
};

/** A photo with rounded corners and an optional caption under it. */
export function Polaroid({
  src,
  caption,
  className = '',
  alt = '',
  aspect = 'wide',
  lazy = false,
  onError,
}: {
  src: string;
  /** Not used since photos are straight; goes in the clean-up (X1). */
  pinKey?: string;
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
  return (
    <figure className={`relative ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- our CDN or a signed private link, already resized; never through the image optimizer */}
      <img
        loading={lazy ? 'lazy' : undefined}
        decoding="async"
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={onError}
        className={`${ASPECTS[aspect]} w-full rounded-lg bg-surface-muted object-cover`}
      />
      {caption && <figcaption className="pt-2 text-base text-text">{caption}</figcaption>}
    </figure>
  );
}

/** A quiet "nothing here yet" sentence. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="text-text-muted">{children}</p>;
}
