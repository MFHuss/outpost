import { useRouter } from 'expo-router';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';

/** An old or mistyped link. Event links have their own not-found message on the event screen. */
export default function NotFound() {
  const router = useRouter();
  return (
    <Screen edges={['bottom']}>
      <Text tone="muted">{t('event.notFound')}</Text>
      <Button
        tone="secondary"
        label={t('home.explore')}
        onPress={() => router.replace('/explore')}
      />
    </Screen>
  );
}
