/**
 * Every message that goes through the outbox, with its payload. The prefix before
 * the dot picks the SQS queue (ADR 0006).
 */
export interface OutboxMessages {
  /** A sign-up failed the 18+ check; the worker deletes the Cognito user (ADR 0011). */
  'identity.user_rejected_underage': { cognitoUsername: string };

  /** Someone asked to join an approval event: tell the host (screen 5.9). */
  'notifications.participation_requested': { participationId: string };
  /** The host approved or declined a request (screen 4.4). */
  'notifications.participation_decided': { participationId: string; approved: boolean };
  /** Someone is in: send "You're in" with a calendar file (screen 4.5). */
  'notifications.participation_joined': { participationId: string };
  /** The host cancelled: tell everyone who was going or waiting. */
  'notifications.event_cancelled': { eventId: string };
  /** Time or place changed after people joined. */
  'notifications.event_changed': { eventId: string; changed: ('time' | 'venue')[] };

  /** Create, move or delete the EventBridge schedule for a scheduled_jobs row. */
  'platform.schedule_sync': { jobId: string };
  /** A scheduled job is due (sent by EventBridge Scheduler, or the local poller). */
  'platform.job_due': { jobId: string };
  /** Create the next occurrences of a recurring series. */
  'platform.series_materialize': { seriesId: string };
  /** Check an uploaded image and publish or reject it. */
  'platform.media_moderate': { mediaId: string };
  /** Delete photos from the bucket and the CDN; their rows are already gone (T06). */
  'platform.media_purge': { media: { id: string; mime: string }[] };

  /** Someone saved a person; tell them, and say so if it made them friends. */
  'notifications.person_saved': { saverId: string; savedId: string; friends: boolean };
  /** A friend invited someone to an event. */
  'notifications.invited': { inviteId: string };
  /** A community published an event: tell its members. */
  'notifications.community_event': { eventId: string };
  /** Someone asked to join a request-only community. */
  'notifications.community_requested': { communityId: string; userId: string };
  /** A community host let someone in. */
  'notifications.community_approved': { communityId: string; userId: string };
  /** A report was filed: email the operators (no admin console needed to notice). */
  'notifications.report_filed': { reportId: string };
  /** A moderator warned someone. */
  'notifications.warning': { userId: string };
  /** Remove a deleted account from the identity provider. */
  'identity.user_deleted': { cognitoUsername: string };

  /** A verified provider webhook was stored in webhook_inbox (payments.md). */
  'payments.webhook_received': { inboxId: string };
}

export type OutboxMessageType = keyof OutboxMessages;

export type QueueName = 'identity' | 'notifications' | 'platform' | 'vendors' | 'payments';

export function queueFor(type: OutboxMessageType): QueueName {
  return type.slice(0, type.indexOf('.')) as QueueName;
}

/** The body the relay publishes and the worker consumes. */
export interface Envelope<T extends OutboxMessageType = OutboxMessageType> {
  id: string;
  type: T;
  aggregateType: string;
  aggregateId: string;
  payload: OutboxMessages[T];
  createdAt: string;
}
