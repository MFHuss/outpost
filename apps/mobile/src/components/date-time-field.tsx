import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { CalendarBlank, Clock } from 'phosphor-react-native';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { colors, controlBorder, radius, space } from '@/lib/theme';
import { Text } from './text';

/** Opens Android's own dialog. Nothing changes if it is dismissed. */
export function openAndroidPicker({
  value,
  mode,
  minimumDate,
  onChange,
}: {
  value: Date;
  mode: 'date' | 'time';
  minimumDate?: Date;
  onChange: (d: Date) => void;
}) {
  DateTimePickerAndroid.open({
    value,
    mode,
    minimumDate,
    is24Hour: false,
    onValueChange: (_e, d) => onChange(d),
  });
}

/**
 * The system date or time picker: a compact control on iOS, the native dialog
 * on Android. `value` is null until something is picked.
 */
export function DateTimeField({
  label,
  mode,
  value,
  onChange,
  placeholder,
  display,
  error,
  minimumDate,
}: {
  label: string;
  mode: 'date' | 'time';
  value: Date | null;
  onChange: (d: Date) => void;
  placeholder: string;
  /** What to show once picked. */
  display: (d: Date) => string;
  error?: string;
  minimumDate?: Date;
}) {
  const Icon = mode === 'date' ? CalendarBlank : Clock;

  return (
    <View style={styles.field}>
      <Text variant="smallStrong">{label}</Text>
      {Platform.OS === 'ios' && value ? (
        <View style={styles.iosRow}>
          <DateTimePicker
            value={value}
            mode={mode}
            display="compact"
            minuteInterval={mode === 'time' ? 15 : undefined}
            minimumDate={minimumDate}
            accentColor={colors.accent}
            onValueChange={(_e, d) => onChange(d)}
            accessibilityLabel={label}
          />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value ? display(value) : placeholder}`}
          onPress={() => {
            // iOS: the first tap sets a starting value, which shows the compact picker.
            if (Platform.OS === 'ios') {
              onChange(defaultValue(mode, minimumDate));
              return;
            }
            openAndroidPicker({
              value: value ?? defaultValue(mode, minimumDate),
              mode,
              minimumDate,
              onChange,
            });
          }}
          style={[styles.button, !!error && { borderColor: colors.danger }]}
        >
          <Icon size={20} color={colors.textMuted} />
          <Text tone={value ? 'default' : 'muted'}>{value ? display(value) : placeholder}</Text>
        </Pressable>
      )}
      {error ? (
        <Text variant="smallStrong" tone="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function defaultValue(mode: 'date' | 'time', minimumDate?: Date): Date {
  const d = minimumDate && mode === 'date' ? new Date(minimumDate) : new Date();
  if (mode === 'time') d.setHours(18, 30, 0, 0);
  return d;
}

const styles = StyleSheet.create({
  field: { gap: space[2], flex: 1 },
  iosRow: { flexDirection: 'row' },
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: space[4],
  },
});
