// The M4 writes, one small function each. Every one throws ApiRequestError on a
// failure, so screens show `tDynamic(errorKey(error))`. Pair with useSocialAction().
import { api, unwrap } from './api';

// People
export const savePerson = (username: string, metAtEventId?: string) =>
  unwrap(
    api.POST('/v1/people/{username}/save', {
      params: { path: { username } },
      body: metAtEventId ? { metAtEventId } : {},
    }),
  );

export const unsavePerson = (username: string) =>
  unwrap(api.DELETE('/v1/people/{username}/save', { params: { path: { username } } }));

export const setBlocked = ({ username, blocked }: { username: string; blocked: boolean }) =>
  blocked
    ? unwrap(api.POST('/v1/people/{username}/block', { params: { path: { username } } }))
    : unwrap(api.DELETE('/v1/people/{username}/block', { params: { path: { username } } }));

/** A blocked-list entry shown without a name: unblocked by its id. */
export const unblockById = (id: string) =>
  unwrap(api.DELETE('/v1/me/blocks/{id}', { params: { path: { id } } }));

export const setInvitesMuted = ({ username, muted }: { username: string; muted: boolean }) =>
  muted
    ? unwrap(api.POST('/v1/people/{username}/mute-invites', { params: { path: { username } } }))
    : unwrap(api.DELETE('/v1/people/{username}/mute-invites', { params: { path: { username } } }));

// Crews
export const createCrew = (name: string) => unwrap(api.POST('/v1/me/crews', { body: { name } }));

export const deleteCrew = (id: string) =>
  unwrap(api.DELETE('/v1/me/crews/{id}', { params: { path: { id } } }));

export const setCrewMember = ({
  id,
  username,
  add,
}: {
  id: string;
  username: string;
  add: boolean;
}) =>
  add
    ? unwrap(
        api.POST('/v1/me/crews/{id}/members', { params: { path: { id } }, body: { username } }),
      )
    : unwrap(
        api.DELETE('/v1/me/crews/{id}/members/{username}', { params: { path: { id, username } } }),
      );

// Open to plans
export const setOpenToPlans = (body: { text: string; until: string }) =>
  unwrap(api.PUT('/v1/me/open-to-plans', { body }));

export const clearOpenToPlans = () => unwrap(api.DELETE('/v1/me/open-to-plans'));

// Communities
export const followCommunity = ({
  slug,
  privateFollow,
}: {
  slug: string;
  privateFollow: boolean;
}) =>
  unwrap(
    api.POST('/v1/communities/{slug}/membership', {
      params: { path: { slug } },
      body: { privateFollow },
    }),
  );

export const leaveCommunity = (slug: string) =>
  unwrap(api.DELETE('/v1/communities/{slug}/membership', { params: { path: { slug } } }));

export const decideMember = ({
  slug,
  username,
  approve,
}: {
  slug: string;
  username: string;
  approve: boolean;
}) => {
  const params = { path: { slug, username } };
  return approve
    ? unwrap(api.POST('/v1/communities/{slug}/requests/{username}/approve', { params }))
    : unwrap(api.POST('/v1/communities/{slug}/requests/{username}/decline', { params }));
};

export const setMemberRole = ({
  slug,
  username,
  role,
}: {
  slug: string;
  username: string;
  role: 'host' | 'member';
}) =>
  unwrap(
    api.PATCH('/v1/communities/{slug}/members/{username}', {
      params: { path: { slug, username } },
      body: { role },
    }),
  );

export const removeMember = ({ slug, username }: { slug: string; username: string }) =>
  unwrap(
    api.DELETE('/v1/communities/{slug}/members/{username}', {
      params: { path: { slug, username } },
    }),
  );

export const postAnnouncement = ({ slug, body }: { slug: string; body: string }) =>
  unwrap(
    api.POST('/v1/communities/{slug}/announcements', {
      params: { path: { slug } },
      body: { body },
    }),
  );

export const deleteAnnouncement = ({ slug, id }: { slug: string; id: string }) =>
  unwrap(
    api.DELETE('/v1/communities/{slug}/announcements/{id}', { params: { path: { slug, id } } }),
  );

// Events
export const sendInvites = ({
  eventId,
  usernames,
  crewId,
}: {
  eventId: string;
  usernames?: string[];
  crewId?: string;
}) =>
  unwrap(
    api.POST('/v1/events/{id}/invites', {
      params: { path: { id: eventId } },
      body: { ...(usernames && { usernames }), ...(crewId && { crewId }) },
    }),
  );

export const sendFeedback = ({
  eventId,
  wouldGoAgain,
}: {
  eventId: string;
  wouldGoAgain: boolean;
}) =>
  unwrap(
    api.PUT('/v1/events/{id}/feedback', {
      params: { path: { id: eventId } },
      body: { wouldGoAgain },
    }),
  );

export const setAttendanceVisibility = ({
  eventId,
  visibility,
}: {
  eventId: string;
  visibility: 'friends' | 'quiet' | 'public';
}) =>
  unwrap(
    api.PATCH('/v1/events/{id}/participation', {
      params: { path: { id: eventId } },
      body: { attendanceVisibility: visibility },
    }),
  );
