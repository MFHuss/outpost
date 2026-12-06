'use client';

import { useRef, useState, useTransition } from 'react';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { PhotoUpload, type PhotoValue } from '@/components/photo-upload';
import { setAvatar } from '../../social-actions';

/** The current photo; the profile carries its URL and status but not its media id. */
function initial(profile: Schemas['ProfileDto']): PhotoValue | null {
  if (profile.avatarUrl) return { mediaId: '', url: profile.avatarUrl, status: 'approved' };
  if (profile.avatarStatus === 'pending') return { mediaId: '', url: null, status: 'pending' };
  return null;
}

/** Screen 9.1 photo. Saves as soon as an upload finishes or the photo is removed. */
export function AvatarField({ profile }: { profile: Schemas['ProfileDto'] }) {
  const [value, setValue] = useState(() => initial(profile));
  // The upload's moderation poll calls back later; only save when the photo itself changes.
  const saved = useRef<string | null>(value ? '' : null);
  const [error, setError] = useState<string>();
  const [, start] = useTransition();

  const onChange = (next: PhotoValue | null) => {
    setValue(next);
    const id = next?.mediaId ?? null;
    if (id === saved.current || next?.status === 'rejected') return;
    saved.current = id;
    start(async () => {
      const res = await setAvatar(next?.mediaId ?? null);
      setError(res.error && tDynamic(res.error));
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <PhotoUpload
        purpose="avatar"
        shape="round"
        value={value}
        onChange={onChange}
        label={t('you.photoLabel')}
        help={t('photo.avatarHelp')}
      />
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
