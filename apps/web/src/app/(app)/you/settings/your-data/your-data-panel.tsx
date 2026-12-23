'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/fields';
import { useKeepFocusInList } from '@/components/swap-focus';
import {
  exportDate,
  idleLines,
  POLL_EVERY_MS,
  POLL_FOR_MS,
  readyAnnouncement,
  type ExportScreen,
} from '@/lib/data-export';
import { dataExportLink, deleteDataExport, requestDataExport } from '../../data-actions';

function Note({ error, children }: { error?: boolean; children: React.ReactNode }) {
  return (
    <p
      role={error ? 'alert' : 'status'}
      className={`text-sm ${error ? 'text-danger' : 'text-text-muted'}`}
    >
      {children}
    </p>
  );
}

/** While a copy is being prepared: ask the server again every 10 s, for up to 5 minutes. */
function Building() {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (gaveUp) return;
    const started = Date.now();
    const id = setInterval(() => {
      if (Date.now() - started >= POLL_FOR_MS) setGaveUp(true);
      else router.refresh();
    }, POLL_EVERY_MS);
    return () => clearInterval(id);
  }, [router, gaveUp]);
  return (
    <>
      <p role="status" className="text-text">
        {t('yourData.building')}
      </p>
      {gaveUp && (
        <div>
          <Button
            tone="secondary"
            onPress={() => {
              setGaveUp(false);
              router.refresh();
            }}
          >
            {t('yourData.checkAgain')}
          </Button>
        </div>
      )}
    </>
  );
}

function RequestForm({ privateAddressCount }: { privateAddressCount: number }) {
  const [addresses, setAddresses] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      {privateAddressCount > 0 && (
        <div className="flex flex-col gap-1">
          <Checkbox isSelected={addresses} onChange={setAddresses}>
            {t('yourData.includeAddresses', { count: privateAddressCount })}
          </Checkbox>
          <p className="pl-9 text-sm text-text-muted">{t('yourData.includeAddressesHelp')}</p>
        </div>
      )}
      <div>
        <Button
          isDisabled={pending}
          onPress={() =>
            start(async () => {
              const res = await requestDataExport(addresses);
              setError(res.error);
            })
          }
        >
          {t('yourData.request')}
        </Button>
      </div>
      {error && <Note error>{tDynamic(error)}</Note>}
    </div>
  );
}

/**
 * The two download buttons. The link is fetched on press and the browser is sent to it
 * straight away; it is never rendered, stored in state or put in the address bar of a
 * page (the file comes as an attachment, ADR 0051).
 */
function Downloads() {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const get = (format: 'html' | 'json') =>
    start(async () => {
      setError(undefined);
      const res = await dataExportLink(format);
      if ('error' in res) setError(res.error);
      else window.location.assign(res.url);
    });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button isDisabled={pending} onPress={() => get('html')}>
          {t('yourData.downloadHtml')}
        </Button>
        <Button tone="secondary" isDisabled={pending} onPress={() => get('json')}>
          {t('yourData.downloadJson')}
        </Button>
      </div>
      <p className="text-sm text-text-muted">{t('yourData.linkNote')}</p>
      {error && <Note error>{tDynamic(error)}</Note>}
    </div>
  );
}

/** Screen 9.10's changing part: asking, waiting, downloading and deleting. */
export function YourDataPanel({
  screen,
  privateAddressCount,
}: {
  screen: Exclude<ExportScreen, { kind: 'unavailable' }>;
  privateAddressCount: number;
}) {
  const [sawBuilding, setSawBuilding] = useState(false);
  const [deleted, setDeleted] = useState(false);
  // Set while rendering, so each is a change of state and not of the poll: the announcement
  // text changes once when the copy turns ready, and not on every refresh.
  if (screen.kind === 'building' && !sawBuilding) setSawBuilding(true);
  if (screen.kind === 'building' && deleted) setDeleted(false);
  // The delete button unmounts with the ready state: focus lands on the line that says so.
  const root = useKeepFocusInList<HTMLDivElement>(screen.kind);
  const del = async () => {
    const res = await deleteDataExport();
    if (!res.error) setDeleted(true);
    return res;
  };
  const announcement = readyAnnouncement(screen.kind, sawBuilding);
  return (
    <div ref={root} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      <div role="status" className="sr-only">
        {announcement}
      </div>
      <Body screen={screen} privateAddressCount={privateAddressCount} del={del} deleted={deleted} />
    </div>
  );
}

/**
 * Says the copy is gone and takes focus when it appears (the delete button that had focus
 * is gone). The list hook also lands here when the screen changes first.
 */
function DeletedNote() {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.getAttribute('tabindex') === '-1') {
      ref.current?.focus();
    }
  }, []);
  return (
    <p ref={ref} data-list-empty tabIndex={-1} className="text-text outline-none">
      {t('yourData.deleted')}
    </p>
  );
}

function Body({
  screen,
  privateAddressCount,
  del,
  deleted,
}: {
  screen: Exclude<ExportScreen, { kind: 'unavailable' }>;
  privateAddressCount: number;
  del: () => Promise<{ error?: string }>;
  deleted: boolean;
}) {
  switch (screen.kind) {
    case 'building':
      return <Building />;
    case 'ready':
      return (
        <>
          <h2 className="text-lg font-bold text-text">{t('yourData.readyTitle')}</h2>
          <p className="text-text">
            {t('yourData.readyUntil', { date: exportDate(screen.expiresAt) })}
          </p>
          <p className="text-sm text-text-muted">
            {screen.includeAddresses
              ? t('yourData.readyWithAddresses')
              : t('yourData.readyWithoutAddresses')}
          </p>
          {screen.counts && (
            <p className="text-sm text-text-muted">{t('yourData.readyCounts', screen.counts)}</p>
          )}
          <Downloads />
          <p className="text-sm font-semibold text-text">{t('yourData.keepSafe')}</p>
          <ul className="border-t border-border pt-4">
            <li>
              <ActionButton
                action={del}
                args={[]}
                tone="quiet"
                className="self-start px-0"
                confirm={
                  screen.askAgainAfter
                    ? t('yourData.deleteConfirm', { date: exportDate(screen.askAgainAfter) })
                    : t('yourData.deleteConfirmAnyTime')
                }
                confirmLabel={t('yourData.delete')}
                cancelLabel={t('common.cancel')}
              >
                {t('yourData.delete')}
              </ActionButton>
            </li>
          </ul>
        </>
      );
    case 'idle':
      return (
        <>
          {deleted && <DeletedNote />}
          {idleLines(screen).map((line) => (
            <p
              key={line.key}
              className={`text-sm ${line.key === 'yourData.failed' || line.key === 'yourData.failedWait' ? 'text-danger' : 'text-text-muted'}`}
            >
              {t(line.key, line.date ? { date: exportDate(line.date) } : undefined)}
            </p>
          ))}
          {!screen.askAgainAfter && <RequestForm privateAddressCount={privateAddressCount} />}
        </>
      );
  }
}
