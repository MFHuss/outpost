import * as WebBrowser from 'expo-web-browser';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { config } from '@/lib/config';
import { legalLinks } from '@/lib/legal-links';
import { space } from '@/lib/theme';
import { Text } from './text';

/** Links to the terms, privacy notice and refund policy, opened on the web (SOC-APP-19). */
export function LegalLinks() {
  return (
    <View style={styles.row} accessibilityLabel={t('legal.label')}>
      {legalLinks(config.webUrl).map(({ url, title }) => (
        <Text
          key={url}
          variant="small"
          tone="accent"
          accessibilityRole="link"
          onPress={() => void WebBrowser.openBrowserAsync(url)}
        >
          {t(title)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[4], rowGap: space[1] },
});
