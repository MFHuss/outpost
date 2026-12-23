import { MapPin } from 'phosphor-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { useAnnounce } from '@/lib/announce';
import { api, errorKey, unwrap } from '@/lib/api';
import type { Place } from '@/lib/create-event';
import { venueSearchNote } from '@/lib/query-state';
import { colors, radius, shadows, space } from '@/lib/theme';
import { Notice } from './notice';
import { useRevealWhen } from './screen';
import { Text } from './text';
import { TextField, type TextFieldProps } from './text-field';

/**
 * Screen 5.2 place search: the venue itself, or a landmark near a private address. The API
 * searches Google Places once its key is set (seed venues locally).
 */
export function VenueSearch({
  value,
  onPick,
  help,
  ...field
}: {
  value: Place | null;
  onPick: (place: Place | null) => void;
} & Pick<TextFieldProps, 'label' | 'help' | 'error' | 'onFocus' | 'onBlur'>) {
  const [query, setQuery] = useState(value?.name ?? '');
  const [results, setResults] = useState<Schemas['PlaceCandidateDto'][]>([]);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const searching = query.trim().length >= 2 && query !== value?.name;
  const note = venueSearchNote({ searching, loading, failed, count: results.length });
  useAnnounce(note === 'create.venueSearchFailed' ? t(note) : null);

  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const found = await unwrap(
          api.GET('/v1/venues/search', { params: { query: { q: query.trim() } } }),
        );
        if (!cancelled) {
          setResults(found);
          setFailed(false);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setFailed(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      // A search cut short never gets to clear its own spinner.
      setLoading(false);
    };
  }, [query, searching]);

  async function pick(placeId: string, name: string) {
    setPicking(true);
    setPickError(null);
    try {
      const v = await unwrap(api.POST('/v1/venues', { body: { placeId } }));
      setQuery(v.name || name);
      onPick(v);
    } catch (e) {
      setPickError(tDynamic(errorKey(e)));
    } finally {
      setPicking(false);
    }
  }

  const showing = searching && results.length > 0;
  const root = useRevealWhen(showing);

  return (
    <View ref={root} style={styles.group}>
      <TextField
        {...field}
        placeholder={t('create.venuePlaceholder')}
        help={value ? undefined : help}
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          if (value && v !== value.name) onPick(null);
        }}
        autoCorrect={false}
      />
      {value && (
        <View style={styles.inline}>
          <MapPin size={16} weight="fill" color={colors.accent} />
          <Text variant="small" tone="muted" style={styles.shrink}>
            {value.address}
          </Text>
        </View>
      )}
      {(loading || picking) && <ActivityIndicator color={colors.accent} />}
      {note && (
        <Text variant="small" tone="muted">
          {t(note)}
        </Text>
      )}
      <Notice tone="danger" message={pickError} />
      {showing && (
        <View style={styles.results}>
          {results.map((r) => (
            <Pressable
              key={r.placeId}
              accessibilityRole="button"
              onPress={() => void pick(r.placeId, r.name)}
              style={({ pressed }) => [
                styles.result,
                pressed && { backgroundColor: colors.surfaceMuted },
              ]}
            >
              <Text variant="bodyStrong">{r.name}</Text>
              <Text variant="small" tone="muted">
                {r.address}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[2] },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[1] },
  shrink: { flexShrink: 1 },
  results: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceRaised,
    overflow: 'hidden',
    ...shadows.raised,
  },
  result: { minHeight: 48, padding: space[3], gap: 2 },
});
