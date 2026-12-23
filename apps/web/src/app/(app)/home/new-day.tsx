'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { startOfLocalDay, todayIn } from '@outpost/validation';

const CALGARY = 'America/Edmonton';

/**
 * Home left open overnight still says "Today" over yesterday. This asks for the page again
 * when Calgary's date changes, at midnight or when the person comes back to the tab.
 */
export function NewDay({ date }: { date: string }) {
  const router = useRouter();
  useEffect(() => {
    // Once per date: a device whose clock is wrong must not keep asking.
    let asked = date;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const now = new Date();
      const today = todayIn(CALGARY, now);
      if (today !== asked) {
        asked = today;
        router.refresh();
      }
      clearTimeout(timer);
      // A second past midnight, so the server is in the new day too.
      const midnight = startOfLocalDay(now, CALGARY, 1).getTime();
      timer = setTimeout(check, midnight - now.getTime() + 1_000);
    };
    const onShow = () => {
      if (document.visibilityState === 'visible') check();
    };
    check();
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
    };
  }, [date, router]);
  return null;
}
