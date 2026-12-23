import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { t, type MessageKey } from '@outpost/i18n';
import { currentMe, serverApi } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { safeNextPath } from '@/lib/session';
import { staffConsoleIsOpen } from '@/lib/staff-guard';
import { isStaff, signInAgainPath } from '@/lib/staff-session';
import { TagDecision } from './tag-decision';
import { CoverPhotos, StaffPhoto } from './recap-report';
import { ReportActions } from './report-actions';
import { UserLookup } from './user-lookup';
import { VenuesTab } from './venues';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('admin.title') };

const TABS = [
  { id: 'reports', label: t('admin.reports') },
  { id: 'actioned', label: t('admin.actioned') },
  { id: 'dismissed', label: t('admin.dismissed') },
  { id: 'people', label: t('admin.users') },
  { id: 'tags', label: t('admin.tags') },
  { id: 'venues', label: t('adminVenues.tab'), adminOnly: true },
] as const;
type Tab = (typeof TABS)[number]['id'];

/**
 * Screen 11.6. Moderators and admins only; anyone else gets a plain 404 so the
 * page doesn't advertise itself. The API checks roles again on every call.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string; cursor?: string }>;
}) {
  const me = await currentMe();
  const isAdmin = me?.roles.includes('admin') ?? false;
  if (!me || !isStaff(me.roles)) notFound();

  const sp = await searchParams;
  const requested = sp.tab;
  // The proxy locks by path; ask again here so no console data is read while locked.
  if (!(await staffConsoleIsOpen())) redirect(signInAgainPath(requested));
  // Venues is for admins only; moderators don't see the tab at all.
  const tabs = TABS.filter((x) => !('adminOnly' in x) || isAdmin);
  const tab: Tab = tabs.some((x) => x.id === requested) ? (requested as Tab) : 'reports';

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <PageTitle>{t('admin.title')}</PageTitle>
        <p className="text-sm text-text-muted">{t('admin.intro')}</p>
      </header>

      <nav aria-label={t('admin.title')}>
        {/* Wraps: with the Venues tab the row is wider than a phone. */}
        <ul className="flex flex-wrap gap-1 border-b border-border">
          {tabs.map(({ id, label }) => {
            const on = id === tab;
            return (
              <li key={id}>
                <Link
                  href={id === 'reports' ? '/admin' : `/admin?tab=${id}`}
                  aria-current={on ? 'page' : undefined}
                  className={`-mb-px inline-flex min-h-11 items-center border-b-3 px-3 text-base font-semibold ${
                    on
                      ? 'border-accent text-accent-pressed'
                      : 'border-transparent text-text-muted hover:text-text'
                  }`}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === 'reports' && <ReportsQueue status="open" />}
      {tab === 'actioned' && <ReportsQueue status="actioned" />}
      {tab === 'dismissed' && <ReportsQueue status="dismissed" />}
      {tab === 'people' && <UserLookup />}
      {tab === 'tags' && <TagRequests isAdmin={isAdmin} />}
      {tab === 'venues' && isAdmin && (
        <VenuesTab q={sp.q?.slice(0, 120) || undefined} cursor={sp.cursor || undefined} />
      )}
    </div>
  );
}

/** Taken offline by a moderator, so Restore can bring it back. A recap photo can also be hidden. */
const RESTORABLE = ['suspended', 'removed', 'held'];

const EMPTY = {
  open: 'admin.empty',
  actioned: 'admin.noActioned',
  dismissed: 'admin.noDismissed',
} as const;

/**
 * Open reports, or the ones already acted on or dismissed. Acting resolves every
 * open report on the target, so a wrong Remove leaves the open queue; the
 * actioned list is the way back to Restore.
 */
async function ReportsQueue({ status }: { status: 'open' | 'actioned' | 'dismissed' }) {
  const api = await serverApi();
  const { data } = await api.GET('/v1/admin/reports', {
    params: { query: status === 'open' ? {} : { status } },
  });
  const reports = data ?? [];

  if (reports.length === 0) {
    return (
      <p className="rounded-hand bg-surface p-5 text-text-muted shadow-card">{t(EMPTY[status])}</p>
    );
  }

  // The API already sorts by priority (hate, safety and consent first), then oldest first.
  return (
    <div className="flex flex-col gap-4">
      {status === 'actioned' && (
        <p className="text-sm text-text-muted">{t('admin.actionedHelp')}</p>
      )}
      {status === 'dismissed' && (
        <p className="text-sm text-text-muted">{t('admin.dismissedHelp')}</p>
      )}
      <ol className="flex flex-col gap-4">
        {reports.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {r.priority === 0 && (
                <span className="rounded-sm bg-danger-surface px-2.5 py-0.5 font-bold text-danger">
                  {t('admin.highPriority')}
                </span>
              )}
              <span className="font-semibold text-text">
                {t(`report.${r.reason}` as MessageKey)}
              </span>
              <span className="text-text-muted">
                {t('admin.reportsOnTarget', { count: r.reportsOnTarget })}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                {t(`admin.target.${r.targetType}` as MessageKey)}
              </span>
              {safeNextPath(r.target.link) ? (
                <Link
                  href={safeNextPath(r.target.link)!}
                  className="text-lg font-bold text-text underline-offset-4 hover:underline"
                >
                  {r.target.label}
                </Link>
              ) : (
                <span className="text-lg font-bold text-text">
                  {r.target.label}{' '}
                  <span className="text-sm font-normal text-text-muted">({t('admin.gone')})</span>
                </span>
              )}
              <span className="text-sm text-text-muted">
                {t('admin.targetStatus', { status: r.target.status })}
              </span>
            </div>

            {r.details && (
              <blockquote className="border-l-3 border-border pl-3 text-text whitespace-pre-line">
                {r.details}
              </blockquote>
            )}

            <p className="text-sm text-text-muted">
              {t('admin.reportedBy', {
                name: `${r.reporter.displayName} (@${r.reporter.username})`,
                when: shortDateTime(r.createdAt),
              })}
            </p>

            {r.targetType === 'recap' && r.takenDown.length === 0 && (
              <StaffPhoto recapId={r.targetId} hasPhoto={!!r.target.hasPhoto} />
            )}
            {r.takenDown.length > 0 && (
              <CoverPhotos
                reportId={r.id}
                targetId={r.targetId}
                photos={r.takenDown}
                open={r.status === 'open' || r.status === 'in_review'}
              />
            )}

            <ReportActions
              reportId={r.id}
              targetType={r.targetType}
              canRestore={RESTORABLE.includes(r.target.status)}
              cover={r.takenDown.length > 0}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

async function TagRequests({ isAdmin }: { isAdmin: boolean }) {
  const api = await serverApi();
  const { data } = await api.GET('/v1/admin/tag-requests');
  const requests = data ?? [];

  return (
    <div className="flex flex-col gap-4">
      {!isAdmin && <p className="text-sm text-text-muted">{t('admin.tagsAdminOnly')}</p>}
      {requests.length === 0 ? (
        <p className="rounded-hand bg-surface p-5 text-text-muted shadow-card">
          {t('admin.noTags')}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 rounded-hand bg-surface p-5 shadow-card">
              <p className="text-lg font-bold text-text">{r.label}</p>
              <p className="text-sm text-text-muted">
                {t(`tagRequest.category.${r.category}` as MessageKey)} ·{' '}
                {shortDateTime(r.createdAt)}
              </p>
              {r.reason && (
                <p className="text-sm text-text">{t('admin.tagReason', { reason: r.reason })}</p>
              )}
              {isAdmin && <TagDecision id={r.id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
