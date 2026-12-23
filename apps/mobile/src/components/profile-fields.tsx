import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { CALGARY_NEIGHBOURHOODS } from '@outpost/validation';
import { colors, radius, space } from '@/lib/theme';
import { ToggleTag } from './chip';
import { useRevealWhen } from './screen';
import { Text } from './text';
import { TextField } from './text-field';

/** Screen 1.6. A name from the list only, never an address. */
export function NeighbourhoodField({
  value,
  onChange,
  error,
  label = t('onboarding.area.label'),
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
  label?: string;
}) {
  const [query, setQuery] = useState(value);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || q === value.toLowerCase()) return [];
    return CALGARY_NEIGHBOURHOODS.filter((n) => n.toLowerCase().includes(q)).slice(0, 6);
  }, [query, value]);

  const root = useRevealWhen(matches.length > 0);

  return (
    <View ref={root} style={styles.field}>
      <TextField
        label={label}
        placeholder={t('onboarding.area.placeholder')}
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          if (value && v !== value) onChange('');
        }}
        error={error}
        autoCorrect={false}
      />
      {matches.length > 0 && (
        <View style={styles.list} accessibilityRole="list">
          {matches.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="button"
              onPress={() => {
                setQuery(name);
                onChange(name);
              }}
              style={({ pressed }) => [
                styles.option,
                pressed && { backgroundColor: colors.surfaceMuted },
              ]}
            >
              <Text>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

type TagDto = Schemas['TagDto'];

/** Screen 1.7: public interests only (activities and life stage), grouped by cluster. */
export function InterestsPicker({
  tags,
  selected,
  onChange,
}: {
  tags: TagDto[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const clusters = tags.filter((tg) => tg.category === 'activity' && !tg.parentSlug);
  const groups = [
    ...clusters.map((cl) => ({
      title: cl.label,
      tags: tags.filter((tg) => tg.parentSlug === cl.slug),
    })),
    { title: '', tags: tags.filter((tg) => tg.category === 'life_stage') },
  ].filter((g) => g.tags.length);
  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <View style={styles.groups}>
      {groups.map((g) => (
        <View key={g.title || 'life-stage'} style={styles.group}>
          {g.title ? <Text variant="smallStrong">{g.title}</Text> : null}
          <View style={styles.wrap}>
            {g.tags.map((tg) => (
              <ToggleTag
                key={tg.id}
                label={tg.label}
                selected={selected.includes(tg.id)}
                onPress={() => toggle(tg.id)}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Tags people may pick as public interests. */
export function publicInterestTags(tags: TagDto[]): TagDto[] {
  return tags.filter((tag) => tag.category === 'activity' || tag.category === 'life_stage');
}

const styles = StyleSheet.create({
  field: { gap: space[2] },
  list: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
  },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space[4] },
  groups: { gap: space[5] },
  group: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
