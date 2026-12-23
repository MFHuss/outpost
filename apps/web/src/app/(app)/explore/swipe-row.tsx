'use client';

import type { ComponentProps, FocusEvent } from 'react';

/**
 * Browsers leave a half-hidden link where it is when Tab reaches it, so bring the whole chip or
 * card into view. Only for the keyboard: moving under a finger would make a tap miss.
 */
function show({ target }: FocusEvent) {
  if (!target.matches(':focus-visible')) return;
  (target.closest('li') ?? target).scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const ROW =
  // The padding leaves room for the focus rings, which a scroller would cut off.
  '-mx-4 -my-2 flex scroll-px-4 overflow-x-auto px-4 py-2';

/** Cards in a row that scrolls sideways on a narrow page. */
export function SwipeList({ className = '', ...props }: ComponentProps<'ul'>) {
  return <ul {...props} onFocus={show} className={`${ROW} ${className}`} />;
}

/** The same for a row of links. */
export function SwipeNav({ className = '', ...props }: ComponentProps<'nav'>) {
  return <nav {...props} onFocus={show} className={`${ROW} ${className}`} />;
}
