// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Avatar } from './person-chip';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const photo = () => document.querySelector('img');
const maya = (avatarUrl: string) => <Avatar person={{ name: 'Maya Lin', avatarUrl }} />;

describe('Avatar', () => {
  it('falls back to initials when the photo fails, and tries a new photo', () => {
    const { rerender } = render(maya('https://cdn.test/a.webp'));
    expect(screen.queryByText('ML')).toBeNull();
    fireEvent.error(photo()!);
    expect(screen.getByText('ML')).toBeTruthy();
    expect(photo()).toBeNull();
    rerender(maya('https://cdn.test/b.webp'));
    expect(photo()).toBeTruthy();
  });

  it('asks again for a photo that failed before the script ran', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0);
    const asked = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');
    render(maya('https://cdn.test/a.webp'));
    expect(asked).toHaveBeenCalledWith('https://cdn.test/a.webp');
  });
});
