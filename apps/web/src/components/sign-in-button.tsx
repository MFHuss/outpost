'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import type { VariantProps } from 'tailwind-variants';
import { Button } from './button';
import type { buttonStyles } from './button-styles';

/**
 * Sign in, then come back: to `next`, or to this page. The way back goes in the form body, not
 * the URL, so an invite token in it stays out of request logs and history (the sign-in route
 * keeps it in the httpOnly op_next cookie). A plain form post, so it works without JavaScript.
 */
export function SignInButton({
  next,
  children,
  ...style
}: { next?: string; children: ReactNode } & VariantProps<typeof buttonStyles>) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const back = next ?? `${pathname}${search ? `?${search}` : ''}`;
  return (
    <form action="/auth/sign-in" method="post" className={style.block ? 'w-full' : undefined}>
      <input type="hidden" name="next" value={back} />
      <Button type="submit" {...style}>
        {children}
      </Button>
    </form>
  );
}
