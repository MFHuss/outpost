import { AppleLogo, EnvelopeSimple, GoogleLogo } from 'phosphor-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { signInCognito, signInLocal } from '@/lib/auth';
import type { IdentityProvider } from '@/lib/cognito';
import { config } from '@/lib/config';
import { colors, space } from '@/lib/theme';

const emailSchema = z.email('errors.email.invalid');

/**
 * Screens 1.2 and 1.3. With Cognito, the managed login page asks for the email
 * code, Google or Apple (ADR 0013, ADR 0016). Locally, any email signs in.
 * A successful sign-in flips the root layout's guard, which leaves this screen.
 */
export default function SignIn() {
  return config.authMode === 'cognito' ? <CognitoSignIn /> : <LocalSignIn />;
}

function LocalSignIn() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    const parsed = emailSchema.safeParse(email.trim());
    if (!parsed.success) {
      setFieldError(tDynamic(parsed.error.issues[0]?.message ?? 'errors.email.invalid'));
      return;
    }
    setFieldError(null);
    setPending(true);
    const result = await signInLocal(parsed.data);
    setPending(false);
    if (!result.ok) setError(t('signIn.failed'));
  }

  return (
    <Screen edges={['bottom']}>
      <Text variant="title">{t('signIn.title')}</Text>
      <Notice message={t('signIn.localNotice')} />
      <Notice tone="danger" message={error} />
      <TextField
        label={t('signIn.emailLabel')}
        value={email}
        onChangeText={setEmail}
        error={fieldError ?? undefined}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="go"
        onSubmitEditing={submit}
        autoFocus
      />
      <Button size="lg" block label={t('signIn.continue')} loading={pending} onPress={submit} />
    </Screen>
  );
}

function CognitoSignIn() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<IdentityProvider | 'email' | null>(null);

  async function go(provider?: IdentityProvider) {
    setError(null);
    setPending(provider ?? 'email');
    const result = await signInCognito(provider);
    setPending(null);
    if (!result.ok)
      setError(result.reason === 'cancelled' ? t('signIn.cancelled') : t('signIn.failed'));
  }

  return (
    <Screen edges={['bottom']}>
      <Text variant="title">{t('signIn.title')}</Text>
      <Text tone="muted">{t('signIn.cognitoNotice')}</Text>
      <Notice tone="danger" message={error} />
      <View style={styles.buttons}>
        <Button
          size="lg"
          block
          label={t('signIn.withEmail')}
          icon={<EnvelopeSimple size={22} color={colors.onAccent} />}
          loading={pending === 'email'}
          disabled={!!pending}
          onPress={() => go()}
        />
        <Button
          size="lg"
          block
          tone="secondary"
          label={t('signIn.withGoogle')}
          icon={<GoogleLogo size={22} color={colors.text} weight="bold" />}
          loading={pending === 'Google'}
          disabled={!!pending}
          onPress={() => go('Google')}
        />
        <Button
          size="lg"
          block
          tone="secondary"
          label={t('signIn.withApple')}
          icon={<AppleLogo size={22} color={colors.text} weight="fill" />}
          loading={pending === 'SignInWithApple'}
          disabled={!!pending}
          onPress={() => go('SignInWithApple')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: space[3] },
});
