import Link from 'next/link';
import { MagnifyingGlass, Plus } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { LinkButton } from '@/components/link-button';
import { hasSession, serverApi } from '@/lib/api';
import { PeopleHub } from '../you/people/people-hub';
import { CommunityList } from './community-card';
import { EmptyNote, PageTitle, SectionHeading } from '@/components/surfaces';

export const metadata = { title: t('community.explore') };

/** Browse communities (Explore's "Communities", identity-communities.md). */
export default async function CommunitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tag?: string }>;
}) {
  const sp = await searchParams;
  const signedIn = await hasSession();
  const api = await serverApi();
  const [{ data: all }, mine, { data: tags }] = await Promise.all([
    api.GET('/v1/communities', {
      params: { query: { ...(sp.q && { q: sp.q }), ...(sp.tag && { tag: sp.tag }) } },
    }),
    signedIn ? api.GET('/v1/communities/mine').then((r) => r.data ?? []) : Promise.resolve([]),
    api.GET('/v1/tags'),
  ]);
  const filtered = !!(sp.q || sp.tag);
  const activeTag = (tags ?? []).find((tag) => tag.slug === sp.tag);
  const mineIds = new Set(mine.map((c) => c.id));
  const others = (all ?? []).filter((c) => filtered || !mineIds.has(c.id));

  return (
    <div className="flex flex-col gap-6">
      {signedIn && <PeopleHub current="communities" />}
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageTitle className="min-w-0 wrap-anywhere">
            {activeTag ? `${t('community.explore')}: ${activeTag.label}` : t('community.explore')}
          </PageTitle>
          {signedIn && (
            <LinkButton href="/c/new" tone="secondary">
              <Plus aria-hidden className="size-5" />
              {t('community.new')}
            </LinkButton>
          )}
        </div>
        <p className="text-text-muted">{t('community.exploreBody')}</p>
      </header>

      <form
        action="/c"
        className="flex gap-2"
        role="search"
        aria-label={t('community.searchLabel')}
      >
        {sp.tag && <input type="hidden" name="tag" value={sp.tag} />}
        <label className="sr-only" htmlFor="cq">
          {t('community.searchLabel')}
        </label>
        <input
          key={sp.q ?? ''}
          id="cq"
          name="q"
          type="search"
          defaultValue={sp.q}
          maxLength={100}
          placeholder={t('community.searchPlaceholder')}
          className="min-h-11 w-full min-w-0 rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text placeholder:text-text-muted"
        />
        <Button type="submit" tone="secondary" aria-label={t('explore.search')}>
          <MagnifyingGlass aria-hidden className="size-5" />
        </Button>
      </form>

      {!filtered && mine.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="yours">
          <SectionHeading id="yours">{t('community.yours')}</SectionHeading>
          <CommunityList communities={mine} />
        </section>
      )}

      <section className="flex flex-col gap-3">
        {/* Only the count is announced when a search or filter changes, not the whole list. */}
        <p role="status" className="sr-only">
          {filtered ? t('community.results', { count: others.length }) : ''}
        </p>
        {filtered && (
          <Link
            href="/c"
            className="tap-link self-start text-sm font-semibold text-accent-pressed hover:underline"
          >
            {t('explore.clear')}
          </Link>
        )}
        {others.length ? (
          <CommunityList communities={others} />
        ) : (
          (filtered || mine.length === 0) && <EmptyNote>{t('community.none')}</EmptyNote>
        )}
      </section>
    </div>
  );
}
