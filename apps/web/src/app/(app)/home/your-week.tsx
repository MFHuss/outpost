import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { buildWeek, formatWeekDate, stripDays } from '@outpost/validation';
import { PageTitle, Paper } from '@/components/surfaces';
import { LinkButton } from '@/components/link-button';
import { WeekStrip, weekDayId } from '@/components/week-strip';
import { joinFromHome } from '../e/actions';
import { Agenda, Picks } from './agenda';
import { Announcements, Communities, Later, OpenToPlans } from './below';
import { Board } from './board';
import { FollowNotice } from './follow';
import { NewDay } from './new-day';

/** Where a day of the strip leads on day one, when nothing is on that day. */
const FIRST_STEPS = 'first-steps';

/**
 * Everything on Home. `now` is read once by the page, so every part agrees on the day.
 *
 * The width of this box, not of the window, picks the layout: seven columns from 74rem, one
 * reading column below. In rem, so at twice the text size a wide window gets the list.
 */
export function YourWeek({
  home,
  communities,
  now,
}: {
  home: Schemas['HomeDto'];
  /** For a new person only. */
  communities: Schemas['CommunitySummaryDto'][];
  now: Date;
}) {
  const week = buildWeek({ yours: home.yours, events: home.events, now });
  const today = week.days[0]!.date;
  // Someone who came in through a friend's link has a plan before they have any people.
  const dayOne = home.newHere && !week.later.length && week.days.every((d) => !d.mine.length);

  const title = (
    <PageTitle kicker={formatWeekDate(today, { weekday: 'long', month: 'long', day: 'numeric' })}>
      {t('week.title')}
    </PageTitle>
  );

  return (
    <div data-page="wide" className="@container">
      <NewDay date={today} />
      <div className="mx-auto flex max-w-3xl flex-col gap-10 @min-[74rem]:max-w-none">
        <FollowNotice>
          {dayOne ? (
            <DayOne
              title={title}
              strip={stripDays(week)}
              picks={home.picks ?? []}
              communities={communities}
              now={now}
            />
          ) : (
            <>
              <div className="flex flex-col gap-6">
                {title}
                <div className="@min-[74rem]:hidden">
                  <WeekStrip days={stripDays(week)} />
                </div>
                {/* One of the two is shown. The other is display: none, so it is not read out. */}
                <div className="@min-[74rem]:hidden">
                  <Agenda days={week.days} join={joinFromHome} now={now} />
                </div>
                <div className="hidden @min-[74rem]:block">
                  <Board days={week.days} join={joinFromHome} now={now} />
                </div>
              </div>
              <Later events={week.later} now={now} />
              <OpenToPlans open={home.openToPlans} now={now} />
              <Announcements announcements={home.announcements} />
              <Communities communities={communities} title={t('week.communitiesOnly')} />
              <footer className="flex flex-col items-center gap-4 border-t border-border pt-8 text-center">
                <p className="text-base font-bold text-text">
                  {week.peopleCount
                    ? t('week.endCount', { count: week.peopleCount })
                    : t('week.end')}
                </p>
                <LinkButton href="/explore" tone="secondary">
                  {t('home.explore')}
                </LinkButton>
              </footer>
            </>
          )}
        </FollowNotice>
      </div>
    </div>
  );
}

/** No friends, no communities and no plans: an honest empty week, then ways to start. */
function DayOne({
  title,
  strip,
  picks,
  communities,
  now,
}: {
  title: React.ReactNode;
  strip: ReturnType<typeof stripDays>;
  picks: Schemas['HomePickDto'][];
  communities: Schemas['CommunitySummaryDto'][];
  now: Date;
}) {
  // The API has already checked them; a plan that started since is left out here.
  const { days } = buildWeek({ yours: [], events: picks.map((p) => p.event), now });
  const withPicks = days.filter((d) => d.people.length);
  const offered = withPicks.length > 0;
  const pickDates = new Set(withPicks.map((d) => d.date));

  return (
    <>
      <div className="flex max-w-3xl flex-col gap-6">
        {title}
        <WeekStrip
          days={strip}
          hrefFor={(date) => `#${pickDates.has(date) ? weekDayId(date) : FIRST_STEPS}`}
        />
        {(offered || communities.length > 0) && (
          <p className="text-base text-text">{t('week.dayOne')}</p>
        )}
      </div>
      <div
        id={FIRST_STEPS}
        className={`grid grid-cols-1 gap-x-16 gap-y-10 ${
          offered && communities.length
            ? '@min-[74rem]:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]'
            : 'max-w-3xl'
        }`}
      >
        {offered && (
          <Picks
            days={withPicks}
            reasons={new Map(picks.map((p) => [p.event.id, p.reason]))}
            now={now}
          />
        )}
        <Communities
          communities={communities}
          title={t(offered ? 'week.communitiesTitle' : 'week.communitiesOnly')}
        />
        {!offered && !communities.length && (
          <Paper tone="note" className="flex flex-col gap-4 p-5">
            <p className="text-base text-text">{t('home.newHere')}</p>
            <div className="flex flex-wrap gap-2">
              <LinkButton href="/c">{t('home.findCommunities')}</LinkButton>
              <LinkButton href="/explore" tone="secondary">
                {t('home.explore')}
              </LinkButton>
            </div>
          </Paper>
        )}
      </div>
      {(offered || communities.length > 0) && (
        <LinkButton
          href="/explore"
          tone="secondary"
          size="lg"
          className="self-stretch sm:self-start"
        >
          {t('week.seeExplore')}
        </LinkButton>
      )}
    </>
  );
}
