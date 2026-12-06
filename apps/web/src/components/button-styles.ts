import { tv } from 'tailwind-variants';

/** Shared by <Button> (client) and <LinkButton> (server), so it lives outside 'use client'. */
export const buttonStyles = tv({
  base: [
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-pill px-5',
    'font-body text-base font-semibold transition-colors duration-150',
    'outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-info',
    'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
  ],
  variants: {
    tone: {
      // One accent per screen (design-system.md): primary is for the main action only.
      primary:
        'bg-accent text-on-accent data-[hovered]:bg-accent-pressed data-[pressed]:bg-accent-pressed',
      secondary:
        'border-2 border-border bg-surface text-text data-[hovered]:border-sand-300 data-[pressed]:bg-surface-muted',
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
