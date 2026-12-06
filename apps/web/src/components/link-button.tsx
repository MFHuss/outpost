import Link from 'next/link';
import type { ComponentProps } from 'react';
import type { VariantProps } from 'tailwind-variants';
import { buttonStyles } from './button-styles';

type Props = ComponentProps<typeof Link> & VariantProps<typeof buttonStyles>;

/** A link that looks like a button, for navigation (a real <a>, so it works without JS). */
export function LinkButton({ tone, size, block, className, ...props }: Props) {
  return (
    <Link
      {...props}
      className={buttonStyles({
        tone,
        size,
        block,
        className: `${className ?? ''} focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info`,
      })}
    />
  );
}
