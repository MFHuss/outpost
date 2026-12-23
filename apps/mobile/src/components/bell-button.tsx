import { useRouter } from 'expo-router';
import { Bell } from 'phosphor-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { useUnreadCount } from '@/lib/queries';
import { colors, fonts, radius, tapTarget } from '@/lib/theme';
import { Text } from './text';

/** The notification bell in the Home and Explore headers. Shows a real unread count only. */
export function BellButton() {
  const router = useRouter();
  const unread = useUnreadCount().data?.count ?? 0;
  const label =
    unread > 0
      ? `${t('nav.notifications')}, ${t('nav.unread', { count: unread })}`
      : t('nav.notifications');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={() => router.push('/notifications')}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.border }]}
    >
      <Bell size={24} color={colors.text} weight={unread > 0 ? 'fill' : 'regular'} />
      {unread > 0 && (
        <View style={styles.badge}>
          <Text variant="caption" style={styles.badgeText}>
            {unread > 9 ? '9+' : String(unread)}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: tapTarget,
    height: tapTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -2,
    end: -4,
    minWidth: 18,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
  },
  badgeText: { color: colors.onAccent, fontFamily: fonts.bodyBold, fontSize: 11, lineHeight: 18 },
});
