'use client';

import { useState, useSyncExternalStore } from 'react';
import { Check, Copy, ShareNetwork, TelegramLogo, WhatsappLogo } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { telegramShareUrl, whatsAppShareUrl } from '@outpost/validation';
import { Button } from './button';
import { buttonStyles } from './button-styles';

/**
 * Screen 4.11. The OS share sheet where there is one; copy, WhatsApp and Telegram
 * everywhere (ADR 0047: links only, the person sends it from their own app).
 */
export function ShareButtons({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  // False on the server, the real answer in the browser.
  const canShare = useSyncExternalStore(
    () => () => {},
    () => 'share' in navigator,
    () => false,
  );
  const text = t('event.shareText', { title });

  return (
    // max-w-full: at twice the text size "Send on WhatsApp" is 2px wider than a 320px page.
    <div className="flex flex-wrap gap-2 *:max-w-full [&_svg]:shrink-0">
      {canShare && (
        <Button
          tone="secondary"
          onPress={() => navigator.share({ title, text, url }).catch(() => {})}
        >
          <ShareNetwork aria-hidden className="size-5" />
          {t('event.share')}
        </Button>
      )}
      <Button
        tone="secondary"
        onPress={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        }}
      >
        {copied ? (
          <Check aria-hidden className="size-5" />
        ) : (
          <Copy aria-hidden className="size-5" />
        )}
        <span aria-live="polite">{copied ? t('event.copied') : t('event.copyLink')}</span>
      </Button>
      <a
        href={whatsAppShareUrl(text, url)}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonStyles({
          tone: 'secondary',
          className:
            'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
        })}
      >
        <WhatsappLogo aria-hidden className="size-5" />
        {t('event.shareWhatsApp')}
      </a>
      <a
        href={telegramShareUrl(text, url)}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonStyles({
          tone: 'secondary',
          className:
            'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
        })}
      >
        <TelegramLogo aria-hidden className="size-5" />
        {t('event.shareTelegram')}
      </a>
    </div>
  );
}
