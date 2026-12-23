import Link from 'next/link';
import { ListBullets, MapTrifold } from '@phosphor-icons/react/dist/ssr';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { localWeekday, startOfLocalDay } from '@outpost/validation';
import { EmptyNote, PageTitle, Paper, SectionHeading } from '@/components/board';
import { buttonStyles } from '@/components/button-styles';
import { chipStyles } from '@/components/chip-styles';
import { EventSummaryCard } from '@/components/event-summary-card';
import { PlanDays, PlanGroup, PlanRows } from '@/components/plan-list';
import { hasSession, serverApi } from '@/lib/api';
import { CommunityList } from '../c/community-card';
import { groupByArea } from './areas';
import { EventMap } from './event-map';
import { NearMe } from './near-me';
import { resultsLine } from './results';
import { SearchForm } from './search-form';

export const metadata = { title: t('nav.explore') };

const TZ = 'America/Edmonton';
type When = 'any' | 'today' | 'weekend' | 'week';

function range(when: When, now = new Date()): { from?: string; to?: string } {
  if (when === 'today')
    return { from: now.toISOString(), to: startOfLocalDay(now, TZ, 1).toISOString() };
  if (when === 'week')
    return { from: now.toISOString(), to: new Date(now.getTime() + 7 * 86_400_000).toISOString() };
  if (when === 'weekend') {
    const day = localWeekday(now, TZ); // 0 Sunday ... 6 Saturday
    const toSaturday = day === 0 ? -1 : 6 - day;
    const saturday = startOfLocalDay(now, TZ, toSaturday);
    const monday = startOfLocalDay(now, TZ, toSaturday + 2);
    return { from: (saturday > now ? saturday : now).toISOString(), to: monday.toISOString() };
  }
  return {};
}

type Search = {
  q?: string;
  tag?: string;
  when?: string;
  lat?: string;
  lng?: string;
  cursor?: string;
  view?: string;
};

/** Set to a MapLibre style URL to turn the map on; otherwise Explore groups by area (no fake map). */
const mapStyleUrl = () => process.env.NEXT_PUBLIC_MAP_STYLE_URL || undefined;
const SHELF = 4;

/**
 * A few plans with their photos: a row to swipe on a phone, a grid from 36rem, all four across
 * from 66rem (of the page's own width).
 */
function Shelf({ events }: { events: Schemas['EventSummaryDto'][] }) {
  return (
    // The padding leaves room for the cards' focus ring, which a scroller would cut off.
    <ul className="-mx-4 -my-2 flex gap-5 overflow-x-auto px-4 py-2 @min-[36rem]:mx-0 @min-[36rem]:grid @min-[36rem]:grid-cols-2 @min-[36rem]:gap-y-8 @min-[36rem]:overflow-visible @min-[36rem]:px-0 @min-[66rem]:grid-cols-4">
      {events.map((e) => (
        <li
          key={e.id}
          className="flex w-68 max-w-[85%] min-w-0 shrink-0 @min-[36rem]:w-auto @min-[36rem]:max-w-none"
        >
          <EventSummaryCard event={e} />
        </li>
      ))}
    </ul>
  );
}

/** Screens 3.1 to 3.4. No infinite feed: a page at a time, soonest first. */
export default async function ExplorePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const when: When = (['today', 'weekend', 'week'] as const).find((w) => w === sp.when) ?? 'any';
  const view = sp.view === 'map' ? 'map' : 'list';
  const styleUrl = mapStyleUrl();
  const signedIn = await hasSession();
  const api = await serverApi();
  // Shelves show on the first, unfiltered page only.
  const shelves = !(sp.q || sp.tag || sp.lat || sp.cursor || when !== 'any') && view === 'list';
  const [{ data: page }, { data: tags }, popular, forYou, communities] = await Promise.all([
    api.GET('/v1/explore', {
      params: {
        query: {
          ...range(when),
          ...(sp.q && { q: sp.q }),
          ...(sp.tag && { tag: sp.tag }),
          ...(sp.lat && sp.lng && { lat: Number(sp.lat), lng: Number(sp.lng) }),
          ...(sp.cursor && { cursor: sp.cursor }),
        },
      },
    }),
    api.GET('/v1/tags'),
    shelves ? api.GET('/v1/explore/popular').then((r) => r.data ?? []) : Promise.resolve([]),
    shelves && signedIn
      ? api.GET('/v1/explore/for-you').then((r) => r.data ?? [])
      : Promise.resolve([]),
    sp.cursor || sp.lat || when !== 'any' || view === 'map'
      ? Promise.resolve([])
      : api
          .GET('/v1/communities', {
            params: { query: { ...(sp.q && { q: sp.q }), ...(sp.tag && { tag: sp.tag }) } },
          })
          .then((r) => r.data ?? []),
  ]);

  const clusters = (tags ?? []).filter((tag) => tag.category === 'activity' && !tag.parentSlug);
  const focus = (tags ?? []).filter(
    (tag) => ['culture_heritage', 'faith', 'language'].includes(tag.category) && !tag.parentSlug,
  );
  const activeTag = (tags ?? []).find((tag) => tag.slug === sp.tag);
  const filtered = !!(sp.q || sp.tag || sp.lat || when !== 'any');
  const items = page?.items ?? [];
  const pinned = items.filter((e) => e.location);
  const results = resultsLine(items.length, { more: !!page?.nextCursor, later: !!sp.cursor });
  const resultsText = t(results.key, { count: results.count });

  const href = (change: Partial<Search>) => {
    const next = new URLSearchParams(
      Object.entries({ ...sp, cursor: undefined, ...change }).filter(
        (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
      ),
    );
    const qs = next.toString();
    return qs ? `/explore?${qs}` : '/explore';
  };
  // Near me sorts by distance, so grouping by day would scatter the list.
  const list = sp.lat ? <PlanRows events={items} showTags /> : <PlanDays events={items} showTags />;
  // One shelf after the other shouldn't show the same plan twice.
  const picked = forYou.slice(0, SHELF);
  const others = popular.filter((e) => !picked.some((p) => p.id === e.id)).slice(0, SHELF);
  // A search keeps the filters that are on.
  const keep = {
    tag: sp.tag,
    when: when === 'any' ? undefined : when,
    ...(sp.lat && sp.lng && { lat: sp.lat, lng: sp.lng }),
    view: view === 'map' ? 'map' : undefined,
  };
  const narrowed = !!(sp.tag || sp.lat || when !== 'any');

  return (
    // Wide, so the 58rem below is the header's 62rem less the page's padding (nav.tsx).
    <div data-page="wide" className="@container flex flex-col gap-6">
      <PageTitle>{activeTag?.label ?? t('explore.title')}</PageTitle>

      {/* From 58rem a member has the search field in the header, and one is enough. */}
      <SearchForm
        id="q"
        q={sp.q}
        keep={keep}
        label={t('explore.searchLabel')}
        placeholder={t('explore.searchPlaceholder')}
        className={`flex max-w-2xl ${signedIn ? '@min-[58rem]:hidden' : ''}`}
      />

      <div className="flex flex-wrap gap-2">
        <nav aria-label={t('explore.when')} className="contents">
          {(['any', 'today', 'weekend', 'week'] as const).map((w) => (
            <Link
              key={w}
              href={href({ when: w === 'any' ? undefined : w })}
              className={chipStyles(when === w)}
              aria-current={when === w ? 'true' : undefined}
            >
              {w === 'any' ? t('explore.anytime') : t(`explore.${w}`)}
            </Link>
          ))}
        </nav>
        <NearMe active={!!(sp.lat && sp.lng)} />
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="clusters">
        <SectionHeading id="clusters">{t('explore.clusters')}</SectionHeading>
        <nav
          aria-labelledby="clusters"
          className="-mx-4 -my-2 flex gap-2 overflow-x-auto px-4 py-2 @min-[40rem]:mx-0 @min-[40rem]:flex-wrap @min-[40rem]:overflow-visible @min-[40rem]:px-0"
        >
          <Link
            href={href({ tag: undefined })}
            className={chipStyles(!sp.tag)}
            aria-current={!sp.tag ? 'true' : undefined}
          >
            {t('explore.all')}
          </Link>
          {clusters.map((c) => (
            <Link
              key={c.slug}
              href={href({ tag: c.slug })}
              className={chipStyles(sp.tag === c.slug)}
              aria-current={sp.tag === c.slug ? 'true' : undefined}
            >
              {c.label}
            </Link>
          ))}
        </nav>
      </section>

      {picked.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="for-you">
          <SectionHeading id="for-you">{t('explore.forYou')}</SectionHeading>
          <Shelf events={picked} />
        </section>
      )}

      {others.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="popular">
          <SectionHeading id="popular">{t('explore.popular')}</SectionHeading>
          <Shelf events={others} />
        </section>
      )}

      <section className="flex flex-col gap-5" aria-labelledby="all-events">
        {/* Only the count is announced when a filter changes, not the whole list. */}
        <p role="status" className="sr-only">
          {filtered ? resultsText : ''}
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <SectionHeading id="all-events">
            {filtered ? resultsText : t('explore.allEvents')}
          </SectionHeading>
          {filtered && (
            <Link
              href="/explore"
              className="tap-link text-sm font-semibold text-accent-pressed hover:underline"
            >
              {t('explore.clear')}
            </Link>
          )}
          {signedIn && narrowed && (
            // The header's field searches everything. This one stays inside the filters.
            <SearchForm
              id="q-within"
              q={sp.q}
              keep={keep}
              label={t('exploreList.searchWithin')}
              placeholder={t('exploreList.searchWithin')}
              className="hidden w-90 @min-[58rem]:flex"
            />
          )}
          <nav aria-label={t('explore.view')} className="flex flex-wrap gap-2 sm:ms-auto">
            {(['list', 'map'] as const).map((v) => (
              <Link
                key={v}
                href={href({ view: v === 'list' ? undefined : v })}
                className={chipStyles(view === v)}
                aria-current={view === v ? 'true' : undefined}
              >
                {v === 'list' ? (
                  <ListBullets aria-hidden className="size-5" />
                ) : (
                  <MapTrifold aria-hidden className="size-5" />
                )}
                {v === 'list'
                  ? t('explore.list')
                  : styleUrl
                    ? t('explore.map')
                    : t('explore.byArea')}
              </Link>
            ))}
          </nav>
        </div>
        {items.length === 0 ? (
          <EmptyNote>{filtered ? t('explore.empty') : t('explore.emptyCity')}</EmptyNote>
        ) : view === 'map' && styleUrl ? (
          <>
            {pinned.length ? (
              <EventMap
                styleUrl={styleUrl}
                events={pinned.map((e) => ({
                  slug: e.slug,
                  title: e.title,
                  lat: e.location!.lat,
                  lng: e.location!.lng,
                }))}
              />
            ) : (
              <EmptyNote>{t('explore.mapEmpty')}</EmptyNote>
            )}
            {items.length > pinned.length && (
              <p className="text-sm text-text-muted">
                {t('explore.mapPinsHidden', { count: items.length - pinned.length })}
              </p>
            )}
            {list}
          </>
        ) : view === 'map' ? (
          <>
            <p className="text-sm text-text-muted">{t('explore.areaNote')}</p>
            {groupByArea(items).map((g) => (
              <PlanGroup key={g.area ?? 'hidden'} title={g.area ?? t('explore.placeHidden')}>
                <PlanRows events={g.events} showTags />
              </PlanGroup>
            ))}
          </>
        ) : (
          list
        )}
        {page?.nextCursor && (
          <Link
            href={href({ cursor: page.nextCursor })}
            className={buttonStyles({
              tone: 'secondary',
              className:
                'self-center focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
            })}
          >
            {t('explore.more')}
          </Link>
        )}
      </section>

      {communities.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="communities">
          <SectionHeading id="communities">{t('community.explore')}</SectionHeading>
          <p className="text-sm text-text-muted">{t('community.exploreBody')}</p>
          <CommunityList communities={communities.slice(0, SHELF)} />
          <Link
            href={sp.tag ? `/c?tag=${encodeURIComponent(sp.tag)}` : '/c'}
            className="tap-link self-start text-sm font-semibold text-accent-pressed hover:underline"
          >
            {t('explore.seeAllCommunities')}
          </Link>
        </section>
      )}

      <Paper
        as="section"
        tone="note"
        className="flex flex-col gap-3 p-5"
        aria-labelledby="find-your-people"
      >
        <h2 id="find-your-people" className="text-xl font-bold text-text">
          {t('explore.findYourPeople')}
        </h2>
        <p className="text-sm text-text-muted">{t('explore.findYourPeopleBody')}</p>
        <ul className="flex flex-wrap gap-2">
          {focus.map((tag) => (
            <li key={tag.slug}>
              <Link
                href={href({ tag: tag.slug })}
                className={chipStyles(sp.tag === tag.slug)}
                aria-current={sp.tag === tag.slug ? 'true' : undefined}
              >
                {tag.label}
              </Link>
            </li>
          ))}
        </ul>
      </Paper>
    </div>
  );
}
