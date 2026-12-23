import { ChatsCircle, TelegramLogo, WhatsappLogo } from 'phosphor-react-native';
import { Alert, Linking } from 'react-native';
import { t } from '@outpost/i18n';
import { chatLinkType, telegramShareUrl, whatsAppShareUrl } from '@outpost/validation';
import { safeExternalUrl } from '@/lib/safe-url';
import { readSecure, writeSecure } from '@/lib/secure-store';
import { CHAT_LINKS_SEEN_KEY } from '@/lib/storage-keys';
import { colors } from '@/lib/theme';
import { Button } from './button';

async function seenLinks(): Promise<string[]> {
  const raw = await readSecure(CHAT_LINKS_SEEN_KEY).catch(() => null);
  try {
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * "Keep talking: join the WhatsApp group" (screen 4.13; ADR 0047). Render it only
 * when the API returned a link. The first tap on each link shows the notice (spec
 * section 4) as a system alert; hosts never see it for their own link. The URL is
 * checked again before opening (MOB-4).
 */
export function ChatLinkButton({ link, host }: { link: string; host: boolean }) {
  const type = chatLinkType(link);
  const url = safeExternalUrl(link);
  if (!type || !url) return null;

  const open = () => void Linking.openURL(url);
  const onPress = async () => {
    const seen = await seenLinks();
    if (host || seen.includes(url)) return open();
    Alert.alert(
      t('chatLink.noticeTitle'),
      type.showsPhoneNumbers ? t('chatLink.noticeWhatsApp') : t('chatLink.noticeOther'),
      [
        { text: t('chatLink.notNow'), style: 'cancel' },
        {
          text: t('chatLink.continue', { platform: type.label }),
          onPress: () => {
            const next = [...seen.filter((l) => l !== url), url].slice(-50);
            void writeSecure(CHAT_LINKS_SEEN_KEY, JSON.stringify(next)).catch(() => {});
            open();
          },
        },
      ],
    );
  };

  return (
    <Button
      tone="secondary"
      label={t('chatLink.open', { platform: type.label })}
      icon={<ChatsCircle size={22} color={colors.accent} />}
      onPress={() => void onPress()}
    />
  );
}

/** WhatsApp and Telegram share links (screen 4.11): the public page URL and a line of text. */
export function MessagingShareButtons({ text, url }: { text: string; url: string }) {
  return (
    <>
      <Button
        tone="secondary"
        label={t('event.shareWhatsApp')}
        icon={<WhatsappLogo size={20} color={colors.text} />}
        onPress={() => void Linking.openURL(whatsAppShareUrl(text, url))}
      />
      <Button
        tone="secondary"
        label={t('event.shareTelegram')}
        icon={<TelegramLogo size={20} color={colors.text} />}
        onPress={() => void Linking.openURL(telegramShareUrl(text, url))}
      />
    </>
  );
}
