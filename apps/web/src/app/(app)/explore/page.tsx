import Link from 'next/link';
import { ListBullets, MagnifyingGlass, MapTrifold } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { localWeekday, startOfLocalDay } from '@outpost/validation';
import { EmptyNote, PageTitle, Paper, SectionHeading } from '@/components/board';
import { Button } from '@/components/button';
import { buttonStyles } from '@/components/button-styles';
import { chipStyles } from '@/components/chip-styles';
import { EventBoard, EventList } from '@/components/event-summary-card';
import { hasSession, serverApi } from '@/lib/api';
import { CommunityList } from '../c/community-card';
import { groupByArea } from './areas';
import { EventMap } from './event-map';
import { NearMe } from './near-me';
import { resultsLine } from './results';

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
  const chip = (on: boolean) => chipStyles(on);
  // Near me sorts by distance, so grouping by day would scatter the list.
  const List = sp.lat ? EventList : EventBoard;

  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{activeTag?.label ?? t('explore.title')}</PageTitle>

      <form action="/explore" className="flex gap-2" role="search">
        {sp.tag && <input type="hidden" name="tag" value={sp.tag} />}
        {when !== 'any' && <input type="hidden" name="when" value={when} />}
        <label className="sr-only" htmlFor="q">
          {t('explore.searchLabel')}
        </label>
        <input
          id="q"
          name="q"
          type="search"
          defaultValue={sp.q}
          maxLength={100}
          placeholder={t('explore.searchPlaceholder')}
          className="min-h-12 w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text shadow-card outline-none focus:border-info"
        />
        <Button type="submit" tone="secondary" aria-label={t('explore.search')}>
          <MagnifyingGlass aria-hidden className="size-5" />
        </Button>
      </form>

      <div className="flex flex-col gap-3">
        <nav aria-label={t('explore.when')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {(['any', 'today', 'weekend', 'week'] as const).map((w) => (
            <Link
              key={w}
              href={href({ when: w === 'any' ? undefined : w })}
              className={chip(when === w)}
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
        <nav aria-labelledby="clusters" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <Link
            href={href({ tag: undefined })}
            className={chip(!sp.tag)}
            aria-current={!sp.tag ? 'true' : undefined}
          >
            {t('explore.all')}
          </Link>
          {clusters.map((c) => (
            <Link
              key={c.slug}
              href={href({ tag: c.slug })}
              className={chip(sp.tag === c.slug)}
              aria-current={sp.tag === c.slug ? 'true' : undefined}
            >
              {c.label}
            </Link>
          ))}
        </nav>
      </section>

      {forYou.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="for-you">
          <SectionHeading id="for-you">{t('explore.forYou')}</SectionHeading>
          <EventList events={forYou.slice(0, SHELF)} />
        </section>
      )}

      {popular.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="popular">
          <SectionHeading id="popular">{t('explore.popular')}</SectionHeading>
          <EventList events={popular.slice(0, SHELF)} />
        </section>
      )}

      <nav
        aria-label={t('explore.view')}
        className="flex gap-2 border-t-2 border-dashed border-border-strong pt-5"
      >
        {(['list', 'map'] as const).map((v) => (
          <Link
            key={v}
            href={href({ view: v === 'list' ? undefined : v })}
            className={chip(view === v)}
            aria-current={view === v ? 'true' : undefined}
          >
            {v === 'list' ? (
              <ListBullets aria-hidden className="size-5" />
            ) : (
              <MapTrifold aria-hidden className="size-5" />
            )}
            {v === 'list' ? t('explore.list') : styleUrl ? t('explore.map') : t('explore.byArea')}
          </Link>
        ))}
      </nav>

      <section className="flex flex-col gap-4" aria-labelledby="all-events">
        <h2 id="all-events" className="sr-only">
          {t('explore.allEvents')}
        </h2>
        {/* Only the count is announced when a filter changes, not the whole list. */}
        <p role="status" className="sr-only">
          {filtered ? resultsText : ''}
        </p>
        {filtered && (
          <div className="flex items-center justify-between gap-3">
            <p aria-hidden className="text-sm font-semibold text-text-muted">
              {resultsText}
            </p>
            <Link
              href="/explore"
              className="tap-link text-sm font-semibold text-accent-pressed hover:underline"
            >
              {t('explore.clear')}
            </Link>
          </div>
        )}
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
            <List events={items} />
          </>
        ) : view === 'map' ? (
          <>
            <p className="text-sm text-text-muted">{t('explore.areaNote')}</p>
            {groupByArea(items).map((g) => (
              <section key={g.area ?? 'hidden'} className="flex flex-col gap-4">
                <h3 className="self-start rounded-sm bg-surface-muted px-2.5 py-0.5 text-lg font-bold text-text">
                  {g.area ?? t('explore.placeHidden')}
                </h3>
                <EventList events={g.events} />
              </section>
            ))}
          </>
        ) : (
          <List events={items} />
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
        <h2 id="find-your-people" className="text-lg font-bold text-text">
          {t('explore.findYourPeople')}
        </h2>
        <p className="text-sm text-text-muted">{t('explore.findYourPeopleBody')}</p>
        <ul className="flex flex-wrap gap-2">
          {focus.map((tag) => (
            <li key={tag.slug}>
              <Link
                href={href({ tag: tag.slug })}
                className={chip(sp.tag === tag.slug)}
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
