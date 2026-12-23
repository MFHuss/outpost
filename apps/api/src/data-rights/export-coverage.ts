/**
 * Where every column of every table goes in a copy of someone's data (spec 2.8,
 * ADR 0051). Each column is either exported into a section of data.json, exported
 * in another form (`transformed`), or withheld with a reason. Whole tables can be
 * withheld or not personal at all.
 *
 * An e2e test (test/data-export.e2e-spec.ts) reads the live schema: a table or
 * column that is not listed here fails CI until someone decides where it goes. Add
 * it to EXPORT_COVERAGE below, and to export-content.ts if it is exported.
 *
 * `owner` is SQL selecting the person's own rows ($1 is their user id). The value
 * test uses it to check that each exported column's value is in the file.
 */
export type ColumnCoverage = { section: string; transformed?: string } | { withheld: string };

export interface TableCoverage {
  owner?: string;
  columns: Record<string, ColumnCoverage>;
}

const INTERNAL = 'internal number';
const internal = { withheld: INTERNAL } as const;
const into = (section: string, columns: string[]): Record<string, ColumnCoverage> =>
  Object.fromEntries(columns.map((c) => [c, { section }]));
const as = (section: string, transformed: string): ColumnCoverage => ({ section, transformed });

const OWN_PARTICIPATIONS = 'SELECT id FROM participations WHERE user_id = $1';
const OWN_PAYMENTS = `SELECT id FROM payments WHERE participation_id IN (${OWN_PARTICIPATIONS})`;

/** A table that is left out whole: why, and the columns it had when someone decided. */
export interface WholeTable {
  reason: string;
  columns: string[];
}
function whole(reason: string, columns: string): WholeTable {
  return { reason, columns: columns.split(' ') };
}

export const EXPORT_COVERAGE: {
  tables: Record<string, TableCoverage>;
  withheldTables: Record<string, WholeTable>;
  notPersonal: Record<string, WholeTable>;
} = {
  tables: {
    users: {
      owner: 'id = $1',
      columns: {
        id: internal,
        cognito_sub: { withheld: 'sign-in identifier; could be misused' },
        deleted_at: { withheld: 'only set once the account is gone' },
        home_city_id: as('account', 'city name'),
        ...into('account', [
          'email',
          'date_of_birth',
          'status',
          'locale',
          'created_at',
          'updated_at',
        ]),
      },
    },
    user_roles: {
      owner: 'user_id = $1',
      columns: {
        user_id: internal,
        granted_by: { withheld: 'who granted a role is a staff record' },
        ...into('account', ['role', 'granted_at']),
      },
    },
    age_waitlist: {
      owner: 'email = (SELECT email FROM users WHERE id = $1)',
      columns: {
        id: internal,
        email: as('account', 'matched on the account email, which is listed once'),
        ...into('account', ['policy_version', 'created_at']),
      },
    },
    profiles: {
      owner: 'user_id = $1',
      columns: {
        user_id: internal,
        avatar_media_id: as('profile', 'photo link'),
        ...into('profile', [
          'username',
          'display_name',
          'full_name',
          'bio',
          'pronouns',
          'neighbourhood',
          'new_to_city_since',
          'verification_status',
          'created_at',
          'updated_at',
          'open_to_plans_text',
          'open_to_plans_until',
        ]),
      },
    },
    user_settings: {
      owner: 'user_id = $1',
      columns: {
        user_id: internal,
        ...into('settings', [
          'default_attendance_visibility',
          'quiet_by_tag_category',
          'notification_prefs',
          'weekly_digest_opt_in',
          'updated_at',
        ]),
      },
    },
    user_interests: {
      owner: 'user_id = $1',
      columns: { user_id: internal, tag_id: as('interests', 'label') },
    },
    user_sensitive_interests: {
      columns: {
        id: { withheld: 'private interests are not in the file (open question)' },
        user_id: { withheld: 'private interests are not in the file (open question)' },
        tag_ciphertext: { withheld: 'private interests are not in the file (open question)' },
        consent_id: { withheld: 'private interests are not in the file (open question)' },
        created_at: { withheld: 'private interests are not in the file (open question)' },
      },
    },
    consents: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        ...into('consents', ['purpose', 'policy_version', 'granted_at', 'withdrawn_at']),
      },
    },
    // Listed with the consents; empty until a policy is published (ADR 0052).
    policy_acceptances: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        content_sha256: { withheld: 'a checksum of our published text; the version names it' },
        ...into('consents', ['document', 'version', 'accepted_at']),
      },
    },
    media: {
      owner: 'owner_id = $1',
      columns: {
        id: as('photos', 'part of the photo link'),
        owner_id: internal,
        s3_key: { withheld: 'storage location' },
        moderation_labels: { withheld: 'automated check results' },
        ...into('photos', [
          'purpose',
          'mime',
          'byte_size',
          'width',
          'height',
          'moderation_status',
          'created_at',
          'updated_at',
        ]),
      },
    },
    venues: {
      owner: 'created_by = $1',
      columns: {
        id: internal,
        created_by: internal,
        city_id: as('venuesAdded', 'city name'),
        location: { withheld: 'the map point of a public place; its address is included' },
        google_place_id: { withheld: INTERNAL },
        vendor_id: { withheld: 'which venue business staff linked the place to; a staff record' },
        ...into('venuesAdded', [
          'name',
          'address',
          'is_public_place',
          'accessibility',
          'created_at',
        ]),
      },
    },
    // What a host asked a venue, and what the venue answered (ADR 0049), as the
    // host sees it on the manage screen. Never the venue contact, the links sent
    // to it, or anything staff or the venue's own flags recorded.
    vendor_bookings: {
      owner: 'event_id IN (SELECT id FROM events WHERE host_user_id = $1)',
      columns: {
        id: internal,
        event_id: internal,
        vendor_id: { withheld: 'the venue business, a staff record' },
        revision: internal,
        connector_key: { withheld: 'how we send the request; internal' },
        external_ref: { withheld: INTERNAL },
        told_title_hash: { withheld: 'a hash we keep to avoid repeat emails' },
        send_failed_at: { withheld: 'an internal retry marker' },
        answered_via: { withheld: 'how the answer reached us; internal' },
        flagged_at: { withheld: 'would show a venue reported the request' },
        venue_id: as('events.vendorRequests', 'place name'),
        ...into('events.vendorRequests', [
          'status',
          'event_title',
          'starts_at',
          'ends_at',
          'party_min',
          'party_max',
          'host_note',
          'share_host_email',
          'ask_at',
          'respond_by',
          'sent_at',
          'answered_at',
          'decline_reason',
          'venue_note',
          'ended_reason',
          'created_at',
          'updated_at',
        ]),
      },
    },
    event_series: {
      owner: 'host_user_id = $1',
      columns: {
        id: internal,
        host_user_id: internal,
        ...into('events.series', [
          'rrule',
          'template',
          'timezone',
          'first_starts_at',
          'duration_minutes',
          'active_until',
          'paused_at',
          'materialized_until',
          'created_at',
          'updated_at',
        ]),
      },
    },
    events: {
      owner: 'host_user_id = $1',
      columns: {
        id: internal,
        host_user_id: internal,
        series_id: as('events.hosted', 'repeats, yes or no'),
        city_id: as('events.hosted', 'city name'),
        venue_id: as('events.hosted', 'venue name and address'),
        community_id: as('events.hosted', 'community name'),
        cover_media_id: as('events.hosted', 'photo link'),
        invite_link_token: { withheld: 'an invite link; could be misused' },
        chat_link_set_by_user_id: as('events.hosted', 'set by you, yes or no'),
        photos_allowed: as('events.hosted', 'recap photos on, off or the default'),
        photos_blocked_at: { withheld: "a moderator's decision on the event" },
        ...into('events.hosted', [
          'slug',
          'title',
          'description',
          'host_note',
          'arrival_note',
          'day_plan',
          'location_reveal',
          'starts_at',
          'ends_at',
          'timezone',
          'min_spots',
          'max_spots',
          'commit_mode',
          'visibility',
          'guests_can_invite',
          'verified_only',
          'age_category',
          'status',
          'committed_count',
          'published_at',
          'cancelled_at',
          'cancel_reason',
          'created_at',
          'updated_at',
          'all_in_price_cents',
          'confirmed_at',
          'currency',
          'fee_bps',
          'go_no_go_at',
          'price_cents',
          'refund_policy',
          'chat_link',
          'removed_at',
        ]),
      },
    },
    event_private_places: {
      owner: 'event_id IN (SELECT id FROM events WHERE host_user_id = $1)',
      columns: {
        event_id: internal,
        address_enc: {
          withheld: 'encrypted; written decrypted only when the person ticks the box',
        },
        ...into('events.hosted', ['area_name', 'area_lat', 'area_lng', 'created_at']),
      },
    },
    event_tags: {
      columns: { event_id: internal, tag_id: as('events.hosted', 'label') },
    },
    event_cohosts: {
      owner: 'user_id = $1',
      columns: { event_id: as('events.cohosting', 'the event'), user_id: internal },
    },
    participations: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        event_id: as('events.joined', 'the event'),
        user_id: internal,
        invited_by_user_id: { withheld: 'who invited you is not shown in the app' },
        payment_method_id: as('events.joined', 'card brand and last 4'),
        ...into('events.joined', [
          'status',
          'attendance_visibility',
          'request_note',
          'requested_at',
          'decided_at',
          'committed_at',
          'cancelled_at',
          'created_at',
          'updated_at',
          'amount_cents',
          'hold_fix_by',
          'offer_expires_at',
          'payment_state',
          'waitlist_position',
        ]),
      },
    },
    attendance_feedback: {
      owner: `participation_id IN (${OWN_PARTICIPATIONS})`,
      columns: {
        participation_id: internal,
        ...into('events.joined', ['would_go_again', 'private_note', 'created_at']),
      },
    },
    event_invites: {
      owner: 'from_user_id = $1',
      columns: {
        id: internal,
        event_id: as('events.invites', 'the event'),
        from_user_id: { withheld: 'the sender of an invite you received is not shown' },
        to_user_id: as('events.invites', 'name, on invites you sent'),
        status: { withheld: 'a block dismisses pending invites, so a status would reveal it' },
        created_at: { section: 'events.invites' },
      },
    },
    communities: {
      owner: 'created_by = $1',
      columns: {
        id: internal,
        created_by: internal,
        city_id: as('communities.created', 'city name'),
        cover_media_id: as('communities.created', 'photo link'),
        ...into('communities.created', [
          'slug',
          'name',
          'description',
          'neighbourhood',
          'join_policy',
          'member_list_visibility',
          'chat_link',
          'status',
          'created_at',
          'updated_at',
        ]),
      },
    },
    community_tags: {
      columns: { community_id: internal, tag_id: as('communities.created', 'label') },
    },
    community_members: {
      owner: 'user_id = $1',
      columns: {
        community_id: as('communities.joined', 'the community'),
        user_id: internal,
        ...into('communities.joined', ['role', 'status', 'private_follow', 'joined_at']),
      },
    },
    community_announcements: {
      owner: 'author_id = $1',
      columns: {
        id: internal,
        community_id: as('announcements', 'community name'),
        author_id: internal,
        ...into('announcements', ['body', 'created_at', 'deleted_at']),
      },
    },
    person_saves: {
      owner: 'saver_id = $1',
      columns: {
        saver_id: as('people.savedYou', 'name, on people who saved you'),
        saved_id: as('people.saved', 'name'),
        met_at_event_id: as('people.saved', 'event title'),
        created_at: { section: 'people' },
      },
    },
    friendships: {
      owner: 'user_low_id = $1 OR user_high_id = $1',
      columns: {
        user_low_id: as('people.friends', 'name'),
        user_high_id: as('people.friends', 'name'),
        since: { section: 'people.friends' },
      },
    },
    crews: {
      owner: 'owner_id = $1',
      columns: {
        id: internal,
        owner_id: internal,
        ...into('people.crews', ['name', 'created_at']),
      },
    },
    crew_members: {
      owner: 'crew_id IN (SELECT id FROM crews WHERE owner_id = $1)',
      columns: {
        crew_id: internal,
        user_id: as('people.crews', 'name'),
        added_at: { section: 'people.crews' },
      },
    },
    blocks: {
      owner: 'blocker_id = $1',
      columns: {
        blocker_id: internal,
        blocked_id: as('people.blocked', 'name'),
        created_at: { section: 'people.blocked' },
      },
    },
    invite_mutes: {
      owner: 'user_id = $1',
      columns: {
        user_id: internal,
        muted_user_id: as('people.muted', 'name'),
        created_at: { section: 'people.muted' },
      },
    },
    notifications: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        payload: as('notifications', 'as the inbox shows it'),
        ...into('notifications', ['kind', 'read_at', 'created_at']),
      },
    },
    push_tokens: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        token: { withheld: 'a device token; could be misused' },
        ...into('devices', ['platform', 'last_seen_at', 'created_at']),
      },
    },
    reports: {
      owner: 'reporter_id = $1',
      columns: {
        id: internal,
        reporter_id: internal,
        target_id: as('reportsFiled', 'what it was about'),
        priority: { withheld: 'the outcome is not shown' },
        status: { withheld: 'the outcome is not shown' },
        assigned_to: { withheld: 'the outcome is not shown' },
        resolved_at: { withheld: 'the outcome is not shown' },
        ...into('reportsFiled', ['target_type', 'reason', 'details', 'created_at']),
      },
    },
    recaps: {
      owner: 'uploader_id = $1',
      columns: {
        id: internal,
        uploader_id: internal,
        event_id: as('recaps', 'event title'),
        media_id: as('recaps', 'the file, listed under photos'),
        held_at: { withheld: "a moderator's review; the outcome is not shown" },
        reviewed_at: { withheld: "a moderator's review; the outcome is not shown" },
        removed_by_user_id: { withheld: 'which host or moderator; the reason is listed' },
        files_purged_at: { withheld: 'when its files were deleted, a housekeeping record' },
        ...into('recaps', [
          'audience',
          'removed_at',
          'removed_reason',
          'uploader_deleted_at',
          'created_at',
          'updated_at',
        ]),
      },
    },
    recap_takedowns: {
      owner: 'user_id = $1',
      columns: {
        user_id: internal,
        recap_id: as('recapTakedowns', 'event title'),
        ...into('recapTakedowns', ['result', 'created_at']),
      },
    },
    moderation_actions: {
      owner: "target_type = 'user' AND target_id = $1 AND action <> 'dismiss'",
      columns: {
        id: internal,
        report_id: { withheld: 'would say who reported you' },
        actor_id: { withheld: 'staff record' },
        reason: { withheld: "our team's notes" },
        target_type: as('moderation', 'what it was on'),
        target_id: as('moderation', 'what it was on'),
        ...into('moderation', ['action', 'created_at']),
      },
    },
    tag_requests: {
      owner: 'requested_by = $1',
      columns: {
        id: internal,
        requested_by: internal,
        reviewed_by: { withheld: 'staff record' },
        ...into('tagRequests', ['proposed_label', 'category', 'reason', 'status', 'created_at']),
      },
    },
    payment_methods: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        provider_payment_method_id: { withheld: "our payment company's internal number" },
        ...into('payments.cards', [
          'brand',
          'last4',
          'exp_month',
          'exp_year',
          'is_default',
          'removed_at',
          'created_at',
        ]),
      },
    },
    payment_accounts: {
      owner: 'user_id = $1',
      columns: {
        id: internal,
        user_id: internal,
        provider: { withheld: INTERNAL },
        provider_account_id: { withheld: "our payment company's internal number" },
        ...into('payouts', [
          'status',
          'details_submitted',
          'payouts_enabled',
          'trusted_override',
          'created_at',
          'updated_at',
        ]),
      },
    },
    payments: {
      owner: `participation_id IN (${OWN_PARTICIPATIONS})`,
      columns: {
        id: internal,
        participation_id: internal,
        event_id: as('payments.payments', 'event title'),
        idempotency_key: { withheld: INTERNAL },
        provider_payment_intent_id: { withheld: "our payment company's internal number" },
        provider_charge_id: { withheld: "our payment company's internal number" },
        fee_cents: { withheld: "our payment company's fee to us" },
        failure_code: as('payments.payments', '"declined"'),
        ...into('payments.payments', [
          'attempt',
          'amount_cents',
          'currency',
          'status',
          'capture_before',
          'captured_at',
          'canceled_at',
          'created_at',
          'updated_at',
          'service_fee_cents',
        ]),
      },
    },
    refunds: {
      owner: `payment_id IN (${OWN_PAYMENTS})`,
      columns: {
        id: internal,
        payment_id: internal,
        idempotency_key: { withheld: INTERNAL },
        provider_refund_id: { withheld: "our payment company's internal number" },
        fee_cents: { withheld: 'our bookkeeping split; the amount is included' },
        ...into('payments.payments', [
          'amount_cents',
          'reason',
          'status',
          'created_at',
          'updated_at',
        ]),
      },
    },
    disputes: {
      owner: `payment_id IN (${OWN_PAYMENTS})`,
      columns: {
        id: internal,
        payment_id: internal,
        provider_dispute_id: { withheld: "our payment company's internal number" },
        ...into('payments.payments', [
          'amount_cents',
          'status',
          'reason',
          'evidence_due_by',
          'created_at',
          'updated_at',
        ]),
      },
    },
    transfers: {
      owner: 'payment_account_id IN (SELECT id FROM payment_accounts WHERE user_id = $1)',
      columns: {
        id: internal,
        event_id: as('payouts', 'event title'),
        payment_account_id: internal,
        idempotency_key: { withheld: INTERNAL },
        provider_transfer_id: { withheld: "our payment company's internal number" },
        failed_unseen_at: { withheld: 'an internal retry marker' },
        ...into('payouts', [
          'part',
          'amount_cents',
          'reversed_cents',
          'currency',
          'status',
          'created_at',
          'updated_at',
          'reversal_cents',
        ]),
      },
    },
    audit_log: {
      owner:
        "subject_type = 'user' AND subject_id = $1::text AND (action LIKE 'data_export.%' OR action IN ('role.granted', 'role.revoked', 'payouts.trust_granted', 'payouts.trust_revoked'))",
      columns: {
        id: internal,
        actor_id: { withheld: 'staff record' },
        subject_type: internal,
        subject_id: internal,
        metadata: as('accessHistory', 'only the purpose, role and file format'),
        action: { section: 'accessHistory' },
        at: { section: 'accessHistory' },
      },
    },
    data_exports: {
      columns: Object.fromEntries(
        [
          'id',
          'user_id',
          'status',
          'include_addresses',
          'requested_at',
          'ready_at',
          'expires_at',
          'ended_at',
          'json_bytes',
          'html_bytes',
          'counts',
          'downloads',
        ].map((c) => [
          c,
          { withheld: 'shown on the Your data page; requests and downloads are in accessHistory' },
        ]),
      ),
    },
  },
  // Whole tables list their columns too: a column added later may hold something
  // about a person (a new `user_id`), so it fails CI until someone decides.
  withheldTables: {
    block_tombstones: whole(
      "would show someone else's block",
      'blocker_id blocked_email_hash created_at',
    ),
    payment_customers: whole(
      "only our payment company's internal number",
      'user_id provider provider_customer_id created_at',
    ),
    webhook_inbox: whole(
      'short-lived copies of data listed elsewhere',
      'id provider external_event_id event_type payload received_at processed_at attempts error',
    ),
    outbox_messages: whole(
      'short-lived copies of data listed elsewhere',
      'id aggregate_type aggregate_id message_type payload created_at published_at attempts last_error locked_until',
    ),
    notification_deliveries: whole(
      'short-lived copies of data listed elsewhere',
      'message_id user_id kind created_at',
    ),
    ledger_transactions: whole(
      'our bookkeeping; the amounts are in payments and payouts',
      'id kind event_id external_id idempotency_key memo occurred_at created_at',
    ),
    ledger_entries: whole(
      'our bookkeeping; the amounts are in payments and payouts',
      'id transaction_id account amount_cents currency created_at',
    ),
    vendor_muted_hosts: whole(
      'would show that a venue muted someone',
      'vendor_id user_id created_at',
    ),
    vendor_booking_links: whole(
      'links and hashes sent to a venue contact',
      'id booking_id revision purpose token_hash contact_hash expires_at used_at revoked_at flagged_kinds created_at',
    ),
    vendor_emails: whole('a log of emails sent to a venue', 'id booking_id revision kind sent_at'),
    recap_report_photos: whole(
      "which photos a staff review of instant take-downs covers, and our team's progress on it; the review is listed under reports you made",
      'report_id recap_id handled_at created_at',
    ),
    removed_identities: whole(
      'only a hash of a removed sign-in, kept to refuse old tokens',
      'sub_hash removed_at',
    ),
  },
  notPersonal: {
    tags: whole(
      'the shared list of interests',
      'id slug category parent_id label_i18n is_sensitive eligibility_allowed status sort_order',
    ),
    cities: whole('the shared list of cities', 'id slug name province country timezone centre'),
    // One exception holds something of a person's, and only once their account is
    // deleted, so no export could include it: `pay_detach_card` keeps the payment
    // provider's id of a saved card until the card is detached (`CardsService`).
    scheduled_jobs: whole(
      'timers for events and payments, by id; after an account is deleted, also the provider id of each saved card until it is detached there',
      'id event_id kind schedule_name run_at payload status attempts last_error created_at updated_at',
    ),
    vendors: whole(
      'a business, not a person: staff-managed venue records and their contact address',
      'id name status contact_email check_method checked_at checked_by_user_id check_note created_at updated_at',
    ),
    vendor_email_opt_outs: whole(
      'hashes of venue addresses that asked for no more email',
      'email_hash created_at',
    ),
    processed_messages: whole('message ids', 'id type processed_at done'),
    audit_log_unshipped: whole(
      'audit row ids waiting to be copied to the logs, normally for seconds',
      'audit_id queued_at',
    ),
    reconciliation_runs: whole(
      'payment company totals',
      'id window_start window_end status summary created_at',
    ),
  },
};

/** Problems with the registry against the live schema, as messages that say where to fix them. */
export function coverageProblems(columns: { table: string; column: string }[]): string[] {
  const where = 'apps/api/src/data-rights/export-coverage.ts (EXPORT_COVERAGE)';
  const problems: string[] = [];
  const wholeTables: Record<string, WholeTable> = {
    ...EXPORT_COVERAGE.withheldTables,
    ...EXPORT_COVERAGE.notPersonal,
  };
  const whole = new Set(Object.keys(wholeTables));
  const live = new Set<string>();
  for (const { table, column } of columns) {
    live.add(table);
    live.add(`${table}.${column}`);
    const left = wholeTables[table];
    if (left) {
      if (!left.columns.includes(column)) {
        problems.push(
          `Column ${table}.${column} is new in a table that ${where} leaves out whole (${left.reason}): decide whether it is about a person. If it is, move the table into tables and say which export section it goes to; if not, add it to the column list.`,
        );
      }
      continue;
    }
    const entry = EXPORT_COVERAGE.tables[table];
    if (!entry) {
      problems.push(
        `Table ${table} is not in ${where}: add it to tables, withheldTables or notPersonal.`,
      );
      continue;
    }
    if (!entry.columns[column]) {
      problems.push(
        `Column ${table}.${column} is not in ${where}: say which export section it goes to, or why it is withheld.`,
      );
    }
  }
  for (const table of [...whole, ...Object.keys(EXPORT_COVERAGE.tables)]) {
    if (!live.has(table)) problems.push(`${where} lists table ${table}, which no longer exists.`);
  }
  for (const [table, left] of Object.entries(wholeTables)) {
    if (!live.has(table)) continue;
    for (const column of left.columns) {
      if (!live.has(`${table}.${column}`)) {
        problems.push(`${where} lists column ${table}.${column}, which no longer exists.`);
      }
    }
  }
  for (const [table, entry] of Object.entries(EXPORT_COVERAGE.tables)) {
    if (!live.has(table)) continue;
    for (const column of Object.keys(entry.columns)) {
      if (!live.has(`${table}.${column}`)) {
        problems.push(`${where} lists column ${table}.${column}, which no longer exists.`);
      }
    }
  }
  return [...new Set(problems)];
}
