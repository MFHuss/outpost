import { Redirect, useRouter } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import {
  CalendarBlank,
  Compass,
  House,
  PlusCircle,
  UserCircle,
  type IconProps,
} from 'phosphor-react-native';
import { useEffect, type ComponentType } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View, type ColorValue } from 'react-native';
import { t } from '@outpost/i18n';
import { BellButton } from '@/components/bell-button';
import { Button } from '@/components/button';
import { ErrorState } from '@/components/states';
import { SuspendedScreen } from '@/components/suspended-screen';
import { Wordmark } from '@/components/wordmark';
import { errorCode } from '@/lib/api';
import { startAgainFrom } from '@/lib/start-again';
import { signOutOffline, takePendingPath } from '@/lib/auth';
// Here for its own sake: signing out clears a kept plan even if Create was never opened.
import '@/lib/create-draft';
import { meErrorScreen } from '@/lib/me-error';
import { registerIfNotYet, registerIfPermitted } from '@/lib/push';
import { useMe } from '@/lib/queries';
import { clearSession } from '@/lib/session';
import { colors, fonts, space } from '@/lib/theme';

function tabIcon(Icon: ComponentType<IconProps>) {
  function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    const tint = typeof color === 'string' ? color : colors.textMuted;
    return <Icon size={26} color={tint} weight={focused ? 'fill' : 'regular'} />;
  }
  return TabIcon;
}

function BrandHeaderLeft() {
  return (
    <View style={styles.headerLeft}>
      <Wordmark size={28} />
    </View>
  );
}

function BellHeaderRight() {
  return (
    <View style={styles.headerRight}>
      <BellButton />
    </View>
  );
}

/**
 * The signed-in app: Home, Explore, Create, Plans, You (screen-inventory.md,
 * App structure). People who haven't finished onboarding are sent there first.
 */
export default function TabsLayout() {
  const router = useRouter();
  const me = useMe();
  const { fontScale } = useWindowDimensions();
  const active = me.data?.status === 'active' && !!me.data.profile;
  const conflict = errorCode(me.error) === 'email_in_use_other_method';

  useEffect(() => {
    if (!conflict) return;
    void clearSession().then(() => router.replace('/welcome?signIn=conflict'));
  }, [conflict, router]);

  // Push registration waits until the person is active: the API refuses it during
  // onboarding. Coming back to the foreground covers permission given in the phone's
  // settings, and an earlier attempt that did not go through.
  useEffect(() => {
    if (!active) return;
    void registerIfPermitted().catch(() => {});
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void registerIfNotYet().catch(() => {});
    });
    return () => sub.remove();
  }, [active]);

  // A link opened before sign-in (an event page) continues once the person is in.
  useEffect(() => {
    if (!active) return;
    const pending = takePendingPath();
    if (pending) router.push(pending as never);
  }, [active, router]);

  if (me.isPending || conflict) return <View style={styles.fill} />;
  const screen = me.isError ? meErrorScreen(errorCode(me.error), !!me.data) : 'keep';
  if (screen !== 'keep') {
    if (screen === 'none') return <View style={styles.fill} />;
    if (screen === 'suspended') {
      return (
        <View style={styles.fill}>
          <SuspendedScreen />
        </View>
      );
    }
    return (
      <View style={[styles.fill, styles.center]}>
        <ErrorState onRetry={() => me.refetch()} />
        <Button
          tone="secondary"
          label={t('home.signOut')}
          onPress={() => void signOutOffline().then(() => startAgainFrom('/welcome'))}
        />
      </View>
    );
  }
  if (!me.data) return <View style={styles.fill} />;
  if (me.data.status === 'pending_onboarding') return <Redirect href="/onboarding/age" />;
  if (!me.data.profile) return <Redirect href="/onboarding/profile" />;

  const brandHeader = {
    headerTitle: '',
    headerLeft: BrandHeaderLeft,
    headerRight: BellHeaderRight,
  };

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.surfaceRaised,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
        headerShadowVisible: false,
        headerTitleStyle: { fontFamily: fonts.bodyBold, color: colors.text },
        sceneStyle: { backgroundColor: colors.canvas },
        tabBarActiveTintColor: colors.signal,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surfaceRaised, borderTopColor: colors.border },
        // Five labels share the width, so they grow by a quarter at most. Above that "Explore" is cut.
        tabBarLabelStyle: {
          fontFamily: fonts.bodySemibold,
          fontSize: 12 * Math.min(1, 1.25 / fontScale),
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('nav.home'), tabBarIcon: tabIcon(House), ...brandHeader }}
      />
      <Tabs.Screen
        name="explore"
        options={{ title: t('nav.explore'), tabBarIcon: tabIcon(Compass), ...brandHeader }}
      />
      <Tabs.Screen
        name="create"
        options={{
          title: t('shell.makePlan'),
          tabBarLabel: t('nav.create'),
          tabBarIcon: tabIcon(PlusCircle),
        }}
      />
      <Tabs.Screen
        name="plans"
        options={{ title: t('plans.title'), tabBarIcon: tabIcon(CalendarBlank) }}
      />
      <Tabs.Screen
        name="you"
        options={{ title: t('you.title'), tabBarIcon: tabIcon(UserCircle) }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.canvas },
  center: { justifyContent: 'center', padding: space[5], gap: space[4] },
  headerLeft: { paddingStart: space[4] },
  headerRight: { paddingEnd: space[4] },
});
