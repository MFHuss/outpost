// The only file (with components/stripe-card-field.tsx) that touches Stripe's
// React Native SDK, a native module. Expo lists it as included in Expo Go, but cards are only expected to work in a development build. It is loaded
// on demand, so a build that lacks the module (Expo Go, UNVERIFIED) still opens
// every other screen, and paying says something went wrong instead of crashing.
// Vitest never imports this file; the rules live in paid-state.ts.
//
// The return URL follows Expo's Stripe page (Linking.createURL). Call shapes follow
// @stripe/stripe-react-native 0.64.0's own types, the version Expo SDK 57's
// bundledNativeModules.json pins. UNVERIFIED against Stripe: no account exists
// yet, so none of this has run.
import * as Linking from 'expo-linking';
import { t } from '@outpost/i18n';

let initialised: string | undefined;

async function sdk(publishableKey: string) {
  const stripe = await import('@stripe/stripe-react-native');
  if (initialised !== publishableKey) {
    // urlScheme lets a bank's 3-D Secure page return to the app (UNVERIFIED).
    await stripe.initStripe({ publishableKey, urlScheme: 'outpost' });
    initialised = publishableKey;
  }
  return stripe;
}

/** Confirms a SetupIntent with the card typed into the CardField. Resolves to an error message, or undefined. */
export async function confirmCard(
  publishableKey: string,
  clientSecret: string,
): Promise<string | undefined> {
  try {
    const stripe = await sdk(publishableKey);
    const res = await stripe.confirmSetupIntent(clientSecret, { paymentMethodType: 'Card' });
    // Stripe's own message is already written for people.
    return res.error ? (res.error.message ?? t('errors.generic')) : undefined;
  } catch {
    return t('errors.generic');
  }
}

/** Finishes 3-D Secure for a payment. Resolves to an error message, or undefined. */
export async function authenticate(
  publishableKey: string,
  clientSecret: string,
): Promise<string | undefined> {
  try {
    const stripe = await sdk(publishableKey);
    const res = await stripe.handleNextAction(clientSecret, Linking.createURL(''));
    return res.error ? (res.error.message ?? t('errors.generic')) : undefined;
  } catch {
    return t('errors.generic');
  }
}
