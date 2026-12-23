/**
 * Filter chips: pills you can press. The chosen one is green, with aria-current or a
 * pressed state set by whoever renders it. A plain function so server and client
 * components share it.
 */
export function chipStyles(on = false, className = '') {
  return [
    'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill border-[1.5px] px-4 text-sm font-bold',
    // outline-solid: outline-none sets the ring's style to none otherwise. Not
    // outline-hidden: in forced colours that draws an outline on every chip, all the time.
    'outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
    on
      ? 'border-accent bg-accent-surface text-accent-pressed'
      : 'border-border-strong bg-surface-raised text-text hover:bg-surface-muted',
    className,
  ].join(' ');
}

/** A short state beside a name or an amount: "Default", "Paid". Add a background and a text colour. */
export const badgeStyles =
  'inline-flex min-h-6 items-center rounded-pill px-2.5 text-caption font-semibold forced-colors:border';

/**
 * A title in a list that is a link and may take two lines, where the tap-link utility's margins
 * would pull it over its neighbours. The 44 px target is drawn round the words instead.
 */
export const titleLink =
  "relative self-start font-semibold wrap-anywhere text-text underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] hover:underline";

/** A small read-only tag on a card or page (not a control). */
export const tagStyles =
  'inline-flex min-h-7 items-center rounded-pill bg-accent-surface px-3 text-caption font-semibold text-accent-pressed';
