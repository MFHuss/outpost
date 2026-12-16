import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { colors, space, tapTarget } from '@/lib/theme';
import { Avatar } from './avatar';
import { Text } from './text';

/** One person in a list, opening their profile (7.1), with room on the right for an action. */
export function PersonRow({
  person,
  detail,
  children,
}: {
  person: Schemas['PersonDto'];
  detail?: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${person.displayName}, ${detail ?? `@${person.username}`}`}
        onPress={() => router.push(`/u/${encodeURIComponent(person.username)}` as never)}
        style={({ pressed }) => [styles.who, pressed && { opacity: 0.6 }]}
      >
        <Avatar name={person.displayName} size={44} />
        <View style={styles.names}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {person.displayName}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {detail ?? `@${person.username}`}
          </Text>
        </View>
      </Pressable>
      {children}
    </View>
  );
}

/** A row with no name, photo or link: an account the viewer can't open (D002). */
export function UnnamedRow({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <View style={styles.row}>
      <Text tone="muted" style={styles.names}>
        {label}
      </Text>
      {children}
    </View>
  );
}

/** Rows with a hairline between them, inside a card. */
export function PeopleList({ children }: { children: ReactNode }) {
  return <View style={styles.list}>{children}</View>;
}

const styles = StyleSheet.create({
  list: { gap: space[1] },
  row: {
    minHeight: tapTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[3],
    paddingVertical: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  names: { flex: 1 },
});
