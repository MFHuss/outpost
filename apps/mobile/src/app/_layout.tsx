import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { t } from '@outpost/i18n';
import { BuildProblemScreen } from '@/components/build-problem-screen';
import { connectAppFocus } from '@/lib/app-focus';
// Registers its sign-out cleanup at start-up.
import '@/lib/chat-links-seen';
import { PolicyPrompt } from '@/components/policy-prompt';
import { config } from '@/lib/config';
import { fontAssets } from '@/lib/fonts';
import { pathFromPushData } from '@/lib/notification-text';
import { stopDeviceSide } from '@/lib/push';
// Registers its sign-out cleanup (uploads, prepared copies, the photo cache) at start-up.
import '@/lib/recap-queue';
import {
  onSessionCleared,
  restoreSession,
  startPath,
  useSessionStatus,
  type SessionStatus,
} from '@/lib/session';
import { startAgainFrom } from '@/lib/start-again';
import { colors, fonts } from '@/lib/theme';

void SplashScreen.preventAutoHideAsync();
// Closes the auth browser if the app was reopened from the sign-in redirect.
WebBrowser.maybeCompleteAuthSession();

// Refetch stale queries when the app comes back to the foreground.
connectAppFocus(focusManager, AppState);

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});
// However the session ends (sign-out, a refused token, a failed refresh), drop
// everything cached for that person before anyone else signs in (MOB-1).
onSessionCleared(() => queryClient.clear());
// And stop this phone's side of push, since the API call that removes the token
// cannot run once the session is gone (or is refused for a suspended account).
onSessionCleared(() => void stopDeviceSide());
// The screen they were on closes with the session, so a system alert says the account is gone
// (9.8): right after they deleted it, or later, when the answer to the deletion was lost.
onSessionCleared(({ accountDeleted }) => {
  if (accountDeleted) Alert.alert(t('account.deletedTitle'), t('account.deletedBody'));
});

/** Opens the screen a tapped push notification points at. */
function useNotificationTaps(enabled: boolean) {
  const router = useRouter();
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!enabled || !last) return;
    const path = pathFromPushData(last.notification.request.content.data);
    if (path) router.push(path as never);
    void Notifications.clearLastNotificationResponseAsync();
  }, [enabled, last, router]);
}

/**
 * After a refused session, start again from Welcome, as sign-out does.
 *
 * After a sign-in, start again from Home. The tabs layout is the one place that sends
 * people to onboarding and opens a link saved before sign-in (an event page), and it
 * never mounts when sign-in was opened on top of an event link: the stack keeps the
 * event route and only drops the sign-in screens.
 */
function useStartAgain(status: SessionStatus) {
  const previous = useRef(status);
  useEffect(() => {
    const was = previous.current;
    previous.current = status;
    const path = startPath(was, status);
    if (path && !config.problem) startAgainFrom(path);
  }, [status]);
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const status = useSessionStatus();
  const signedIn = status === 'signedIn';
  const ready = (fontsLoaded || !!fontError) && status !== 'loading';

  useEffect(() => {
    void restoreSession();
  }, []);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  useNotificationTaps(ready && signedIn);
  useStartAgain(status);

  if (!ready) return null;
  // A release build without Cognito or https never reaches sign-in or the API (MOB-5).
  if (config.problem) return <BuildProblemScreen code={config.problem} />;

  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.surfaceRaised },
            headerTintColor: colors.text,
            headerTitleStyle: { fontFamily: fonts.bodyBold, color: colors.text },
            headerShadowVisible: false,
            headerBackTitle: t('common.back'),
            contentStyle: { backgroundColor: colors.canvas },
          }}
        >
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="onboarding" options={{ headerShown: false }} />
            <Stack.Screen name="notifications" options={{ title: t('inbox.title') }} />
            <Stack.Screen name="edit-profile" options={{ title: t('you.editProfile') }} />
            <Stack.Screen name="agree" options={{ headerShown: false }} />
            <Stack.Screen name="settings" options={{ title: t('you.settings') }} />
            <Stack.Screen name="payment-methods" options={{ title: t('pay.methodsTitle') }} />
            <Stack.Screen name="payouts" options={{ title: t('pay.payoutsTitle') }} />
            <Stack.Screen name="your-data" options={{ title: t('yourData.title') }} />
            <Stack.Screen name="delete-account" options={{ title: t('account.deleteTitle') }} />
            <Stack.Screen name="people" options={{ title: t('people.title') }} />
            <Stack.Screen name="crews/index" options={{ title: t('crews.title') }} />
            <Stack.Screen name="crews/[id]" options={{ title: t('crews.title') }} />
            <Stack.Screen name="open-to-plans" options={{ title: t('openToPlans.title') }} />
            <Stack.Screen name="u/[username]" options={{ title: '' }} />
            <Stack.Screen name="c/index" options={{ title: t('community.explore') }} />
            <Stack.Screen name="c/new" options={{ title: t('community.new') }} />
            <Stack.Screen name="c/[slug]/index" options={{ title: '' }} />
            <Stack.Screen name="c/[slug]/members" options={{ title: t('community.members') }} />
            <Stack.Screen name="e/[slug]/manage" options={{ title: t('manage.title') }} />
            <Stack.Screen name="e/[slug]/photos" options={{ title: t('recap.title') }} />
            <Stack.Screen name="my-photos" options={{ title: t('recap.yourPhotos') }} />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="welcome" options={{ headerShown: false }} />
            <Stack.Screen name="sign-in" options={{ title: t('nav.signIn') }} />
          </Stack.Protected>
          {/* Open to everyone: shared event links, and the under-18 screen after the account is gone. */}
          <Stack.Screen name="e/[slug]/index" options={{ title: '' }} />
          {/* Sends anyone who isn't going, or isn't signed in, to the event page. */}
          <Stack.Screen name="e/[slug]/in" options={{ title: '' }} />
          <Stack.Screen name="not-yet" options={{ headerShown: false }} />
          <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
          <Stack.Screen name="+not-found" options={{ title: '' }} />
        </Stack>
        {signedIn && <PolicyPrompt />}
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}
