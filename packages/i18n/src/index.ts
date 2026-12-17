// UI copy lives in locales/*.json, never in components (overview.md: i18n from day one).
// English ships first; each new language is one more JSON file.
import i18next, { type TOptions } from 'i18next';
import en from '../locales/en.json' with { type: 'json' };

export const defaultLocale = 'en';
export const resources = { en: { translation: en } } as const;

const instance = i18next.createInstance();
void instance.init({
  lng: defaultLocale,
  fallbackLng: defaultLocale,
  resources,
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** Dotted keys into the English file, e.g. `onboarding.age.title`. */
type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends Record<string, unknown>
    ? Leaves<T[K], `${P}${K}.`>
    : `${P}${K}`;
}[keyof T & string];

/** Plural keys are looked up by their base name (`event.needed` with a count). */
type StripPlural<K extends string> = K extends `${infer B}_${'zero' | 'one' | 'other'}` ? B : K;

export type MessageKey = StripPlural<Leaves<typeof en>>;

/**
 * A time in English ends in "p.m." or "a.m.", so a sentence that ends on a time and adds its
 * own full stop would end "6:30 p.m..". One full stop is enough: drop the sentence's own.
 * Applied to every message, so no string has to know what will be put in it.
 */
export function oneFullStop(text: string): string {
  return text.replace(/\b([ap]\.m\.)\.(?!\.)/gi, '$1');
}

export function t(key: MessageKey, options?: TOptions): string {
  return oneFullStop(instance.t(key, options) as string);
}

/** For codes that come from the API or validation (e.g. `errors.username.taken`). */
export function tDynamic(
  key: string,
  fallback: MessageKey = 'errors.generic',
  options?: TOptions,
): string {
  return instance.exists(key)
    ? oneFullStop(instance.t(key, options) as string)
    : t(fallback, options);
}
