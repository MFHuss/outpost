// Expo's flat config (React, React Hooks, TypeScript, import rules) plus the
// repo's shared rules for unused variables and console use. App code under src may not
// call console at all (see the block below).
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  globalIgnores(['dist/**', '.expo/**', 'android/**', 'ios/**', 'expo-env.d.ts']),
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Release builds send console output to the device log, so app code logs through
    // src/lib/log.ts, which drops error objects outside __DEV__ (mobile review MOB-11).
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/**/*.test.ts', 'src/lib/log.ts'],
    // A restricted object rather than no-console, whose shared allow-list for warn and
    // error would carry over into this block.
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'console', message: 'Log through logWarning or logError in src/lib/log.ts.' },
      ],
      // On iOS a bare Modal has no safe area: its top sits under the clock.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-native',
              importNames: ['Modal'],
              message: 'Use FullScreen from src/components/full-screen.tsx.',
            },
          ],
        },
      ],
      // asChild merges styles by spreading them, so a style function or array on the child
      // vanishes. Typecheck and tests don't notice; event cards lost their paper that way.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="asChild"]',
          message: 'asChild drops style functions and arrays. Use onPress with router.navigate.',
        },
      ],
    },
  },
]);
