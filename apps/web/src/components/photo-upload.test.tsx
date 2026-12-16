// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoUpload, type PhotoValue } from './photo-upload';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let release: () => void = () => {};

beforeEach(() => {
  // jsdom has no image decoding or canvas; the photo is re-encoded before upload.
  vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 600, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage() {},
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['x'], { type: 'image/jpeg' })),
  );
  const moderated = new Promise<void>((r) => (release = r));
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/media') return Response.json({ mediaId: 'A', uploadUrl: 'https://up/A' });
    if (url === 'https://up/A') return new Response(null);
    if (url === '/api/media/A/complete') return Response.json({ status: 'pending', url: null });
    await moderated;
    return Response.json({ status: 'approved', url: 'https://cdn/A.jpg' });
  });
});

const seen: (PhotoValue | null)[] = [];
function Holder() {
  const [value, setValue] = useState<PhotoValue | null>(null);
  return (
    <PhotoUpload
      purpose="event_cover"
      label="Cover photo"
      value={value}
      onChange={(v) => {
        seen.push(v);
        setValue(v);
      }}
    />
  );
}

describe('PhotoUpload', () => {
  it('names the control group and keeps the file input out of the reading order', () => {
    const { container } = render(<Holder />);
    expect(screen.getByRole('group', { name: 'Cover photo' })).toBeTruthy();
    expect(container.querySelector('input[type="file"]')!.hasAttribute('hidden')).toBe(true);
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('does not bring back a photo removed while it was being checked', async () => {
    seen.length = 0;
    const { container } = render(<Holder />);
    const file = new File(['x'], 'cover.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      });
    });
    await waitFor(() => expect(seen.at(-1)?.status).toBe('pending'));

    fireEvent.click(screen.getByRole('button', { name: /remove/i }));
    expect(seen.at(-1)).toBeNull();

    // Moderation answers after the removal.
    release();
    await act(() => new Promise((r) => setTimeout(r, 1700)));
    expect(seen.at(-1)).toBeNull();
  });
});
