'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

const never = () => () => {};

/**
 * Takes the focus once, when an action in the app led here: the button they pressed is gone, and
 * this is the answer to it. Reading it out is the focus's job, so it is not a live region as
 * well. A page loaded from its address (a reload, a bookmark) starts at the top like any other.
 */
export function FocusOnArrival({
  as: Tag,
  scroll = false,
  forget,
  className,
  children,
}: {
  as: 'h1' | 'p';
  /** Bring it into view. Off for a title at the top, so going back keeps the scroll position. */
  scroll?: boolean;
  /** A query parameter to drop from the address, so a reload doesn't say it again. */
  forget?: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLParagraphElement & HTMLHeadingElement>(null);
  // True only while React takes over a page the server sent; kept from the first render.
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true,
  );
  const [loaded] = useState(hydrating);
  useEffect(() => {
    const el = ref.current;
    // Focus is nowhere in particular (the page, or <main> after a click), not on a control.
    if (!loaded && el && (document.activeElement?.contains(el) ?? true)) {
      el.focus({ preventScroll: !scroll });
    }
    if (forget) {
      const url = new URL(window.location.href);
      url.searchParams.delete(forget);
      window.history.replaceState(window.history.state, '', url);
    }
  }, [loaded, scroll, forget]);
  return (
    <Tag ref={ref} tabIndex={-1} className={className}>
      {children}
    </Tag>
  );
}
