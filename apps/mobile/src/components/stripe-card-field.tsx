// Stripe's own card field: the number goes from this native view straight to
// Stripe, and Outpost only sees the result. Loaded lazily by card-entry.tsx.
import { CardField, initStripe } from '@stripe/stripe-react-native';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { colors, controlBorder, radius } from '@/lib/theme';

export default function StripeCardField({
  publishableKey,
  onComplete,
}: {
  publishableKey: string;
  onComplete: (complete: boolean) => void;
}) {
  useEffect(() => {
    void initStripe({ publishableKey, urlScheme: 'outpost' });
  }, [publishableKey]);
  return (
    <CardField
      postalCodeEnabled
      countryCode="CA"
      style={styles.field}
      cardStyle={{
        backgroundColor: colors.surfaceRaised,
        textColor: colors.text,
        placeholderColor: colors.textMuted,
        borderColor: colors.borderStrong,
        borderWidth: controlBorder,
        borderRadius: radius.md,
      }}
      onCardChange={(card) => onComplete(card.complete)}
    />
  );
}

const styles = StyleSheet.create({ field: { width: '100%', height: 52 } });
