import { tv } from 'tailwind-variants';

/** Shared by <Button> (client) and <LinkButton> (server), so it lives outside 'use client'. */
export const buttonStyles = tv({
  base: [
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-pill px-5',
    'font-body text-base font-bold transition-colors duration-150',
    // Not outline-hidden: in forced colours it outlines every button all the time.
    // outline-none (and outline-hidden) set --tw-outline-style to none, and
    // outline-3 draws with that style, so the ring needs outline-solid too.
    // data-[focus-visible] is React Aria's <Button>; :focus-visible covers links.
    'outline-none data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-info',
    'focus-visible:outline-solid',
    'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
  ],
  variants: {
    tone: {
      // One filled button per screen (design-system.md): primary is for the main action only.
      // [a&]:hover: covers links, data-[hovered] React Aria's <Button>.
      primary:
        'bg-accent text-on-accent [a&]:hover:bg-accent-pressed data-[hovered]:bg-accent-pressed data-[pressed]:bg-accent-pressed',
      secondary:
        'border-[1.5px] border-border-strong bg-surface-raised text-text [a&]:hover:bg-surface-muted data-[hovered]:bg-surface-muted data-[pressed]:bg-surface-muted',
      // The green outline, for joining from a card: "I'm in too", "Count me in".
      line: 'border-[1.5px] border-accent bg-surface text-accent-pressed [a&]:hover:bg-accent-surface data-[hovered]:bg-accent-surface data-[pressed]:bg-accent-surface',
      quiet:
        'text-accent-pressed underline decoration-from-font underline-offset-4 [a&]:hover:decoration-2 data-[hovered]:decoration-2',
    },
    size: {
      md: '',
      lg: 'min-h-13 px-6 text-[1.0625rem]',
    },
    block: { true: 'w-full' },
  },
  defaultVariants: { tone: 'primary', size: 'md' },
});
