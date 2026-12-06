import Link from 'next/link';
import { ListBullets, MagnifyingGlass, MapTrifold } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { localWeekday, startOfLocalDay } from '@outpost/validation';
import { Button } from '@/components/button';
import { EventList } from '@/components/event-summary-card';
import { hasSession, serverApi } from '@/lib/api';
import { CommunityList } from '../c/community-card';
import { groupByArea } from './areas';
import { EventMap } from './event-map';
import { NearMe } from './near-me';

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

  const href = (change: Partial<Search>) => {
    const next = new URLSearchParams(
      Object.entries({ ...sp, cursor: undefined, ...change }).filter(
        (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
      ),
    );
    const qs = next.toString();
    return qs ? `/explore?${qs}` : '/explore';
  };
  const chip = (on: boolean) =>
    `inline-flex min-h-10 shrink-0 items-center rounded-pill px-4 text-sm font-semibold ${
      on ? 'bg-sand-900 text-white' : 'bg-surface text-text shadow-card hover:bg-surface-muted'
    }`;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold text-text">{activeTag?.label ?? t('explore.title')}</h1>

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
          className="min-h-12 w-full rounded-md border-2 border-border bg-surface px-4 text-base text-text outline-none focus:border-info"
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
        <h2 id="clusters" className="text-lg font-bold text-text">
          {t('explore.clusters')}
        </h2>
        <nav className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <Link href={href({ tag: undefined })} className={chip(!sp.tag)}>
            {t('explore.all')}
          </Link>
          {clusters.map((c) => (
            <Link key={c.slug} href={href({ tag: c.slug })} className={chip(sp.tag === c.slug)}>
              {c.label}
            </Link>
          ))}
        </nav>
      </section>

      {forYou.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="for-you">
          <h2 id="for-you" className="text-lg font-bold text-text">
            {t('explore.forYou')}
          </h2>
          <EventList events={forYou.slice(0, SHELF)} />
        </section>
      )}

      {popular.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="popular">
          <h2 id="popular" className="text-lg font-bold text-text">
            {t('explore.popular')}
          </h2>
          <EventList events={popular.slice(0, SHELF)} />
        </section>
      )}

      <nav aria-label={t('explore.view')} className="flex gap-2">
        {(['list', 'map'] as const).map((v) => (
          <Link
            key={v}
            href={href({ view: v === 'list' ? undefined : v })}
            className={`${chip(view === v)} gap-2`}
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

      <section className="flex flex-col gap-4" aria-live="polite">
        {filtered && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-text-muted">
              {t('explore.results', { count: items.length })}
            </p>
            <Link
              href="/explore"
              className="text-sm font-semibold text-accent-pressed hover:underline"
            >
              {t('explore.clear')}
            </Link>
          </div>
        )}
        {items.length === 0 ? (
          <p className="rounded-lg bg-surface p-6 text-text-muted shadow-card">
            {filtered ? t('explore.empty') : t('explore.emptyCity')}
          </p>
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
              <p className="rounded-lg bg-surface p-6 text-text-muted shadow-card">
                {t('explore.mapEmpty')}
              </p>
            )}
            {items.length > pinned.length && (
              <p className="text-sm text-text-muted">
                {t('explore.mapPinsHidden', { count: items.length - pinned.length })}
              </p>
            )}
            <EventList events={items} />
          </>
        ) : view === 'map' ? (
          <>
            <p className="text-sm text-text-muted">{t('explore.areaNote')}</p>
            {groupByArea(items).map((g) => (
              <section key={g.area ?? 'hidden'} className="flex flex-col gap-3">
                <h3 className="text-base font-bold text-text">
                  {g.area ?? t('explore.placeHidden')}
                </h3>
                <EventList events={g.events} />
              </section>
            ))}
          </>
        ) : (
          <EventList events={items} />
        )}
        {page?.nextCursor && (
          <Link
            href={href({ cursor: page.nextCursor })}
            className="self-center rounded-pill border-2 border-border bg-surface px-5 py-2.5 font-semibold text-text"
          >
            {t('explore.more')}
          </Link>
        )}
      </section>

      {communities.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="communities">
          <h2 id="communities" className="text-lg font-bold text-text">
            {t('community.explore')}
          </h2>
          <p className="-mt-1 text-sm text-text-muted">{t('community.exploreBody')}</p>
          <CommunityList communities={communities.slice(0, SHELF)} />
          <Link
            href={sp.tag ? `/c?tag=${encodeURIComponent(sp.tag)}` : '/c'}
            className="self-start text-sm font-semibold text-accent-pressed hover:underline"
          >
            {t('explore.seeAllCommunities')}
          </Link>
        </section>
      )}

      <section
        className="flex flex-col gap-3 rounded-lg bg-peach-100 p-5"
        aria-labelledby="find-your-people"
      >
        <h2 id="find-your-people" className="text-lg font-bold text-text">
          {t('explore.findYourPeople')}
        </h2>
        <p className="text-sm text-text-muted">{t('explore.findYourPeopleBody')}</p>
        <ul className="flex flex-wrap gap-2">
          {focus.map((tag) => (
            <li key={tag.slug}>
              <Link href={href({ tag: tag.slug })} className={chip(sp.tag === tag.slug)}>
                {tag.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
