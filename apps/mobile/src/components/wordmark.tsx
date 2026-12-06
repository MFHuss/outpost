import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { t } from '@outpost/i18n';
import { colors, space } from '@/lib/theme';
import { Text } from './text';

/** Signpost mark plus the Outfit wordmark. Same placeholder as the web until the final logo exists. */
export function Wordmark({ size = 32 }: { size?: number }) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('brand.name')}
    >
      <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
        <Rect x={14.5} y={6} width={3} height={23} rx={1.5} fill={colors.sand900} />
        <Path d="M6 8h17l4 4-4 4H6z" fill={colors.brand} />
        <Path d="M26 17H9l-4 3.5L9 24h17z" fill={colors.ember600} />
      </Svg>
      <Text variant="wordmark">{t('brand.name')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
});
