'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Camera, Trash } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { Button } from './button';

type Purpose = 'avatar' | 'event_cover' | 'community_cover';

const MAX_EDGE = 1600;
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Re-encodes the photo in the browser: at most 1600 px on the long edge, JPEG.
 * That keeps uploads small and drops EXIF data, including GPS location.
 */
async function prepare(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.86),
  );
}

export interface PhotoValue {
  mediaId: string;
  /** Set once moderation approves it. */
  url: string | null;
  status: 'pending' | 'approved' | 'rejected';
}

/**
 * Upload, then show the photo once it passes moderation. The parent stores the
 * media id; the API only accepts photos the person uploaded themselves.
 */
export function PhotoUpload({
  purpose,
  value,
  onChange,
  label,
  help,
  shape = 'wide',
}: {
  purpose: Purpose;
  value: PhotoValue | null;
  onChange: (value: PhotoValue | null) => void;
  label: string;
  help?: string;
  shape?: 'round' | 'wide';
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The photo this component last uploaded and still shows. A check that comes
  // back after the person removed or replaced it must not put it back.
  const current = useRef<string | null>(null);
  const labelId = useId();
  useEffect(
    () => () => {
      current.current = null;
    },
    [],
  );

  async function poll(mediaId: string) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      if (current.current !== mediaId) return;
      const res = await fetch(`/api/media/${mediaId}`);
      if (!res.ok || current.current !== mediaId) return;
      const m = (await res.json()) as {
        status: PhotoValue['status'];
        url: string | null;
        rejection?: 'too_many_pixels' | null;
      };
      if (current.current !== mediaId) return;
      if (m.status !== 'pending') {
        onChange({ mediaId, url: m.url, status: m.status });
        if (m.status === 'rejected') {
          setError(t(m.rejection === 'too_many_pixels' ? 'photo.tooManyPixels' : 'photo.rejected'));
        }
        return;
      }
    }
  }

  async function upload(file: File) {
    setError(undefined);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
      return setError(t('photo.wrongType'));
    setBusy(true);
    try {
      const blob = await prepare(file);
      if (blob.size > MAX_BYTES) return setError(t('photo.tooBig'));
      const ticket = await fetch('/api/media', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purpose, contentType: 'image/jpeg', byteSize: blob.size }),
      });
      if (!ticket.ok) throw new Error('ticket');
      const { mediaId, uploadUrl } = (await ticket.json()) as {
        mediaId: string;
        uploadUrl: string;
      };
      const put = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg' },
        body: blob,
      });
      if (!put.ok) throw new Error('put');
      const done = await fetch(`/api/media/${mediaId}/complete`, { method: 'POST' });
      if (!done.ok) throw new Error('complete');
      const m = (await done.json()) as { status: PhotoValue['status']; url: string | null };
      current.current = mediaId;
      onChange({ mediaId, url: m.url, status: m.status === 'approved' ? 'approved' : 'pending' });
      if (m.status !== 'approved') void poll(mediaId);
    } catch {
      setError(t('photo.failed'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  const frame =
    shape === 'round' ? 'size-24 rounded-pill' : 'aspect-[16/9] w-full max-w-md rounded-lg';

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-semibold text-text">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={`${frame} flex items-center justify-center overflow-hidden bg-surface-muted`}
        >
          {value?.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
            <img src={value.url} alt="" className="size-full object-cover" />
          ) : (
            <Camera aria-hidden className="size-8 text-text-muted" />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            // Opened only by the button below; hidden from everyone, not just the eye.
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <Button tone="secondary" isDisabled={busy} onPress={() => input.current?.click()}>
            {busy ? t('photo.uploading') : value ? t('photo.change') : t('photo.add')}
          </Button>
          {value && (
            <Button
              tone="quiet"
              className="self-start px-0"
              onPress={() => {
                current.current = null;
                onChange(null);
              }}
            >
              <Trash aria-hidden className="size-4" />
              {t('photo.remove')}
            </Button>
          )}
        </div>
      </div>
      {/* The live region stays in the accessibility tree (sr-only, never display:none),
          so the checking message is announced when it appears; the visible copy is
          hidden from screen readers so it isn't read twice. */}
      <p role="status" className="sr-only">
        {value?.status === 'pending' ? t('photo.checking') : ''}
      </p>
      {value?.status === 'pending' && (
        <p aria-hidden className="text-sm text-text-muted">
          {t('photo.checking')}
        </p>
      )}
      {help && !error && value?.status !== 'pending' && (
        <p className="text-sm text-text-muted">{help}</p>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
