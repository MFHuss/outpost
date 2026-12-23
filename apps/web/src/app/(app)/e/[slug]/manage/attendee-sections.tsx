import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { SectionHeading } from '@/components/surfaces';
import { PersonChip, ProfileLink } from '@/components/person-chip';
import { shortDateTime } from '@/lib/format';
import { attendeeGroups, hostPaymentKey } from '@/lib/payment-words';

type Manage = Schemas['ManageEventDto'];

/** Round a person's chip: 44 px to press, and a long name shortens instead of overflowing. */
export const personLink =
  'inline-flex min-h-11 max-w-full min-w-0 items-center rounded-pill *:min-w-0';

/**
 * Who is going (or went), and for the event's own host on a paid event, where each person's
 * payment stands. After a paid event the API's four lists each get a section. Its own file so the
 * manage page's other sections can change without touching it.
 */
export function AttendeeSections({
  data,
  ended,
  final,
}: {
  data: Pick<Manage, 'event' | 'attendees' | 'pending' | 'unpaid' | 'refunded'>;
  /** The list is who went, not who is going. */
  ended: boolean;
  /** Over or called off: nothing is about to happen to the money. */
  final: boolean;
}) {
  const { event } = data;
  const groups = attendeeGroups({
    primaryHost: event.viewer.primaryHost,
    paid: !!event.price,
    ended,
    attendees: data.attendees,
    pending: data.pending,
    unpaid: data.unpaid,
    refunded: data.refunded,
  });
  return (
    <>
      {groups.map((g) => {
        const headingId = `people-${g.id}`;
        return (
          <section key={g.id} aria-labelledby={headingId} className="flex flex-col gap-3">
            <SectionHeading id={headingId}>
              {t(g.heading)} ({g.people.length})
            </SectionHeading>
            {g.people.length === 0 ? (
              g.empty && <p className="text-text-muted">{t(g.empty)}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {g.people.map((a) => {
                  const state = g.rowStates
                    ? hostPaymentKey(a.paymentState, final, a.paymentChecking)
                    : null;
                  return (
                    <li
                      key={a.participationId}
                      className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2 first:pt-0"
                    >
                      <ProfileLink username={a.person.username} className={personLink}>
                        <PersonChip
                          person={{
                            name: a.person.displayName,
                            avatarUrl: a.person.avatarUrl ?? undefined,
                          }}
                          detail={a.person.username ? `@${a.person.username}` : undefined}
                        />
                      </ProfileLink>
                      <span className="ms-auto flex flex-col items-end text-end text-sm text-text-muted">
                        {state && <span className="font-semibold text-text">{t(state)}</span>}
                        <span>
                          {t('manage.joined', { when: shortDateTime(a.joinedAt, event.timezone) })}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}
