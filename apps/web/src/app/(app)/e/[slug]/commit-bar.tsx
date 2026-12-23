'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { buttonStyles } from '@/components/button-styles';
import type { CommitBarText } from '@outpost/validation';

const CONTROLS = 'a[href], button, input:not([type="hidden"]), select, textarea';

/** The first thing in the join section that can be used, or the section itself. */
function firstControl(join: HTMLElement): HTMLElement {
  const usable = [...join.querySelectorAll<HTMLElement>(CONTROLS)].find(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled'),
  );
  return usable ?? join;
}

/**
 * On a phone, the price and a way to the join section, at the foot of the screen until that
 * section is on it. A link, not a second copy of the join: it works before the page's script has
 * loaded, and nothing is announced twice.
 *
 * Sticky, not fixed: it is the last thing in the page's column and comes to rest there, so it
 * never covers the footer. In a short window (a phone on its side), or at twice the text size, it
 * stays at rest there: it would take too much of the screen.
 */
export function CommitBar({ price, note, label }: CommitBarText) {
  const [joinShown, setJoinShown] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  // Whatever takes keyboard focus is scrolled clear of the bar, by its real height and only where
  // it sticks. Also while it has stepped aside: it comes back as soon as focus leaves the join
  // section, over what was just scrolled to.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => {
      const { position, display } = getComputedStyle(el);
      const sticks = position === 'sticky' && display !== 'none';
      root.style.scrollPaddingBottom = sticks ? `${el.offsetHeight + 8}px` : '';
    };
    measure();
    const sizes = 'ResizeObserver' in window ? new ResizeObserver(measure) : null;
    sizes?.observe(el);
    // A window that only gets shorter or taller changes whether it sticks, not its size.
    window.addEventListener('resize', measure);
    return () => {
      sizes?.disconnect();
      window.removeEventListener('resize', measure);
      root.style.scrollPaddingBottom = '';
    };
  }, []);

  useEffect(() => {
    const join = document.getElementById('join');
    if (!join || !('IntersectionObserver' in window)) return;
    // Not on screen while it is only behind the header or this bar.
    const watcher = new IntersectionObserver(
      (entries) => setJoinShown(entries.at(-1)!.isIntersecting),
      { rootMargin: '-100px 0px -100px 0px' },
    );
    watcher.observe(join);
    return () => watcher.disconnect();
  }, []);

  function goToJoin(e: MouseEvent) {
    const join = document.getElementById('join');
    if (!join) return;
    // The address stays as it is: it may hold an invite.
    e.preventDefault();
    join.scrollIntoView({ block: 'start' });
    firstControl(join).focus();
  }

  return (
    <div
      ref={bar}
      data-commit-bar
      className={`bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface-raised px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-8 md:px-8 @min-[17rem]:[@media(min-height:30rem)]:sticky @min-[58rem]:hidden ${
        joinShown ? 'invisible' : ''
      }`}
    >
      <p className="flex max-w-[7.5rem] sm:max-w-none min-w-0 flex-col">
        <span className="text-lg leading-tight font-bold text-text">{price}</span>
        <span className="text-caption leading-snug text-text-muted">{note}</span>
      </p>
      <a
        href="#join"
        onClick={goToJoin}
        className={buttonStyles({ size: 'lg', className: 'min-w-0 flex-1 basis-34 text-center' })}
      >
        {label}
      </a>
    </div>
  );
}
