import Link from 'next/link';
import { t } from '@outpost/i18n';
import { paperStyles } from '@/components/surfaces';
import { buttonStyles } from '@/components/button-styles';
import { fieldBox } from '@/components/field-styles';
import { serverApi } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { isolate } from '@/lib/venue-link';
import { AddVendorForm, EditVendorForm } from './venue-forms';

/**
 * The Venues tab (ADR 0049), admins only: who hosts can ask, how staff checked
 * the contact, and what went wrong. Staff never answer for a venue.
 */
export async function VenuesTab({ q, cursor }: { q?: string; cursor?: string }) {
  const api = await serverApi();
  const data = await api
    .GET('/v1/admin/vendors', {
      params: { query: { ...(q && { q }), ...(cursor && { cursor }) } },
    })
    .then((r) => r.data ?? null)
    .catch(() => null);
  const items = data?.items ?? [];
  // A failed load is not "no venues": say so, with a way to try again.
  const here = `/admin?tab=venues${q ? `&q=${encodeURIComponent(q)}` : ''}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  }`;
  return (
    <section className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{t('adminVenues.intro')}</p>
      {/* Named, because the header has a search of its own. */}
      <form
        method="get"
        action="/admin"
        role="search"
        aria-label={t('adminVenues.search')}
        className="flex flex-wrap items-end gap-2"
      >
        <input type="hidden" name="tab" value="venues" />
        <div className="flex min-w-0 flex-[0_1_18rem] flex-col gap-1.5">
          <label htmlFor="vendor-q" className="text-sm font-semibold text-text">
            {t('adminVenues.search')}
          </label>
          <input id="vendor-q" name="q" defaultValue={q} maxLength={120} className={fieldBox} />
        </div>
        <button
          type="submit"
          className={`${buttonStyles({ tone: 'secondary' })} hover:bg-surface-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info`}
        >
          {t('adminVenues.searchButton')}
        </button>
      </form>

      {!data ? (
        <div role="alert" className="flex flex-col gap-2">
          <p className="font-semibold text-danger">{t('adminVenues.loadFailed')}</p>
          <Link
            href={here}
            className="tap-link self-start font-semibold text-accent-pressed underline-offset-4 hover:underline"
          >
            {t('common.retry')}
          </Link>
        </div>
      ) : items.length === 0 ? (
        <p className="text-text-muted">{q ? t('adminVenues.noMatch') : t('adminVenues.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((v) => (
            <li
              key={v.id}
              className={paperStyles('paper', 'flex flex-col gap-2 p-5 wrap-anywhere')}
            >
              <p className="font-bold text-text">{isolate(v.name)}</p>
              {/* Each name isolated: one saved before #103 can still hold direction marks. */}
              <p className="text-sm text-text-muted">
                {v.venues.map((p) => isolate(p.name)).join(', ')}
              </p>
              <p className="text-sm text-text">
                {t(`adminVenues.statusValue.${v.status}`)} ·{' '}
                {v.contactEmail ?? t('adminVenues.contactNone')}
                {v.optedOut && <> · {t('adminVenues.optedOut')}</>}
              </p>
              <p className="text-sm text-text-muted">
                {t('adminVenues.checked', {
                  method: t(`adminVenues.method.${v.checkMethod}`),
                  when: shortDateTime(v.checkedAt),
                })}
              </p>
              {v.checkNote && <p className="text-sm text-text-muted">{v.checkNote}</p>}
              {v.flags > 0 && (
                <p className="text-sm font-semibold text-danger">
                  {t('adminVenues.flags', { count: v.flags })}
                </p>
              )}
              {v.lastSendFailureAt && (
                <p className="text-sm text-text-muted">
                  {t('adminVenues.lastFailure', { when: shortDateTime(v.lastSendFailureAt) })}
                </p>
              )}
              <details>
                <summary className="min-h-11 cursor-pointer py-2 font-semibold text-accent-pressed">
                  {t('adminVenues.edit', { name: isolate(v.name) })}
                </summary>
                <div className="mt-3">
                  <EditVendorForm vendor={v} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {data?.nextCursor && (
        <Link
          href={`/admin?tab=venues&cursor=${encodeURIComponent(data.nextCursor)}${
            q ? `&q=${encodeURIComponent(q)}` : ''
          }`}
          className="tap-link self-start font-semibold text-accent-pressed underline-offset-4 hover:underline"
        >
          {t('adminVenues.more')}
        </Link>
      )}

      <AddVendorForm />
    </section>
  );
}
