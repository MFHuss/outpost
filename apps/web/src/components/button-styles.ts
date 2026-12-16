import { tv } from 'tailwind-variants';

/** Shared by <Button> (client) and <LinkButton> (server), so it lives outside 'use client'. */
export const buttonStyles = tv({
  base: [
    // Controls are never tilted or taped (ADR 0028): a plain shape, set in the body face.
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-5',
    'font-body text-base font-bold transition-[color,background-color,border-color,box-shadow,translate] duration-150',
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
      // One accent per screen (design-system.md): primary is for the main action only.
      // A flat 2px shadow, like paper off the board; pressing pushes it down.
      primary:
        'bg-accent text-on-accent shadow-card data-[hovered]:bg-accent-pressed data-[pressed]:translate-y-0.5 data-[pressed]:bg-accent-pressed data-[pressed]:shadow-none',
      secondary:
        'border-2 border-border-strong bg-surface text-text data-[hovered]:bg-surface-muted data-[pressed]:bg-surface-muted',
      quiet: 'text-accent-pressed underline-offset-4 data-[hovered]:underline',
    },
    size: {
      md: '',
      lg: 'min-h-13 px-6 text-lg',
    },
    block: { true: 'w-full' },
  },
  defaultVariants: { tone: 'primary', size: 'md' },
});
