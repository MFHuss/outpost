'use client';

import { useState } from 'react';
import { ChatsCircle } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { chatLinkType, type ChatLinkType } from '@outpost/validation';
import { safeExternalHref } from '@/lib/safe-href';
import { Button } from './button';
import { buttonStyles } from './button-styles';

const SEEN_KEY = 'outpost.chatLinkNoticeSeen';

function seen(link: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]).includes(link);
  } catch {
    return false;
  }
}

function markSeen(link: string) {
  try {
    const list = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[];
    localStorage.setItem(
      SEEN_KEY,
      JSON.stringify([...list.filter((l) => l !== link), link].slice(-50)),
    );
  } catch {
    // Private mode: the notice just shows again next time.
  }
}

/**
 * The notice before someone opens a group chat link (phase 1 spec, section 4).
 * WhatsApp gets the phone number wording; the other apps the softer one.
 */
export function ChatNotice({
  type,
  href,
  onContinue,
  onCancel,
}: {
  type: ChatLinkType;
  href: string;
  onContinue?: () => void;
  onCancel?: () => void;
}) {
  return (
    <div
      role="group"
      aria-labelledby="chat-notice-title"
      className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card"
    >
      <p id="chat-notice-title" className="text-lg font-bold text-text">
        {t('chatLink.noticeTitle')}
      </p>
      <p className="text-text">
        {type.showsPhoneNumbers ? t('chatLink.noticeWhatsApp') : t('chatLink.noticeOther')}
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onContinue}
          className={buttonStyles({
            className:
              'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
          })}
        >
          {t('chatLink.continue', { platform: type.label })}
        </a>
        <Button tone="quiet" onPress={onCancel}>
          {t('chatLink.notNow')}
        </Button>
      </div>
    </div>
  );
}

/**
 * "Keep talking: join the WhatsApp group" (screen 4.13; ADR 0047). Render it only when
 * the API returned a link: the API decides who may see it. The first tap on each link
 * shows the notice; hosts never see the notice for their own link.
 */
export function ChatLinkButton({ link, host }: { link: string; host: boolean }) {
  const [open, setOpen] = useState(false);
  const type = chatLinkType(link);
  const href = safeExternalHref(link);
  if (!type || !href) return null;
  const label = t('chatLink.open', { platform: type.label });
  const className = buttonStyles({
    tone: 'secondary',
    className:
      'self-start focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
  });

  if (open) {
    return (
      <ChatNotice
        type={type}
        href={href}
        onContinue={() => {
          markSeen(link);
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={(e) => {
        if (host || seen(link)) return;
        e.preventDefault();
        setOpen(true);
      }}
    >
      <ChatsCircle aria-hidden className="size-5" />
      {label}
    </a>
  );
}
