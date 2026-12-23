import { ShareNetwork } from 'phosphor-react-native';
import { Share, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { colors, space } from '@/lib/theme';
import { Button, type ButtonProps } from './button';
import { MessagingShareButtons } from './chat-link';

interface Shared {
  title: string;
  /** The plan's web page. */
  url: string;
}

/** The phone's own share sheet. */
export function ShareButton({
  title,
  url,
  label,
  ...props
}: Shared & Pick<ButtonProps, 'label' | 'size' | 'block'>) {
  return (
    <Button
      tone="secondary"
      label={label}
      icon={<ShareNetwork size={20} color={colors.text} />}
      onPress={() =>
        void Share.share({ message: `${t('event.shareText', { title })} ${url}`, url, title })
      }
      {...props}
    />
  );
}

/** The share sheet, WhatsApp and Telegram (screen 4.11). */
export function ShareButtons({ title, url }: Shared) {
  return (
    <View style={styles.wrap}>
      <ShareButton title={title} url={url} label={t('event.share')} />
      <MessagingShareButtons text={t('event.shareText', { title })} url={url} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
