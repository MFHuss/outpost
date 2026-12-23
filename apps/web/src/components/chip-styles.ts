/**
 * Filter chips and tags: paper slips with a pencil edge, never tilted (they are
 * controls). The chosen one turns ink-dark. A plain function so server and client
 * components share it.
 */
export function chipStyles(on = false, className = '') {
  return [
    'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border-2 px-3.5 text-sm font-bold',
    // outline-solid: outline-none sets the ring's style to none otherwise. Not
    // outline-hidden: in forced colours that draws an outline on every chip, all the time.
    'outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
    on
      ? 'border-inverse bg-inverse text-on-inverse'
      : 'border-border-strong bg-surface text-text hover:bg-surface-muted',
    className,
  ].join(' ');
}

/** A small read-only tag on a card or page (not a control). */
export const tagStyles =
  'inline-block rounded-sm border border-border-strong bg-surface-muted px-2 py-0.5 text-xs font-bold text-text';
