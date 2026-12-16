import { focusManager as focus } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { connectAppFocus } from './app-focus';

describe('connectAppFocus', () => {
  it('tells TanStack Query the app is focused only while it is in the foreground', () => {
    let listener: ((state: string) => void) | undefined;
    const remove = vi.fn();
    const appState = {
      addEventListener: vi.fn((_type: 'change', l: (state: string) => void) => {
        listener = l;
        return { remove };
      }),
    };
    const seen: boolean[] = [];
    const off = focus.subscribe((focused) => seen.push(focused));
    connectAppFocus(focus, appState);

    listener?.('background');
    expect(focus.isFocused()).toBe(false);
    listener?.('active');
    expect(focus.isFocused()).toBe(true);
    expect(seen).toEqual([false, true]);
    off();
    expect(remove).toHaveBeenCalled();
  });
});
