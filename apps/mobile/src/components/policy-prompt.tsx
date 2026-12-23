import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { policiesKey, promptStep, waitingPolicies } from '@/lib/policies';
import { arePutOff } from '@/lib/policy-later';
import { useMe } from '@/lib/queries';

/**
 * Opens the question (`/agree`) over the screen someone is going to, a shared link or a tapped
 * notification included, so closing it leaves them there. Draws nothing. A failed read of the
 * account asks nothing.
 */
export function PolicyPrompt() {
  const router = useRouter();
  const pathname = usePathname();
  const { data: me } = useMe();
  const settled = useRef<string | null>(null);
  // Someone still signing up is asked by the age step.
  const ready = me?.status === 'active' && !!me.profile;
  const key = policiesKey(waitingPolicies(me));

  useEffect(() => {
    if (!ready) return;
    const next = promptStep({
      waiting: key !== '' && !arePutOff(key),
      pathname,
      settled: settled.current,
    });
    settled.current = next.settled;
    if (next.ask) router.push('/agree');
  }, [ready, key, pathname, router]);

  return null;
}
