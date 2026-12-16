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

/**
 * For a list whose rows remove themselves (Remove card, Remove from crew). The
 * row that had focus unmounts, so focus would fall to the top of the page. When
 * `items` changes and the row that last had focus is gone, focus moves to the
 * first control in the row now at that position (the next one, or the last), or
 * to the list's empty message (mark it `data-list-empty` with tabIndex={-1}), or
 * to the container (give it tabIndex={-1} and a name). Focus elsewhere on the
 * page is left alone.
 */
export function useKeepFocusInList<R extends HTMLElement = HTMLElement>(items: unknown) {
  const root = useRef<R>(null);
  const last = useRef<{ el: HTMLElement; index: number } | null>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onFocus = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      const row = target.closest('li');
      last.current =
        row && el.contains(row)
          ? { el: target, index: [...el.querySelectorAll('li')].indexOf(row) }
          : null;
    };
    el.addEventListener('focusin', onFocus);
    return () => el.removeEventListener('focusin', onFocus);
  }, []);

  useEffect(() => {
    const el = root.current;
    const was = last.current;
    if (!el || !was || was.el.isConnected) return;
    // The row is gone either way: forget it, so a later change can't act on it.
    last.current = null;
    // Someone moved on while the action ran: don't pull them back.
    const active = el.ownerDocument.activeElement;
    if (active && active !== el.ownerDocument.body) return;
    const rows = [...el.querySelectorAll('li')];
    const row = rows[Math.min(was.index, rows.length - 1)];
    const control = row?.querySelector<HTMLElement>('button:not(:disabled), a[href]');
    (control ?? el.querySelector<HTMLElement>('[data-list-empty]') ?? el).focus();
  }, [items]);

  return root;
}
