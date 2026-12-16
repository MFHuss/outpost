'use client';

import { useEffect, useRef } from 'react';

/**
 * For a button that swaps itself for an inline confirm or form ("Block Sam?",
 * "Cancel this event"). The pressed button unmounts, so focus would fall to the
 * page and a screen reader would say nothing. When `open` turns on, focus moves
 * to the panel (give it tabIndex={-1} and a name); when it turns off, focus goes
 * back to the trigger, if it is still there.
 */
export function useSwapFocus<
  P extends HTMLElement = HTMLDivElement,
  T extends HTMLElement = HTMLButtonElement,
>(open: boolean) {
  const trigger = useRef<T>(null);
  const panel = useRef<P>(null);
  const was = useRef(open);
  useEffect(() => {
    if (open && !was.current) panel.current?.focus();
    if (!open && was.current) trigger.current?.focus();
    was.current = open;
  }, [open]);
  return { trigger, panel };
}
