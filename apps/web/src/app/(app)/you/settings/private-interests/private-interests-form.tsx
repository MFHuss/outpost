'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Label, Tag, TagGroup, TagList } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { Button } from '@/components/button';
import { Checkbox, FormError } from '@/components/fields';
import { deletePrivateInterests, setPrivateInterests } from '../../../social-actions';
import { leaveOnboarding } from '../../actions';

type Tag = Schemas['TagDto'];

const GROUPS: { category: Tag['category']; label: MessageKey }[] = [
  { category: 'culture_heritage', label: 'privacy.quietCulture' },
  { category: 'faith', label: 'privacy.quietFaith' },
  { category: 'language', label: 'privacy.quietLanguage' },
  { category: 'identity', label: 'privacy.quietIdentity' },
];

const DATE: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
};

/**
 * Screens 1.8 (onboarding, skippable) and 9.2 (settings: view, change, delete).
 * Saving needs the consent sentence ticked every time; deleting also withdraws
 * consent (ADR 0008). These choices are never shown to anyone else.
 */
export function PrivateInterestsForm({
  tags,
  current,
  mode,
}: {
  tags: Tag[];
  current: Schemas['PrivateInterestsDto'] | null;
  mode: 'onboarding' | 'settings';
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(current?.tagIds ?? []);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [pending, start] = useTransition();
  const hasSaved = !!current?.consentedAt;

  const groups = [
    ...GROUPS.map((g) => ({
      title: t(g.label),
      tags: tags.filter((tag) => tag.category === g.category),
    })),
    {
      title: '',
      tags: tags.filter((tag) => !GROUPS.some((g) => g.category === tag.category)),
    },
  ].filter((g) => g.tags.length);

  const save = () =>
    start(async () => {
      if (!consent) return setError(t('privateInterests.consentNeeded'));
      const res = await setPrivateInterests(selected);
      if (res.error) return setError(tDynamic(res.error));
      setError(undefined);
      setConsent(false);
      if (mode === 'onboarding') return leaveOnboarding();
      setMessage(t('privateInterests.saved'));
      router.refresh();
    });

  const remove = () =>
    start(async () => {
      const res = await deletePrivateInterests();
      if (res.error) return setError(tDynamic(res.error));
      setSelected([]);
      setConsent(false);
      setMessage(t('privateInterests.deleted'));
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-6">
      <FormError message={error} />
      {message && (
        <p
          role="status"
          className="rounded-md bg-success-surface px-4 py-3 font-semibold text-success"
        >
          {message}
        </p>
      )}
      {mode === 'settings' && (
        <p className="text-sm text-text-muted">
          {hasSaved
            ? t('privateInterests.consentedOn', {
                date: formatInZone(current!.consentedAt!, 'America/Edmonton', DATE),
              })
            : t('privateInterests.none')}
        </p>
      )}

      <div className="flex flex-col gap-5">
        {groups.map((g) => {
          const ids = new Set(g.tags.map((tag) => tag.id));
          return (
            <TagGroup
              key={g.title || 'other'}
              aria-label={g.title || t('privateInterests.title')}
              selectionMode="multiple"
              selectedKeys={selected.filter((id) => ids.has(id))}
              onSelectionChange={(keys) =>
                setSelected([...selected.filter((id) => !ids.has(id)), ...[...keys].map(String)])
              }
              className="flex flex-col gap-2"
            >
              {g.title && <Label className="text-sm font-semibold text-text">{g.title}</Label>}
              <TagList className="flex flex-wrap gap-2">
                {g.tags.map((tag) => (
                  <Tag
                    key={tag.id}
                    id={tag.id}
                    className="min-h-10 cursor-pointer rounded-md border-2 border-border-strong bg-surface px-4 py-1.5 text-sm font-medium text-text outline-hidden data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info data-[selected]:border-accent data-[selected]:bg-accent-surface data-[selected]:text-accent-pressed"
                  >
                    {tag.label}
                  </Tag>
                ))}
              </TagList>
            </TagGroup>
          );
        })}
      </div>

      <Checkbox isSelected={consent} onChange={setConsent}>
        <span className="text-base text-text">{t('privateInterests.consent')}</span>
      </Checkbox>

      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" isDisabled={pending || selected.length === 0 || !consent} onPress={save}>
          {t('privateInterests.save')}
        </Button>
        {mode === 'onboarding' && (
          <Button tone="quiet" isDisabled={pending} onPress={() => start(() => leaveOnboarding())}>
            {t('privateInterests.skip')}
          </Button>
        )}
      </div>

      {mode === 'settings' && hasSaved && (
        <section className="flex flex-col gap-2 border-t border-border pt-5">
          <p className="text-sm text-text-muted">{t('privateInterests.deleteHelp')}</p>
          <Button tone="secondary" className="self-start" isDisabled={pending} onPress={remove}>
            {t('privateInterests.delete')}
          </Button>
        </section>
      )}
    </div>
  );
}
