'use client';

import { useId, useState } from 'react';
import { ShareNetwork } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { ShareButtons } from '@/components/share-buttons';

/** The phone's own share sheet where there is one, otherwise the usual ways to send the link. */
export function SharePlan({ url, title }: { url: string; title: string }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  async function share() {
    if (open || !('share' in navigator)) return setOpen(!open);
    try {
      await navigator.share({ title, text: t('event.shareText', { title }), url });
    } catch (e) {
      // Closing the sheet is an answer. Anything else means it never opened.
      if ((e as Error).name !== 'AbortError') setOpen(true);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <Button
        tone="secondary"
        size="lg"
        block
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onPress={share}
      >
        <ShareNetwork aria-hidden className="size-5" />
        {t('joined.share')}
      </Button>
      {open && (
        <div id={panel}>
          <ShareButtons url={url} title={title} />
        </div>
      )}
    </div>
  );
}
