// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useKeepFocusInList } from './swap-focus';

afterEach(cleanup);

function Cards({ names }: { names: string[] }) {
  const list = useKeepFocusInList<HTMLDivElement>(names);
  return (
    <div ref={list}>
      <button>Add a card</button>
      {names.length ? (
        <ul>
          {names.map((n) => (
            <li key={n}>
              <button>Remove {n}</button>
            </li>
          ))}
        </ul>
      ) : (
        <p data-list-empty tabIndex={-1}>
          No saved cards
        </p>
      )}
    </div>
  );
}

const button = (name: string) => screen.getByRole('button', { name });

describe('useKeepFocusInList', () => {
  it('moves focus to the next row when the focused row goes', () => {
    const { rerender } = render(<Cards names={['Visa', 'Mastercard', 'Amex']} />);
    button('Remove Mastercard').focus();
    rerender(<Cards names={['Visa', 'Amex']} />);
    expect(document.activeElement).toBe(button('Remove Amex'));
  });

  it('moves to the row before when the last row goes', () => {
    const { rerender } = render(<Cards names={['Visa', 'Amex']} />);
    button('Remove Amex').focus();
    rerender(<Cards names={['Visa']} />);
    expect(document.activeElement).toBe(button('Remove Visa'));
  });

  it('moves to the empty message when no row is left', () => {
    const { rerender } = render(<Cards names={['Visa']} />);
    button('Remove Visa').focus();
    rerender(<Cards names={[]} />);
    expect(document.activeElement?.textContent).toBe('No saved cards');
  });

  it('forgets the row once the person has moved on, so a later change does not pull focus', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Elsewhere';
    document.body.append(outside);
    const { rerender } = render(<Cards names={['Visa', 'Mastercard', 'Amex']} />);
    button('Remove Mastercard').focus();
    // The row goes while focus is already somewhere else on the page.
    outside.focus();
    rerender(<Cards names={['Visa', 'Amex']} />);
    expect(document.activeElement).toBe(outside);
    // Focus later drops to the page and an unrelated change comes in.
    outside.blur();
    rerender(<Cards names={['Visa']} />);
    expect(document.activeElement).toBe(document.body);
    outside.remove();
  });

  it('leaves focus alone when it is outside the rows', () => {
    const { rerender } = render(<Cards names={['Visa', 'Amex']} />);
    button('Add a card').focus();
    rerender(<Cards names={['Amex']} />);
    expect(document.activeElement).toBe(button('Add a card'));
  });
});
