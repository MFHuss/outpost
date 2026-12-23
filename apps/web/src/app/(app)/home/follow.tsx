'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { followCommunity } from '@/app/(app)/social-actions';
import { Button } from '@/components/button';

const Followed = createContext<(name: string) => void>(() => {});

/**
 * Following from Home turns day one into the person's own week, and the button that was
 * pressed goes with it. This stays put around both, says what happened and takes the focus,
 * so a keyboard or screen reader user isn't dropped at the top of a page they don't know.
 */
export function FollowNotice({ children }: { children: ReactNode }) {
  const [name, setName] = useState<string>();
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (name) notice.current?.focus();
  }, [name]);
  return (
    <Followed value={setName}>
      {name && (
        <p
          ref={notice}
          tabIndex={-1}
          className="rounded-lg bg-accent-surface p-4 text-base text-text outline-none"
        >
          {t('week.nowFollowing', { name })}
        </p>
      )}
      {children}
    </Followed>
  );
}

export function FollowButton({ slug, name }: { slug: string; name: string }) {
  const followed = useContext(Followed);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    // Above the link that covers the row.
    <div className="relative flex max-w-[40%] shrink-0 flex-col items-end gap-1">
      <Button
        tone="secondary"
        aria-label={t('week.followName', { name })}
        isDisabled={pending}
        onPress={() =>
          start(async () => {
            const res = await followCommunity(slug, false, 'home');
            if (res.error) setError(tDynamic(res.error));
            else followed(name);
          })
        }
      >
        {t('community.follow')}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
