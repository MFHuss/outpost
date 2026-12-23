import { useState, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { colors, controlBorder, fonts, fontSize, radius, space } from '@/lib/theme';
import { fieldHint } from '@/lib/form';
import { Text } from './text';

export interface TextFieldProps extends TextInputProps {
  label: string;
  help?: string;
  error?: string;
  multiline?: boolean;
  ref?: Ref<TextInput>;
}

export function TextField({ label, help, error, multiline, style, ref, ...props }: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text variant="smallStrong">{label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={fieldHint(help, error)}
        placeholderTextColor={colors.textDisabled}
        multiline={multiline}
        {...props}
        onFocus={(e) => {
          setFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
        style={[
          styles.input,
          multiline && styles.multiline,
          focused && { borderColor: colors.info },
          !!error && { borderColor: colors.danger },
          style,
        ]}
      />
      {error ? (
        <Text variant="smallStrong" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : help ? (
        <Text variant="small" tone="muted">
          {help}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space[2] },
  input: {
    minHeight: 48,
    borderWidth: controlBorder,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    fontFamily: fonts.body,
    fontSize: fontSize.base,
    color: colors.text,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
});
