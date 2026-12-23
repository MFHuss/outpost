'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import {
  ComboBox,
  ComboBoxStateContext,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Text,
  FieldError,
} from 'react-aria-components';
import { MapPin } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { FormError } from './fields';

interface Candidate {
  placeId: string;
  name: string;
  address: string;
}

export interface PickedVenue {
  id: string;
  name: string;
  address: string;
  /** Set when picked here; the private-place form uses it as the rough area. */
  lat?: number;
  lng?: number;
}

/**
 * Closes the list when a search or a pick fails. The message sits under the field, where
 * an open list covers it and hides it from screen readers. It can be opened again.
 */
function CloseListOn({ failure }: { failure: boolean }) {
  const list = useContext(ComboBoxStateContext);
  const seen = useRef(false);
  useEffect(() => {
    if (failure && !seen.current) list?.setOpen(false);
    seen.current = failure;
  }, [failure, list]);
  return null;
}

/**
 * Screen 5.2 place search. Searches as you type (through /api/venues/search,
 * which uses Google Places once the key is set), and stores the pick as a venue.
 */
export function VenuePicker({
  value,
  onChange,
  errorMessage,
  labelText,
  helpText,
}: {
  value: PickedVenue | null;
  onChange: (venue: PickedVenue | null) => void;
  errorMessage?: string;
  labelText?: string;
  helpText?: string;
}) {
  const [query, setQuery] = useState(value?.name ?? '');
  const [items, setItems] = useState<Candidate[]>([]);
  // The last search that finished: what it asked for, and whether it failed. A failed search
  // is not "no places match", and neither is one that has not answered yet.
  const [answer, setAnswer] = useState<{ query: string; failed: boolean }>();
  const [pickFailed, setPickFailed] = useState(false);
  // Each pick gets a number; the answer to one that was typed over is ignored.
  const picks = useRef(0);

  const searching = query.trim().length >= 2 && query !== value?.name;
  // The picked place stays in the list, so the combo box keeps showing it when focus leaves.
  const selected: Candidate | null = value
    ? { placeId: `venue:${value.id}`, name: value.name, address: value.address }
    : null;
  const shown = searching ? items : selected ? [selected] : [];
  const answered = searching && answer?.query === query;
  const searchFailed = answered && answer.failed;

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let found: Candidate[] | null = null;
      try {
        const res = await fetch(`/api/venues/search?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        if (res.ok) found = await res.json();
      } catch {
        // No connection, or aborted by the next keystroke (which answers for itself).
      }
      if (controller.signal.aborted) return;
      setItems(found ?? []);
      setAnswer({ query, failed: !found });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searching]);

  async function pick(placeId: string) {
    if (placeId === selected?.placeId) return;
    const candidate = items.find((c) => c.placeId === placeId);
    if (!candidate) return;
    const n = ++picks.current;
    setQuery(candidate.name);
    setPickFailed(false);
    let venue: PickedVenue | null = null;
    try {
      const res = await fetch('/api/venues/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ placeId }),
      });
      if (res.ok) venue = await res.json();
    } catch {
      // No connection: said below like any other failure.
    }
    if (n !== picks.current) return;
    if (!venue) return setPickFailed(true);
    setQuery(venue.name);
    onChange({
      id: venue.id,
      name: venue.name,
      address: venue.address,
      lat: venue.lat,
      lng: venue.lng,
    });
  }

  return (
    <ComboBox
      items={shown}
      selectedKey={selected?.placeId ?? null}
      inputValue={query}
      onInputChange={(v) => {
        setQuery(v);
        if (v !== query) {
          picks.current++;
          setPickFailed(false);
        }
        // Typing something else clears the pick; a blur that restores the name doesn't.
        if (value && v !== value.name) onChange(null);
      }}
      onSelectionChange={(key) => key && void pick(String(key))}
      allowsEmptyCollection
      menuTrigger="input"
      isInvalid={!!errorMessage}
      className="flex flex-col gap-1.5"
    >
      <CloseListOn failure={searchFailed || pickFailed} />
      <Label className="text-sm font-semibold text-text">
        {labelText ?? t('create.venueLabel')}
      </Label>
      <Input
        placeholder={t('create.venuePlaceholder')}
        className="min-h-12 w-full rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger"
      />
      {value ? (
        <Text slot="description" className="flex items-center gap-1 text-sm text-text-muted">
          <MapPin aria-hidden weight="fill" className="size-4 text-accent" />
          {value.address}
        </Text>
      ) : (
        <Text slot="description" className="text-sm text-text-muted">
          {helpText ?? t('create.venueHelp')}
        </Text>
      )}
      <FieldError className="text-sm font-medium text-danger">{errorMessage}</FieldError>
      <FormError
        message={
          searchFailed
            ? t('create.venueSearchFailed')
            : pickFailed
              ? t('create.venuePickFailed')
              : undefined
        }
      />
      <Popover className="w-(--trigger-width) rounded-md bg-surface shadow-raised">
        <ListBox<Candidate>
          className="max-h-72 overflow-auto p-1 outline-none"
          renderEmptyState={() =>
            answered ? (
              <p className="p-3 text-sm text-text-muted">{t('create.venueEmpty')}</p>
            ) : null
          }
        >
          {(item) => (
            <ListBoxItem
              id={item.placeId}
              textValue={item.name}
              className="flex cursor-pointer flex-col rounded-sm px-3 py-2 outline-none data-[focused]:bg-surface-muted"
            >
              <span className="font-semibold text-text">{item.name}</span>
              <span className="text-sm text-text-muted">{item.address}</span>
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}
