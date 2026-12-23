import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { shortDateTime } from '@/lib/format';
import { attendeeGroups, hostPaymentKey } from '@/lib/payment-words';
import { colors, space } from '@/lib/theme';
import { PersonChip } from './avatar';
import { SectionTitle } from './card';
import { Text } from './text';

type Manage = Schemas['ManageEventDto'];

/**
 * Who is going (or went), and for the event's own host on a paid event, where each person's
 * payment stands. After a paid event the API's four lists each get a section. Mirrors the web's
 * manage/attendee-sections.tsx; its own file so the rest of the manage screen can change freely.
 */
export function AttendeeSections({
  data,
  ended,
  final,
}: {
  data: Pick<Manage, 'event' | 'attendees' | 'pending' | 'unpaid' | 'refunded'>;
  /** The list is who went, not who is going. */
  ended: boolean;
  /** Over or called off: nothing is about to happen to the money. */
  final: boolean;
}) {
  const { event } = data;
  const groups = attendeeGroups({
    primaryHost: event.viewer.primaryHost,
    paid: !!event.price,
    ended,
    attendees: data.attendees,
    pending: data.pending,
    unpaid: data.unpaid,
    refunded: data.refunded,
  });
  return (
    <>
      {groups.map((g) => (
        <View key={g.id} style={styles.block}>
          <SectionTitle>{`${t(g.heading)} (${g.people.length})`}</SectionTitle>
          {g.people.length === 0
            ? g.empty && <Text tone="muted">{t(g.empty)}</Text>
            : g.people.map((a) => {
                const state = g.rowStates
                  ? hostPaymentKey(a.paymentState, final, a.paymentChecking)
                  : null;
                const joined = t('manage.joined', {
                  when: shortDateTime(a.joinedAt, event.timezone),
                });
                return (
                  <View
                    key={a.participationId}
                    style={styles.person}
                    // One stop per person for a screen reader: name, state, when they joined.
                    accessible
                    accessibilityLabel={[
                      a.person.displayName,
                      a.person.username && `@${a.person.username}`,
                      state && t(state),
                      joined,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  >
                    <View style={styles.flex}>
                      <PersonChip name={a.person.displayName} />
                      {a.person.username !== '' && (
                        <Text variant="small" tone="muted">
                          @{a.person.username}
                        </Text>
                      )}
                    </View>
                    <View style={styles.end}>
                      {state && <Text variant="smallStrong">{t(state)}</Text>}
                      <Text variant="small" tone="muted">
                        {joined}
                      </Text>
                    </View>
                  </View>
                );
              })}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  flex: { flex: 1, gap: 2 },
  end: { alignItems: 'flex-end', gap: 2 },
  person: {
    flexDirection: 'row',
    gap: space[3],
    alignItems: 'center',
    paddingBottom: space[3],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
