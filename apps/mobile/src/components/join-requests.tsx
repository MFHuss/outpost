import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorCode, errorKey } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { decisionProblem, requestGone, requestsView } from '@/lib/join-requests';
import { useDecideRequest } from '@/lib/manage';
import { space } from '@/lib/theme';
import { Button } from './button';
import { Card, SectionTitle } from './card';
import { ConfirmButton } from './confirm-button';
import { Notice } from './notice';
import { PersonRow } from './person-row';
import { Text } from './text';

type Request = Schemas['JoinRequestDto'];

/**
 * Screen 5.9: requests to join, for the host and co-hosts. The answer takes the person off
 * the list; what happened is said above it, because the row it was about has gone. A refusal
 * that leaves the request waiting is said on the row.
 */
export function JoinRequests({
  event,
  requests,
  slug,
}: {
  event: Schemas['EventDetailDto'];
  requests: Request[];
  slug: string;
}) {
  const decide = useDecideRequest(event.id, slug);
  const [busy, setBusy] = useState<Record<string, 'approve' | 'decline' | undefined>>({});
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});
  const [settled, setSettled] = useState<{ tone: 'success' | 'neutral'; message: string } | null>(
    null,
  );
  const [spoken, setSpoken] = useState<string | null>(null);
  // A second tap can land before the buttons have re-rendered as busy.
  const running = useRef(new Set<string>());
  useAnnounceOnIos(spoken);

  const view = requestsView(event, requests.length);
  // The last request may just have been answered on an event that is over: still say so.
  if (!view && !settled) return null;

  async function answer(r: Request, approve: boolean) {
    const id = r.participationId;
    if (running.current.has(id)) return;
    running.current.add(id);
    const name = r.person.displayName;
    setBusy((b) => ({ ...b, [id]: approve ? 'approve' : 'decline' }));
    setProblems((p) => ({ ...p, [id]: undefined }));
    setSettled(null);
    setSpoken(null);
    try {
      await decide.mutateAsync({ participationId: id, approve });
      const message = t(approve ? 'manage.approvedOne' : 'manage.declinedOne', { name });
      setSettled({ tone: 'success', message });
      setSpoken(message);
    } catch (e) {
      const code = errorCode(e);
      const line = decisionProblem(code, name);
      const message = line ? t(line.key, line.values) : tDynamic(errorKey(e));
      if (requestGone(code)) setSettled({ tone: 'neutral', message });
      else setProblems((p) => ({ ...p, [id]: message }));
      setSpoken(message);
    } finally {
      running.current.delete(id);
      setBusy((b) => ({ ...b, [id]: undefined }));
    }
  }

  return (
    <View style={styles.block}>
      <SectionTitle>{`${t('manage.requests')} (${requests.length})`}</SectionTitle>
      <Notice tone={settled?.tone} message={settled?.message} />
      {requests.length === 0 ? (
        <Text tone="muted">{t('manage.noRequests')}</Text>
      ) : (
        <>
          {view?.hint && <Text variant="small">{t(view.hint.key, view.hint.values)}</Text>}
          {requests.map((r) => {
            const id = r.participationId;
            const name = r.person.displayName;
            return (
              <Card key={id}>
                <PersonRow person={r.person} />
                {r.note ? <Text>&ldquo;{r.note}&rdquo;</Text> : null}
                <Text variant="small" tone="muted">
                  {t('manage.askedAt', { when: shortDateTime(r.requestedAt, event.timezone) })}
                </Text>
                <Notice tone="danger" message={problems[id]} />
                <View style={styles.actions}>
                  {view?.canApprove && (
                    <Button
                      label={t('manage.approve')}
                      accessibilityLabel={t('manage.approveNamed', { name })}
                      loading={busy[id] === 'approve'}
                      disabled={!!busy[id]}
                      onPress={() => void answer(r, true)}
                    />
                  )}
                  {/* Asks first: the person can't ask again, and nothing brings the request back. */}
                  <ConfirmButton
                    label={t('manage.decline')}
                    accessibilityLabel={t('manage.declineNamed', { name })}
                    question={t('manage.declineConfirm', { name })}
                    confirmLabel={t('manage.decline')}
                    loading={!!busy[id]}
                    onConfirm={() => void answer(r, false)}
                  />
                </View>
              </Card>
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
});
