import * as WebBrowser from 'expo-web-browser';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { config } from '@/lib/config';
import { policiesKey, policyTitle, policyUrl, type PolicyAsk } from '@/lib/policies';
import { space, tapTarget } from '@/lib/theme';
import { Text } from './text';

/** The full text of the versions being asked about (web pages), and what changed, if they agreed before. */
export function PolicyLinks({ asks }: { asks: readonly PolicyAsk[] }) {
  return (
    <View style={styles.list}>
      {asks.map((p) => (
        <View key={policiesKey([p])}>
          <Pressable
            accessibilityRole="link"
            style={styles.link}
            onPress={() => void WebBrowser.openBrowserAsync(policyUrl(config.webUrl, p))}
          >
            <Text variant="bodyStrong" tone="accent" style={styles.underline}>
              {t('policies.document', { document: t(policyTitle(p)), version: p.version })}
            </Text>
          </Pressable>
          {p.acceptedVersion && p.summary ? (
            <Text>{t('policies.whatChanged', { summary: p.summary })}</Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[2] },
  link: { minHeight: tapTarget, justifyContent: 'center' },
  underline: { textDecorationLine: 'underline' },
});
