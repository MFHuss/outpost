// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Arrival } from './arrival';
import { CommitBar } from './commit-bar';

let report: (shown: boolean) => void;
beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        report = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = (join: ReactNode) =>
  render(
    <>
      <section id="join" tabIndex={-1}>
        {join}
      </section>
      <CommitBar price="$33 all in" note="No charge unless it happens." label="Count me in" />
    </>,
  );
const link = () => screen.getByRole('link', { name: 'Count me in' });

it('goes to the first control that can be used, or to the section when there is none', () => {
  page(
    <>
      <input type="hidden" />
      <button disabled>Full</button>
      <button>Save card</button>
    </>,
  );
  fireEvent.click(link());
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save card' }));
  cleanup();

  page(<p>Nothing to press</p>);
  fireEvent.click(link());
  expect(document.activeElement).toBe(document.getElementById('join'));
});

it('steps aside while the join section is on screen', () => {
  page(<button>Join</button>);
  const hidden = () => document.querySelector('[data-commit-bar]')!.classList.contains('invisible');
  expect(hidden()).toBe(false);
  act(() => report(true));
  expect(hidden()).toBe(true);
  act(() => report(false));
  expect(hidden()).toBe(false);
});

it('leaves no trace of an arrival note the API did not send', () => {
  const { container, rerender } = render(<Arrival note={null} hostName="Sam" upcoming />);
  expect(container.innerHTML).toBe('');
  rerender(<Arrival note="I'm on the platform in an orange toque." hostName="Sam" upcoming />);
  expect(screen.getByText('Sam, your host')).toBeTruthy();
});
