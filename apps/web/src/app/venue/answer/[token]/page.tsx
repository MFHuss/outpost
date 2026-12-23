import type { Metadata } from 'next';
import { t } from '@outpost/i18n';
import { Paper } from '@/components/board';
import { buttonStyles } from '@/components/button-styles';
import { Wordmark } from '@/components/wordmark';
import { SupportContact } from '@/components/support-contact';
import { env } from '@/lib/env';
import { eventDay, eventTimes, shortDateTime } from '@/lib/format';
import { publicApi, VENUE_TOKEN } from '@/lib/public-api';
import { groupSize } from '@/lib/venue-booking';
import {
  doneMatches,
  doneMessageKey,
  errorMatches,
  errorMessageKey,
  isolate,
  pickDone,
  pickError,
  stateLine,
  type VenueLinkView,
} from '@/lib/venue-link';

// No token and no venue name in the title: titles end up in history and tab lists.
export const metadata: Metadata = {
  title: t('venueAnswer.title'),
  robots: { index: false, follow: false },
  referrer: 'strict-origin',
};

type Loaded =
  { kind: 'view'; view: VenueLinkView } | { kind: 'not_valid' | 'slow_down' | 'failed' };

/** Reads the link. Only ever a view: opening the page never answers anything. */
async function load(token: string): Promise<Loaded> {
  if (!VENUE_TOKEN.test(token)) return { kind: 'not_valid' };
  try {
    const { data, response } = await (
      await publicApi()
    ).POST('/v1/venue-links/view', { body: { token } });
    if (data) return { kind: 'view', view: data };
    if (response.status === 429) return { kind: 'slow_down' };
    return response.status === 404 ? { kind: 'not_valid' } : { kind: 'failed' };
  } catch {
    // Not rethrown: a thrown error is logged with the path, and the path is the link.
    return { kind: 'failed' };
  }
}

const field =
  'w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none focus:border-info';
const nativeButton = (tone: 'primary' | 'secondary') =>
  `${buttonStyles({ tone, block: true })} focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info ${
    tone === 'primary' ? 'hover:bg-accent-pressed' : 'hover:bg-surface-muted'
  }`;

/**
 * The venue's answer page (ADR 0049). Public, reached by the secret link in our
 * email, used without an account and mostly on a phone. Plain forms, so it works
 * without JavaScript. Outside the app shell: the wordmark and nothing else.
 */
export default async function VenueAnswerPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const loaded = await load(token);
  const pickedError = pickError(sp.e);
  const picked = pickDone(sp.done);
  // An error only where it can still apply to the link's state (see errorMatches).
  const error =
    loaded.kind === 'view' && pickedError && errorMatches(pickedError, loaded.view.state)
      ? pickedError
      : null;
  // An answer or withdrawal banner only when the link's state agrees: an old URL
  // from history must not say "we've told the host" over a request still open.
  const done =
    loaded.kind === 'view' && picked && doneMatches(picked, loaded.view.state) ? picked : null;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 px-4 pt-6 pb-12">
      <Wordmark />
      {loaded.kind === 'view' ? (
        <LinkPage
          token={token}
          view={loaded.view}
          error={error}
          done={done}
          preselect={sp.a === 'no' ? 'no' : 'yes'}
        />
      ) : (
        <Paper className="p-5">
          <p className="text-lg font-semibold text-text">
            {loaded.kind === 'slow_down'
              ? t('venueAnswer.slowDown')
              : loaded.kind === 'failed'
                ? t('errors.generic')
                : t('venueAnswer.notValid')}
          </p>
        </Paper>
      )}
      <SupportContact email={env().SUPPORT_EMAIL} />
    </main>
  );
}

function LinkPage({
  token,
  view,
  error,
  done,
  preselect,
}: {
  token: string;
  view: VenueLinkView;
  error: ReturnType<typeof pickError>;
  done: ReturnType<typeof pickDone>;
  preselect: 'yes' | 'no';
}) {
  const action = `/venue/answer/${token}/submit`;
  const tz = view.request?.timezone ?? 'America/Edmonton';
  const line = stateLine(view, (iso) => shortDateTime(iso, tz));
  const r = view.request;
  const open = view.state === 'open' && r;
  const withdrawable = view.state === 'withdrawable' && view.canWithdraw;
  const host = isolate(r?.hostName ?? '');

  return (
    <>
      {done && (
        // After a plain post the page loads again; start the reader at what happened.
        <p
          role="status"
          tabIndex={-1}
          autoFocus
          className="rounded-md bg-success-surface px-4 py-3 font-semibold text-success outline-none"
        >
          {t(doneMessageKey(done))}
        </p>
      )}
      {error && (
        <p
          role="alert"
          tabIndex={-1}
          autoFocus
          className="rounded-md border-2 border-danger bg-surface px-4 py-3 font-semibold text-danger outline-none"
        >
          {t(errorMessageKey(error))}
        </p>
      )}

      <Paper className="flex flex-col gap-4 p-5">
        <p className="text-sm font-bold text-text-muted">
          {t('venueAnswer.for', { venue: isolate(view.venueName) })}
        </p>
        <h1 className="font-heading text-2xl font-bold text-text">{t(line.key, line.vars)}</h1>
        {open && (
          <p className="text-base text-text">
            {t('venueAnswer.intro', { host, venue: isolate(view.venueName) })}
          </p>
        )}

        {r && (
          // Label above value: a two-column grid squeezed values to a letter a line on a
          // phone when a label (a long host name) was wide. Wrap-anywhere for unbroken text.
          <dl className="flex flex-col text-base [overflow-wrap:anywhere] [&>dd]:mb-3 [&>dt]:text-sm">
            <dt className="font-semibold text-text-muted">{t('venueAnswer.event')}</dt>
            <dd className="text-text">
              <bdi>{r.title}</bdi>
            </dd>
            <dt className="font-semibold text-text-muted">{t('venueAnswer.when')}</dt>
            <dd className="text-text">
              {eventDay(r.startsAt, r.timezone)}, {eventTimes(r.startsAt, r.endsAt, r.timezone)}
            </dd>
            <dt className="font-semibold text-text-muted">{t('venueAnswer.group')}</dt>
            <dd className="text-text">
              {t('venueAnswer.groupValue', {
                size: (() => {
                  const s = groupSize(r.partyMin, r.partyMax);
                  return t(s.key, s.vars);
                })(),
              })}
            </dd>
            <dt className="font-semibold text-text-muted">{t('venueAnswer.soFar')}</dt>
            <dd className="text-text">
              {t('venueAnswer.soFarValue', { people: String(r.peopleSoFar) })}
            </dd>
            <dt className="font-semibold text-text-muted">{t('venueAnswer.host')}</dt>
            <dd className="text-text">
              <bdi>{r.hostName}</bdi>
            </dd>
            {r.hostNote && (
              <>
                <dt className="font-semibold text-text-muted">
                  {t('venueAnswer.hostNote', { host })}
                </dt>
                {/* Plain text: never made into links. */}
                <dd className="text-text">
                  <bdi>{r.hostNote}</bdi>
                </dd>
              </>
            )}
            {r.hostEmail && (
              <>
                <dt className="font-semibold text-text-muted">
                  {t('venueAnswer.hostEmail', { host })}
                </dt>
                <dd className="break-all text-text">
                  <bdi>{r.hostEmail}</bdi>
                </dd>
              </>
            )}
          </dl>
        )}

        {open && (
          <>
            <p className="font-semibold text-text">
              {t('venueAnswer.answerBy', { when: shortDateTime(r.respondBy, r.timezone) })}
            </p>
            {r.paid && (
              <p className="text-text">
                {r.goNoGoAt
                  ? t('venueAnswer.paidBy', { when: shortDateTime(r.goNoGoAt, r.timezone) })
                  : t('venueAnswer.paid')}
              </p>
            )}
            <p className="text-sm text-text-muted">
              {r.hostEmail ? t('venueAnswer.noPay') : t('venueAnswer.noPayNoEmail')}
            </p>
            <p className="text-sm text-text-muted">{t('venueAnswer.openingSafe')}</p>
            <form method="post" action={action} className="flex flex-col gap-4">
              <input type="hidden" name="op" value="answer" />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="venue-reason" className="text-sm font-semibold text-text">
                  {t('venueAnswer.reasonLabel')}
                </label>
                <select
                  id="venue-reason"
                  name="reason"
                  defaultValue=""
                  className={`${field} min-h-12`}
                >
                  <option value="">{t('venueAnswer.reasonNone')}</option>
                  <option value="fully_booked">{t('venueAnswer.reason.fully_booked')}</option>
                  <option value="too_big">{t('venueAnswer.reason.too_big')}</option>
                  <option value="closed">{t('venueAnswer.reason.closed')}</option>
                  <option value="other">{t('venueAnswer.reason.other')}</option>
                </select>
              </div>
              <NoteField id="venue-note" label={t('venueAnswer.noteLabel')} />
              <p className="text-sm text-text">{t('venueAnswer.afterAnswer', { host })}</p>
              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  name="answer"
                  value="yes"
                  className={nativeButton(preselect === 'yes' ? 'primary' : 'secondary')}
                >
                  {t('venueAnswer.yes')}
                </button>
                <button
                  type="submit"
                  name="answer"
                  value="no"
                  className={nativeButton(preselect === 'no' ? 'primary' : 'secondary')}
                >
                  {t('venueAnswer.no')}
                </button>
              </div>
            </form>
          </>
        )}

        {withdrawable && !r && (
          // Before the start the API withholds details only while the vendor is paused.
          <p className="text-text-muted">{t('venueAnswer.detailsHidden')}</p>
        )}
        {withdrawable && (
          <form method="post" action={action} className="flex flex-col gap-4">
            <input type="hidden" name="op" value="withdraw" />
            <NoteField id="venue-withdraw-note" label={t('venueAnswer.withdrawNoteLabel')} />
            <button type="submit" className={nativeButton('secondary')}>
              {t('venueAnswer.withdraw')}
            </button>
          </form>
        )}
      </Paper>

      <details className="rounded-md border-2 border-dashed border-border-strong bg-surface p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-text">
          {t('venueAnswer.wrongTitle')}
        </summary>
        <form method="post" action={action} className="mt-3 flex flex-col gap-3">
          <input type="hidden" name="op" value="flag" />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold text-text">
              {t('venueAnswer.wrongLegend')}
            </legend>
            <FlagChoice
              value="not_us"
              label={t('venueAnswer.notUs')}
              help={t('venueAnswer.notUsHelp')}
            />
            <FlagChoice
              value="bad_request"
              label={t('venueAnswer.badRequest')}
              help={t('venueAnswer.badRequestHelp')}
            />
            <FlagChoice
              value="stop_emails"
              label={t('venueAnswer.stopEmails')}
              help={t('venueAnswer.stopWarning')}
            />
          </fieldset>
          <button type="submit" className={nativeButton('secondary')}>
            {t('venueAnswer.wrongSend')}
          </button>
        </form>
      </details>
    </>
  );
}

function NoteField({ id, label }: { id: string; label: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-text">
        {label}
      </label>
      <textarea
        id={id}
        name="note"
        rows={2}
        maxLength={280}
        aria-describedby={`${id}-help`}
        className={field}
      />
      <p id={`${id}-help`} className="text-sm text-text-muted">
        {t('venueAnswer.noteHelp')}
      </p>
    </div>
  );
}

function FlagChoice({ value, label, help }: { value: string; label: string; help?: string }) {
  const id = `flag-${value}`;
  return (
    <div className="flex flex-col gap-0.5">
      <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-base text-text">
        <input
          id={id}
          type="radio"
          name="kind"
          value={value}
          required
          aria-describedby={help ? `${id}-help` : undefined}
          className="size-5 accent-accent"
        />
        {label}
      </label>
      {help && (
        <p
          id={`${id}-help`}
          className={`ml-8 text-sm ${
            // Stopping emails also stops news of a cancelled booking: a warning, not a note.
            value === 'stop_emails' ? 'font-semibold text-text' : 'text-text-muted'
          }`}
        >
          {help}
        </p>
      )}
    </div>
  );
}
