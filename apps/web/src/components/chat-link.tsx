'use client';

import { useState, type Ref } from 'react';
import { ChatsCircle } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { chatLinkType, type ChatLinkType } from '@outpost/validation';
import { safeExternalHref } from '@/lib/safe-href';
import { paperStyles } from './surfaces';
import { Button } from './button';
import { buttonStyles } from './button-styles';
import { useSwapFocus } from './swap-focus';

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
  ref,
}: {
  type: ChatLinkType;
  href: string;
  onContinue?: () => void;
  onCancel?: () => void;
  /** Takes focus when the notice replaces the link. */
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby="chat-notice-title"
      className={paperStyles('paper', 'flex flex-col gap-3 p-5')}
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
  const { trigger, panel } = useSwapFocus<HTMLDivElement, HTMLAnchorElement>(open);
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
        ref={panel}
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
      ref={trigger}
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
