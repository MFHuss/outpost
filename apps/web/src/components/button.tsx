'use client';

import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import type { VariantProps } from 'tailwind-variants';
import { buttonStyles } from './button-styles';

export type ButtonProps = AriaButtonProps & VariantProps<typeof buttonStyles>;

export function Button({ tone, size, block, className, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={buttonStyles({ tone, size, block, className: className as string })}
    />
  );
}
