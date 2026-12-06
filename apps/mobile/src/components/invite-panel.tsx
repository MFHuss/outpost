import { Check, UserPlus } from 'phosphor-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { INVITE_STATE_LABEL, markInvited, toggleIn, type InviteState } from '@/lib/social';
import { useCrews, useInvitable, useSocialAction } from '@/lib/queries';
import { sendInvites } from '@/lib/social-api';
import { colors, space } from '@/lib/theme';
import { Avatar } from './avatar';
import { Button } from './button';
import { Card } from './card';
import { ErrorNotice, Notice } from './notice';
import { Text } from './text';

/**
 * Screen 4.10: pick friends, or a whole crew, to invite. Shown only to people
 * who may invite; the API answers 403 when guest invites are off, which hides it.
 */
export function InvitePanel({ eventId }: { eventId: string }) {
  const [open, setOpen] = useState(false);
  const invitable = useInvitable(eventId, true);
  const crews = useCrews();
  const [picked, setPicked] = useState<string[]>([]);
  const [sent, setSent] = useState<Record<string, InviteState>>({});
  const [message, setMessage] = useState<string | null>(null);
  const send = useSocialAction(sendInvites);

  // Nothing to offer (not going, or the host turned guest invites off).
  if (invitable.isError || invitable.isPending) return null;

  const stateOf = (f: { person: { username: string }; state: InviteState }) =>
    sent[f.person.username] ?? f.state;
  const crewList = (crews.data ?? []).filter((c) => c.members.length > 0);

  if (!open) {
    return (
      <Button
        tone="secondary"
        label={t('invite.title')}
        icon={<UserPlus size={20} color={colors.text} />}
        onPress={() => setOpen(true)}
      />
    );
  }

  function run(input: { usernames?: string[]; crewId?: string }) {
    send.mutate(
      { eventId, ...input },
      {
        onSuccess: (res) => {
          setMessage(t('invite.sent', { count: res.sent }));
          if (input.usernames) setSent((s) => markInvited(s, input.usernames!));
          setPicked([]);
        },
        onError: () => setMessage(null),
      },
    );
  }

  return (
    <Card title={t('invite.title')} body={t('invite.body')}>
      {invitable.data.length === 0 ? (
        <Text variant="small" tone="muted">
          {t('invite.noFriends')}
        </Text>
      ) : (
        invitable.data.map((f) => {
          const state = stateOf(f);
          const on = picked.includes(f.person.username);
          return (
            <View key={f.person.username} style={styles.row}>
              <Avatar name={f.person.displayName} size={36} />
              {state === 'can_invite' ? (
                <Button
                  tone={on ? 'primary' : 'secondary'}
                  label={f.person.displayName}
                  accessibilityState={{ selected: on }}
                  icon={on ? <Check size={16} color={colors.onAccent} /> : undefined}
                  onPress={() => setPicked((p) => toggleIn(p, f.person.username))}
                />
              ) : (
                <>
                  <Text style={styles.name} numberOfLines={1}>
                    {f.person.displayName}
                  </Text>
                  <Text variant="small" tone="muted">
                    {t(INVITE_STATE_LABEL[state])}
                  </Text>
                </>
              )}
            </View>
          );
        })
      )}
      {crewList.length > 0 && (
        <View style={styles.wrap}>
          {crewList.map((c) => (
            <Button
              key={c.id}
              tone="secondary"
              label={t('invite.crew', { name: c.name })}
              disabled={send.isPending}
              onPress={() => run({ crewId: c.id })}
            />
          ))}
        </View>
      )}
      <ErrorNotice error={send.error} />
      {message ? <Notice message={message} /> : null}
      <View style={styles.wrap}>
        <Button
          label={t('invite.send')}
          loading={send.isPending}
          disabled={picked.length === 0}
          onPress={() => run({ usernames: picked })}
        />
        <Button tone="quiet" label={t('common.cancel')} onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  name: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
