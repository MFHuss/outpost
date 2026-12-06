import { Stack } from 'expo-router';
import { colors } from '@/lib/theme';

/** Screens 1.4 to 1.9, in order. Each step decides where the next one is. */
export default function OnboardingLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
    />
  );
}
