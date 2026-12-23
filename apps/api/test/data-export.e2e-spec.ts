// Data export (SOC-APP-05, ADR 0051), end to end: what is in the file, what never
// is, the request rules, and what happens when the account goes during a build.
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';
process.env.EMAIL_FROM = '';
process.env.MEDIA_MODERATION = 'none';
process.env.FIELD_ENCRYPTION = 'local';
process.env.LOCAL_FIELD_KEY = randomBytes(32).toString('base64');
process.env.TRUST_PROXY_HOPS = '1';
process.env.EXPORTS_BUCKET = 'outpost-exports-test';
// A test value only: the real retention is the owner's decision (OQ-5).
process.env.DATA_EXPORT_RETENTION_HOURS = '6';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { WorkerModule } = await import('../src/worker/worker.module.js');
const { OutboxRelay } = await import('../src/worker/outbox-relay.js');
const { Housekeeping } = await import('../src/worker/housekeeping.js');
const { MEDIA_STORAGE } = await import('../src/media/storage.js');
const { EMAIL_SENDER } = await import('../src/notifications/email.js');
const { ENV, loadEnv } = await import('../src/config/env.js');
const { EXPORT_STORAGE } = await import('../src/data-rights/export-storage.js');
const { ExportBuilder } = await import('../src/data-rights/export-builder.js');
const { PrivatePlaces } = await import('../src/events/private-place.js');
const { EXPORT_COVERAGE, coverageProblems } = await import('../src/data-rights/export-coverage.js');

const H = 3_600_000;
type Auth = Record<string, string>;
type Person = { auth: Auth; username: string; id: string; email: string };
type Doc = Record<string, unknown>;

/** The exports bucket, in memory. Hooks stand in for a crash or a deletion part way. */
class FakeExportStorage {
  files = new Map<string, { json: string; html: string }>();
  puts: string[] = [];
  deletes: string[] = [];
  presigned: string[] = [];
  failDelete = false;
  crashAfterJson = false;
  afterPut?: () => Promise<void>;
  async put(id: string, files: { json: string; html: string }) {
    this.puts.push(id);
    if (this.crashAfterJson) {
      this.crashAfterJson = false;
      this.files.set(id, { json: files.json, html: '' });
      throw new Error('worker stopped');
    }
    this.files.set(id, files);
    const hook = this.afterPut;
    this.afterPut = undefined;
    await hook?.();
  }
  async presign(id: string, format: string) {
    const url = `https://exports.example.invalid/${id}/data.${format}?X-Amz-Signature=${randomUUID()}`;
    this.presigned.push(url);
    return url;
  }
  async delete(id: string) {
    if (this.failDelete) throw new Error('bucket unavailable');
    this.deletes.push(id);
    this.files.delete(id);
  }
}

class FakeMedia {
  async deletePublic() {}
  async discardUpload() {}
  async uploadedSize() {
    return null;
  }
  async presignUpload() {
    return 'http://example.invalid/upload';
  }
}

class FakeEmail {
  sent: { to: string; subject: string; text: string; html: string }[] = [];
  async send(email: { to: string; subject: string; text: string; html: string }) {
    this.sent.push(email);
  }
}

const marker = (name: string) => `MARK-${name}-${randomUUID().slice(0, 8)}`;

describe('Data export (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule;
  let prisma: InstanceType<typeof PrismaService>;
  let venueId: string;
  let tagId: string;
  let cityId: string;
  const storage = new FakeExportStorage();
  const email = new FakeEmail();
  const server = () => app.getHttpServer();

  async function relay() {
    const r = worker.get(OutboxRelay);
    for (let i = 0; i < 20 && (await r.relayBatch()) > 0; i++);
  }

  let signIns = 0;
  async function signIn(address: string) {
    signIns += 1;
    const { body } = await request(server())
      .post('/local-auth/token')
      .set('x-forwarded-for', `198.52.${Math.floor(signIns / 250)}.${signIns % 250}`)
      .send({ email: address })
      .expect(200);
    const auth = { authorization: `Bearer ${body.idToken}` };
    await request(server()).get('/v1/me').set(auth).expect(200);
    return auth;
  }

  async function person(name: string): Promise<Person> {
    const address = `${randomUUID()}@example.com`;
    const auth = await signIn(address);
    await request(server())
      .post('/v1/onboarding/date-of-birth')
      .set(auth)
      .send({ dateOfBirth: '1990-03-03' })
      .expect(200);
    const username = `u${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await request(server())
      .put('/v1/me/profile')
      .set(auth)
      .send({ displayName: name, username })
      .expect(200);
    const me = await request(server()).get('/v1/me').set(auth);
    return { auth, username, id: me.body.id as string, email: address };
  }

  async function hostEvent(host: Person, over: Record<string, unknown> = {}) {
    const { body: draft } = await request(server())
      .post('/v1/events')
      .set(host.auth)
      .send({
        title: `Bowness picnic ${randomUUID().slice(0, 6)}`,
        description: 'Sandwiches by the lagoon.',
        venueId,
        startsAt: new Date(Date.now() + 72 * H).toISOString(),
        durationMinutes: 120,
        minSpots: 1,
        maxSpots: 20,
        visibility: 'open',
        locationReveal: 'public',
        tagIds: [tagId],
        repeat: 'none',
        ...over,
      })
      .expect(201);
    const { body } = await request(server())
      .post(`/v1/events/${draft.id}/publish`)
      .set(host.auth)
      .expect(200);
    return body as { id: string; slug: string; title: string };
  }

  const requestExport = (p: Person, body: Record<string, unknown> = {}) =>
    request(server()).post('/v1/me/data-export').set(p.auth).send(body);

  /** Asks for a copy, lets the worker build it and returns the file. */
  async function exportOf(p: Person, body: Record<string, unknown> = {}) {
    await requestExport(p, body).expect(202);
    await relay();
    const row = await prisma.dataExport.findFirstOrThrow({
      where: { userId: p.id },
      orderBy: { requestedAt: 'desc' },
    });
    expect(row.status).toBe('ready');
    const files = storage.files.get(row.id)!;
    return { row, json: files.json, html: files.html, doc: JSON.parse(files.json) as Doc };
  }

  /** Builds a file for someone without the request rules, for before-and-after comparisons. */
  async function buildDirect(p: Person) {
    const row = await prisma.dataExport.create({ data: { userId: p.id } });
    await worker.get(ExportBuilder).build(row.id);
    const doc = JSON.parse(storage.files.get(row.id)!.json) as Doc;
    await prisma.dataExport.update({ where: { id: row.id }, data: { status: 'deleted' } });
    delete doc.generatedAt;
    delete (doc.accessHistory as Doc).events;
    return doc;
  }

  const at = (doc: Doc, path: string): unknown =>
    path.split('.').reduce<unknown>((v, k) => (v as Doc | undefined)?.[k], doc);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(new FakeMedia())
      .overrideProvider(EXPORT_STORAGE)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(new FakeMedia())
      .overrideProvider(EXPORT_STORAGE)
      .useValue(storage)
      .overrideProvider(EMAIL_SENDER)
      .useValue(email)
      .compile();
    await worker.init();
    prisma = app.get(PrismaService);
    const { body: tags } = await request(server()).get('/v1/tags').expect(200);
    tagId = tags.find((t: { slug: string }) => t.slug === 'board-games').id;
    cityId = (await prisma.city.findUniqueOrThrow({ where: { slug: 'calgary' } })).id;
    venueId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id)
      VALUES (${venueId}::uuid, 'Bowness Park', '8900 48 Ave NW', ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(-114.22, 51.09), 4326)::geography, ${`test:${venueId}`})`;
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  it('lists every column of every table in the coverage registry', async () => {
    const columns = await prisma.$queryRaw<{ table: string; column: string }[]>`
      SELECT c.table_name AS "table", c.column_name AS "column"
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        AND c.table_name NOT IN ('_prisma_migrations', 'spatial_ref_sys')`;
    expect(coverageProblems(columns)).toEqual([]);
  });

  it('puts every exported column of a person with data everywhere into the file, and nothing withheld', async () => {
    const a = await person('Priya Raman');
    const b = await person('Marco Lee');
    const c = await person('Saved Person');
    const d = await person('Saver Person');
    const e = await person('Blocked Person');
    const m = {
      inviteToken: marker('invitetoken'),
      s3Key: marker('s3key'),
      labels: marker('labels'),
      modReason: marker('modreason'),
      pushToken: `ExponentPushToken[${marker('push')}]`,
      providerPm: marker('pm'),
      providerAcct: marker('acct'),
      intent: marker('intent'),
      charge: marker('charge'),
      idem: marker('idem'),
      refundId: marker('refund'),
      disputeId: marker('dispute'),
      transferId: marker('transfer'),
      placeId: marker('placeid'),
      othersNote: marker('othersnote'),
      othersFeedback: marker('othersfeedback'),
      othersReport: marker('othersreport'),
      othersCrew: marker('otherscrew'),
      ownAddress: marker('ownaddress'),
      othersAddress: marker('othersaddress'),
      ledgerMemo: marker('ledger'),
      vendorExternalRef: marker('vendorref'),
      vendorConnector: marker('connector'),
      vendorContact: `${marker('vendoremail')}@venue.example`,
      vendorLinkHash: marker('linkhash'),
      policyHash: marker('policyhash'),
    };

    // Account, profile, settings, interests, consents, roles, waiting list.
    const avatar = uuidv7();
    await prisma.media.create({
      data: {
        id: avatar,
        ownerId: a.id,
        purpose: 'avatar',
        mime: 'image/jpeg',
        byteSize: 2048,
        width: 400,
        height: 400,
        s3Key: `uploads/${m.s3Key}`,
        moderationStatus: 'approved',
        moderationLabels: { note: m.labels },
      },
    });
    await prisma.user.update({ where: { id: a.id }, data: { homeCityId: cityId } });
    await prisma.profile.update({
      where: { userId: a.id },
      data: {
        fullName: 'Priya Raman',
        bio: 'Climbing in Kensington',
        pronouns: 'she/her',
        neighbourhood: 'Sunnyside',
        newToCitySince: new Date('2026-05-01'),
        openToPlansText: 'Free Sat, down for food',
        openToPlansUntil: new Date(Date.now() + 48 * H),
        avatarMediaId: avatar,
      },
    });
    await prisma.userSettings.upsert({
      where: { userId: a.id },
      create: {
        userId: a.id,
        quietByTagCategory: { faith: true },
        notificationPrefs: { reminders: false },
        weeklyDigestOptIn: true,
      },
      update: {
        quietByTagCategory: { faith: true },
        notificationPrefs: { reminders: false },
        weeklyDigestOptIn: true,
      },
    });
    await prisma.userInterest.create({ data: { userId: a.id, tagId } });
    await prisma.consent.create({
      data: {
        userId: a.id,
        purpose: 'marketing_email',
        policyVersion: 'v-test-1',
        withdrawnAt: new Date(),
      },
    });
    await prisma.policyAcceptance.create({
      data: {
        userId: a.id,
        document: 'terms',
        version: 'terms-v-test',
        contentSha256: m.policyHash,
      },
    });
    await prisma.userRole.create({ data: { userId: a.id, role: 'moderator', grantedBy: b.id } });
    await prisma.ageWaitlistEntry.create({ data: { email: a.email, policyVersion: 'age-v-test' } });
    await prisma.auditLogEntry.create({
      data: {
        action: 'role.granted',
        subjectType: 'user',
        subjectId: a.id,
        metadata: { role: 'moderator', via: 'cli' },
      },
    });

    // Places, events, series, private place, cohosting, guests.
    const ownVenue = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO venues (id, name, address, city_id, location, google_place_id, created_by, accessibility)
      VALUES (${ownVenue}::uuid, 'Sunnyside Bank', '1 Memorial Dr NW', ${cityId}::uuid,
              ST_SetSRID(ST_MakePoint(-114.08, 51.05), 4326)::geography, ${m.placeId}, ${a.id}::uuid,
              '{"stepFree": true}'::jsonb)`;
    const community = await prisma.community.create({
      data: {
        slug: `sunnyside-${randomUUID().slice(0, 6)}`,
        name: 'Sunnyside Climbers',
        description: 'Bouldering on Thursdays.',
        cityId,
        neighbourhood: 'Sunnyside',
        chatLink: 'https://chat.whatsapp.com/abcdefghijklmnop',
        createdById: a.id,
        coverMediaId: avatar,
      },
    });
    await prisma.communityTag.create({ data: { communityId: community.id, tagId } });
    await prisma.communityMember.create({
      data: { communityId: community.id, userId: a.id, role: 'owner', privateFollow: true },
    });
    await prisma.communityAnnouncement.create({
      data: {
        communityId: community.id,
        authorId: a.id,
        body: 'Chalk is on me.',
        deletedAt: new Date(),
      },
    });
    const hosted = await hostEvent(a);
    const series = await prisma.eventSeries.create({
      data: {
        hostUserId: a.id,
        rrule: 'FREQ=WEEKLY;BYDAY=TH',
        template: { title: 'Thursday climb' },
        timezone: 'America/Edmonton',
        firstStartsAt: new Date(Date.now() + 24 * H),
        durationMinutes: 90,
        activeUntil: new Date(Date.now() + 900 * H),
        pausedAt: new Date(),
        materializedUntil: new Date(Date.now() + 300 * H),
      },
    });
    await prisma.event.update({
      where: { id: hosted.id },
      data: {
        seriesId: series.id,
        communityId: community.id,
        coverMediaId: avatar,
        inviteLinkToken: m.inviteToken,
        cancelledAt: new Date(),
        cancelReason: 'Rain in the forecast',
        removedAt: new Date(),
        hostNote: 'First time? Come anyway.',
        arrivalNote: 'I am at the red canoe.',
        dayPlan: 'Meet, then paddle.',
        chatLink: 'https://chat.whatsapp.com/qrstuvwxyzabcdef',
        chatLinkSetByUserId: a.id,
        goNoGoAt: new Date(Date.now() + 48 * H),
        confirmedAt: new Date(),
      },
    });
    // A request to a venue: the host's words and the venue's answer are in the file;
    // the venue's contact, its links and who it muted are not.
    const vendor = await prisma.vendor.create({
      data: {
        name: 'Bowness Park Pavilion',
        contactEmail: m.vendorContact,
        checkMethod: 'phone_callback',
        checkedAt: new Date(),
        checkNote: 'Called the front desk',
      },
    });
    const hostedEvent = await prisma.event.findUniqueOrThrow({
      where: { id: hosted.id },
      select: { startsAt: true, endsAt: true },
    });
    const booking = await prisma.vendorBooking.create({
      data: {
        eventId: hosted.id,
        vendorId: vendor.id,
        venueId,
        connectorKey: m.vendorConnector,
        externalRef: m.vendorExternalRef,
        status: 'declined',
        eventTitle: 'Thursday climb',
        startsAt: hostedEvent.startsAt,
        endsAt: hostedEvent.endsAt,
        partyMin: 4,
        partyMax: 9,
        hostNote: 'We bring our own chalk',
        shareHostEmail: true,
        askAt: new Date(),
        respondBy: new Date(Date.now() + 24 * H),
        sentAt: new Date(),
        toldTitleHash: 'a'.repeat(64),
        sendFailedAt: new Date(),
        answeredAt: new Date(),
        answeredVia: 'link',
        declineReason: 'fully_booked',
        venueNote: 'Try the first Thursday of the month',
        endedReason: 'no_answer',
        flaggedAt: new Date(),
      },
    });
    await prisma.vendorBookingLink.create({
      data: {
        bookingId: booking.id,
        revision: 1,
        purpose: 'answer',
        tokenHash: m.vendorLinkHash.padEnd(64, '0').slice(0, 64),
        contactHash: 'b'.repeat(64),
        expiresAt: new Date(Date.now() + H),
        flaggedKinds: ['not_us'],
      },
    });
    await prisma.vendorEmail.create({
      data: { bookingId: booking.id, revision: 1, kind: 'request' },
    });
    await prisma.vendorMutedHost.create({ data: { vendorId: vendor.id, userId: a.id } });
    const privateEvent = await hostEvent(a);
    await worker.get(PrivatePlaces).set(prisma, privateEvent.id, {
      address: m.ownAddress,
      areaName: 'Sunnyside',
      lat: 51.0561,
      lng: -114.0811,
    });
    await prisma.event.update({ where: { id: privateEvent.id }, data: { venueId: null } });
    const bEvent = await hostEvent(b);
    await prisma.eventCohost.create({ data: { eventId: bEvent.id, userId: a.id } });
    await worker.get(PrivatePlaces).set(prisma, bEvent.id, {
      address: m.othersAddress,
      areaName: 'Hillhurst',
      lat: 51.06,
      lng: -114.09,
    });

    // A guest on A's event, with words of their own that A must never see.
    const bJoin = await request(server())
      .post(`/v1/events/${privateEvent.id}/participation`)
      .set(b.auth)
      .send({});
    expect(bJoin.ok).toBe(true);
    const bPart = await prisma.participation.findFirstOrThrow({
      where: { userId: b.id, eventId: privateEvent.id },
    });
    await prisma.participation.update({
      where: { id: bPart.id },
      data: { requestNote: m.othersNote },
    });
    await prisma.attendanceFeedback.create({
      data: { participationId: bPart.id, wouldGoAgain: false, privateNote: m.othersFeedback },
    });

    // A's own spot on B's event, with money.
    const card = await prisma.paymentMethod.create({
      data: {
        userId: a.id,
        providerPaymentMethodId: m.providerPm,
        brand: 'visa',
        last4: '4242',
        expMonth: 4,
        expYear: 2030,
        isDefault: true,
        removedAt: new Date(),
      },
    });
    const part = await prisma.participation.create({
      data: {
        eventId: (await hostEvent(b)).id,
        userId: a.id,
        status: 'waitlisted',
        invitedByUserId: b.id,
        attendanceVisibility: 'quiet',
        requestNote: 'I bring snacks',
        requestedAt: new Date(),
        decidedAt: new Date(),
        committedAt: new Date(),
        cancelledAt: new Date(),
        paymentState: 'held',
        amountCents: 2750,
        paymentMethodId: card.id,
        waitlistPosition: 3,
        offerExpiresAt: new Date(Date.now() + H),
        holdFixBy: new Date(Date.now() + 2 * H),
      },
    });
    await prisma.attendanceFeedback.create({
      data: { participationId: part.id, wouldGoAgain: true, privateNote: 'Lovely group' },
    });
    const payment = await prisma.payment.create({
      data: {
        participationId: part.id,
        eventId: part.eventId,
        idempotencyKey: m.idem,
        providerPaymentIntentId: m.intent,
        providerChargeId: m.charge,
        amountCents: 2750,
        serviceFeeCents: 250,
        status: 'captured',
        captureBefore: new Date(Date.now() + 100 * H),
        failureCode: 'card_declined',
        feeCents: 111,
        capturedAt: new Date(),
        canceledAt: new Date(),
      },
    });
    await prisma.refund.create({
      data: {
        paymentId: payment.id,
        idempotencyKey: `${m.idem}-r`,
        providerRefundId: m.refundId,
        amountCents: 1000,
        reason: 'host_cancelled',
      },
    });
    await prisma.dispute.create({
      data: {
        paymentId: payment.id,
        providerDisputeId: m.disputeId,
        amountCents: 2750,
        status: 'needs_response',
        reason: 'fraudulent',
        evidenceDueBy: new Date(Date.now() + 200 * H),
      },
    });
    const account = await prisma.paymentAccount.create({
      data: {
        userId: a.id,
        provider: 'fake',
        providerAccountId: m.providerAcct,
        status: 'active',
        detailsSubmitted: true,
        payoutsEnabled: true,
        trustedOverride: true,
      },
    });
    await prisma.transfer.create({
      data: {
        eventId: hosted.id,
        paymentAccountId: account.id,
        part: 'early',
        idempotencyKey: `${m.idem}-t`,
        providerTransferId: m.transferId,
        amountCents: 5000,
        reversedCents: 100,
        reversalCents: 100,
        failedUnseenAt: new Date(),
        status: 'paid',
      },
    });
    // The books for A's own event: internal, never in the export (the marker scan below).
    await prisma.ledgerTransaction.create({
      data: {
        kind: 'capture',
        eventId: hosted.id,
        externalId: m.charge,
        idempotencyKey: `${m.idem}-l`,
        memo: m.ledgerMemo,
        occurredAt: new Date(),
      },
    });

    // People.
    const [low, high] = [a.id, b.id].sort();
    await prisma.friendship.create({ data: { userLowId: low!, userHighId: high! } });
    await prisma.personSave.create({
      data: { saverId: a.id, savedId: c.id, metAtEventId: bEvent.id },
    });
    await prisma.personSave.create({ data: { saverId: d.id, savedId: a.id } });
    const crew = await prisma.crew.create({ data: { ownerId: a.id, name: 'Climbing crew' } });
    await prisma.crewMember.create({ data: { crewId: crew.id, userId: b.id } });
    await prisma.block.create({ data: { blockerId: a.id, blockedId: e.id } });
    await prisma.inviteMute.create({ data: { userId: a.id, mutedUserId: c.id } });
    await prisma.eventInvite.create({
      data: { eventId: bEvent.id, fromUserId: a.id, toUserId: d.id },
    });
    await prisma.eventInvite.create({
      data: { eventId: bEvent.id, fromUserId: b.id, toUserId: a.id, status: 'dismissed' },
    });
    // Things others did about A that A must never learn of.
    const bCrew = await prisma.crew.create({ data: { ownerId: b.id, name: m.othersCrew } });
    await prisma.crewMember.create({ data: { crewId: bCrew.id, userId: a.id } });
    await prisma.report.create({
      data: {
        reporterId: d.id,
        targetType: 'user',
        targetId: a.id,
        reason: 'spam',
        details: m.othersReport,
        priority: 2,
      },
    });

    // Recap photos (ADR 0050): one A added that the host removed, and one of B's
    // that A asked to take down. D asked about A's: A must never learn who.
    const recapMedia = async (ownerId: string) => {
      const id = uuidv7();
      await prisma.media.create({
        data: {
          id,
          ownerId,
          purpose: 'recap',
          mime: 'image/jpeg',
          byteSize: 1024,
          s3Key: `uploads/${id}`,
          moderationStatus: 'approved',
        },
      });
      return id;
    };
    const aRecap = await prisma.recap.create({
      data: {
        eventId: bEvent.id,
        uploaderId: a.id,
        mediaId: await recapMedia(a.id),
        removedAt: new Date(),
        removedReason: 'host',
        removedByUserId: b.id,
        // She deleted it after the host took it down (E002).
        uploaderDeletedAt: new Date(),
      },
    });
    const bRecap = await prisma.recap.create({
      data: { eventId: bEvent.id, uploaderId: b.id, mediaId: await recapMedia(b.id) },
    });
    await prisma.recapTakedown.create({
      data: { recapId: bRecap.id, userId: a.id, result: 'held' },
    });
    await prisma.recapTakedown.create({
      data: { recapId: aRecap.id, userId: d.id, result: 'removed' },
    });
    // The staff report Outpost opened for an instant take-down of A's: listed with
    // A's reports, and said to be Outpost's, not A's words.
    const cRecap = await prisma.recap.create({
      data: { eventId: bEvent.id, uploaderId: b.id, mediaId: await recapMedia(b.id) },
    });
    await prisma.recapTakedown.create({
      data: { recapId: cRecap.id, userId: a.id, result: 'removed' },
    });
    const takedownReport = await prisma.report.create({
      data: {
        reporterId: a.id,
        targetType: 'recap',
        targetId: cRecap.id,
        reason: 'photo_consent',
        priority: 3,
      },
    });
    await prisma.recapReportPhoto.create({
      data: { reportId: takedownReport.id, recapId: cRecap.id },
    });

    // Inbox, devices, reports, moderation, tag requests.
    await prisma.notification.create({
      data: { userId: a.id, kind: 'warning', payload: {}, readAt: new Date() },
    });
    await prisma.pushToken.create({ data: { userId: a.id, token: m.pushToken, platform: 'ios' } });
    await prisma.report.create({
      data: {
        reporterId: a.id,
        targetType: 'user',
        targetId: e.id,
        reason: 'harassment',
        details: 'Kept messaging me',
        priority: 1,
      },
    });
    await prisma.moderationAction.create({
      data: {
        targetType: 'user',
        targetId: a.id,
        action: 'warn',
        actorId: b.id,
        reason: m.modReason,
      },
    });
    await prisma.moderationAction.create({
      data: {
        targetType: 'user',
        targetId: a.id,
        action: 'dismiss',
        actorId: b.id,
        reason: m.modReason,
      },
    });
    await prisma.tagRequest.create({
      data: {
        requestedById: a.id,
        proposedLabel: 'Bouldering',
        category: 'activity',
        reason: 'Lots of us climb',
      },
    });

    const { row, json, html, doc } = await exportOf(a);
    // The file says in general words what it leaves out, the same for everyone.
    const notIncluded = (doc.notIncluded as string[]).join(' ');
    for (const left of [
      'who invited you',
      'what became of it',
      'a report you made',
      'who helps host',
      'whether our team reviewed one of your photos',
      'not who removed it or who asked',
      // Recap photos are listed without their files (ADR 0050).
      "their image files aren't in this file",
    ]) {
      expect(notIncluded).toContain(left);
    }
    expect(notIncluded).not.toContain('what our team did about your photos');
    // Her deletion of a photo the host had taken down is in her copy (E002).
    expect(at(doc, 'recaps')).toEqual([
      expect.objectContaining({
        removedBecause: 'host',
        deletedByYouAt: aRecap.uploaderDeletedAt!.toISOString(),
      }),
    ]);
    const filed = at(doc, 'reportsFiled') as { reason: string; note: string | null }[];
    expect(filed.filter((r) => r.note !== null)).toEqual([
      expect.objectContaining({
        reason: 'photo_consent',
        note: expect.stringContaining("You didn't write this report."),
      }),
    ]);

    // Every exported column of A's own rows is in its section.
    const types = new Map(
      (
        await prisma.$queryRaw<{ t: string; c: string; type: string }[]>`
          SELECT table_name AS t, column_name AS c, data_type AS type FROM information_schema.columns
          WHERE table_schema = 'public'`
      ).map((x) => [`${x.t}.${x.c}`, x.type]),
    );
    const missing: string[] = [];
    const nullOnly: string[] = [];
    for (const [table, entry] of Object.entries(EXPORT_COVERAGE.tables)) {
      if (!entry.owner) continue;
      for (const [column, cov] of Object.entries(entry.columns)) {
        if (!('section' in cov) || cov.transformed) continue;
        const type = types.get(`${table}.${column}`);
        const expr =
          type === 'timestamp with time zone'
            ? `to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
            : type === 'date'
              ? `to_char("${column}", 'YYYY-MM-DD')`
              : `"${column}"::text`;
        const values = (
          await prisma.$queryRawUnsafe<{ v: string | null }[]>(
            `SELECT ${expr} AS v FROM "${table}" WHERE ${entry.owner}`,
            a.id,
          )
        )
          .map((r) => r.v)
          .filter((v): v is string => v !== null);
        if (!values.length) {
          nullOnly.push(`${table}.${column}`);
          continue;
        }
        const section = JSON.stringify(at(doc, cov.section));
        const shown = (v: string) => (type === 'jsonb' ? JSON.stringify(JSON.parse(v)) : v);
        if (!values.some((v) => section.includes(shown(v)))) missing.push(`${table}.${column}`);
      }
    }
    expect({ missing }).toEqual({ missing: [] });
    expect({ nullOnly }).toEqual({ nullOnly: [] });

    // Nothing withheld, and nothing of anyone else's, in either file.
    for (const [name, value] of Object.entries(m)) {
      expect({ name, inJson: json.includes(value), inHtml: html.includes(value) }).toEqual({
        name,
        inJson: false,
        inHtml: false,
      });
    }
    for (const other of [b, c, d, e]) expect(json).not.toContain(other.email);
    expect(json).not.toContain('dismiss"');
    expect(json).not.toContain('"spam"');
    // Received invites carry no sender and no status; the blocked person is named while active.
    expect(at(doc, 'events.invites.received')).toEqual([
      expect.not.objectContaining({ status: expect.anything(), from: expect.anything() }),
    ]);
    expect(JSON.stringify(at(doc, 'people.blocked'))).toContain('Blocked Person');
    expect(doc.notIncluded).toContain(
      'You chose to leave out the street addresses of your private events.',
    );
    expect(doc.companies).toBe('This is a test system. No outside company has your data.');
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);

    // The email and the inbox row point at the page, never at a file.
    await relay();
    const mail = email.sent.filter((x) => x.to === a.email);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toBe('Your copy of your Outpost data is ready');
    expect(mail[0]!.text).toContain('/you/settings/your-data');
    expect(mail[0]!.text).toContain(
      "You're getting this because of a request about your data on Outpost.",
    );
    expect(mail[0]!.text).not.toContain('exports/');
    const inbox = await prisma.notification.findMany({
      where: { userId: a.id, kind: 'data_export_ready' },
    });
    expect(inbox).toHaveLength(1);
    for (const value of Object.values(m)) {
      expect(mail[0]!.text.includes(value) || JSON.stringify(inbox).includes(value)).toBe(false);
    }

    // With the box ticked, the own street address is in, the other host's never.
    await prisma.dataExport.update({
      where: { id: row.id },
      data: { requestedAt: new Date(Date.now() - 25 * H) },
    });
    await prisma.$executeRaw`UPDATE data_exports SET requested_at = now() - interval '25 hours' WHERE user_id = ${a.id}::uuid`;
    const ticked = await exportOf(a, { includeAddresses: true });
    expect(ticked.json).toContain(m.ownAddress);
    expect(ticked.json).not.toContain(m.othersAddress);
    expect(storage.files.has(row.id)).toBe(false);
  });

  it('files match before and after a stranger blocks, mutes, reports and crews someone', async () => {
    const a = await person('Ana Silva');
    const b = await person('Ben Okafor');
    await prisma.notification.create({ data: { userId: a.id, kind: 'warning', payload: {} } });
    const before = await buildDirect(a);
    await request(server()).post(`/v1/people/${a.username}/block`).set(b.auth).send({});
    await prisma.block.deleteMany({ where: { blockerId: b.id } });
    await prisma.inviteMute.create({ data: { userId: b.id, mutedUserId: a.id } });
    await prisma.report.create({
      data: { reporterId: b.id, targetType: 'user', targetId: a.id, reason: 'spam', priority: 2 },
    });
    const crew = await prisma.crew.create({ data: { ownerId: b.id, name: 'Lunch' } });
    await prisma.crewMember.create({ data: { crewId: crew.id, userId: a.id } });
    await prisma.block.create({ data: { blockerId: b.id, blockedId: a.id } });
    expect(await buildDirect(a)).toEqual(before);
  });

  it('your blocked list names nobody who blocked you too, as the app does (D002)', async () => {
    const a = await person('Ana Blocker');
    const b = await person('Ben Blockedback');
    await request(server()).post(`/v1/people/${b.username}/block`).set(a.auth).expect(200);
    await request(server()).post(`/v1/people/${a.username}/block`).set(b.auth).expect(200);
    const doc = await buildDirect(b);
    expect(JSON.stringify(doc.people)).not.toContain('Ana Blocker');
    expect(JSON.stringify(doc.people)).not.toContain(a.username);
  });

  it('the inbox in the file reads the same for a block and a suspension (D002)', async () => {
    const a = await person('Ana Viewer');
    const b = await person('Ben Gone');
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    await request(server()).post(`/v1/people/${a.username}/save`).set(b.auth).send({}).expect(200);
    await relay();
    const [{ id: aId }, { id: bId }] = [
      await prisma.user.findFirstOrThrow({ where: { profile: { username: a.username } } }),
      await prisma.user.findFirstOrThrow({ where: { profile: { username: b.username } } }),
    ];
    const names = { personId: bId, personUsername: b.username, personName: 'Ben Gone' };
    for (const [i, kind] of ['join_request', 'payment_host_shortfall'].entries()) {
      await prisma.notification.create({
        data: {
          userId: aId,
          kind,
          payload: { ...names, eventTitle: 'Curling at the Calgary club' },
          createdAt: new Date(Date.now() + (i + 1) * 1000),
        },
      });
    }
    await prisma.block.create({ data: { blockerId: bId, blockedId: aId } });
    const blocked = (await buildDirect(a)).notifications;
    await prisma.block.deleteMany({ where: { blockerId: bId } });
    await prisma.user.update({ where: { id: bId }, data: { status: 'suspended' } });
    expect((await buildDirect(a)).notifications).toEqual(blocked);
    expect(blocked).toMatchObject([
      { kind: 'payment_host_shortfall' },
      { kind: 'join_request', payload: { personName: 'Ben Gone' } },
    ]);
    expect(JSON.stringify((blocked as unknown[])[0])).not.toContain('Ben Gone');
  });

  it('between friends, a block only drops the friend, as the app does', async () => {
    const a = await person('Ana Friend');
    const b = await person('Ben Friend');
    await request(server()).post(`/v1/people/${b.username}/save`).set(a.auth).send({}).expect(200);
    await request(server()).post(`/v1/people/${a.username}/save`).set(b.auth).send({}).expect(200);
    await relay();
    const before = await buildDirect(a);
    expect(JSON.stringify(before.people)).toContain('Ben Friend');
    await request(server()).post(`/v1/people/${a.username}/block`).set(b.auth).send({});
    const after = await buildDirect(a);
    expect(JSON.stringify(after.people)).not.toContain('Ben Friend');
    // The inbox in the file is the one the app shows.
    expect(JSON.stringify(before.notifications)).toContain('Ben Friend');
    expect(JSON.stringify(after.notifications)).not.toContain('Ben Friend');
    expect({ ...after, people: null, notifications: null }).toEqual({
      ...before,
      people: null,
      notifications: null,
    });
  });

  it('queues one build for two requests at once, and returns it while it is being made', async () => {
    const p = await person('Two Taps');
    const [one, two] = await Promise.all([requestExport(p), requestExport(p)]);
    expect([one.status, two.status].sort()).toEqual([200, 202]);
    expect(await prisma.dataExport.count({ where: { userId: p.id } })).toBe(1);
    const again = await requestExport(p).expect(200);
    expect(again.body.export.status).toBe('queued');
    await relay();
  });

  it('allows one copy a day, a retry after a failure, and no more than three tries', async () => {
    const p = await person('Daily Limit');
    const first = await exportOf(p);
    const refused = await requestExport(p).expect(429);
    expect(refused.body.code).toBe('export_too_soon');
    // A refused request leaves the ready copy in place.
    expect(
      (await prisma.dataExport.findUniqueOrThrow({ where: { id: first.row.id } })).status,
    ).toBe('ready');
    await request(server()).delete('/v1/me/data-export').set(p.auth).expect(204);
    await requestExport(p).expect(429);

    const q = await person('Retry Person');
    for (let i = 0; i < 2; i++) {
      await requestExport(q).expect(202);
      await prisma.dataExport.updateMany({
        where: { userId: q.id, status: 'queued' },
        data: { status: 'failed' },
      });
    }
    await requestExport(q).expect(202);
    await prisma.dataExport.updateMany({
      where: { userId: q.id, status: 'queued' },
      data: { status: 'failed' },
    });
    await requestExport(q).expect(429);
  });

  it('survives a worker stopping half way: the retry finishes with both files', async () => {
    const p = await person('Half Way');
    const row = await prisma.dataExport.create({ data: { userId: p.id } });
    storage.crashAfterJson = true;
    await expect(worker.get(ExportBuilder).build(row.id)).rejects.toThrow('worker stopped');
    expect((await prisma.dataExport.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'building',
    );
    await worker.get(ExportBuilder).build(row.id);
    const done = await prisma.dataExport.findUniqueOrThrow({ where: { id: row.id } });
    expect(done.status).toBe('ready');
    expect(storage.files.get(row.id)?.html).toContain('<!doctype html>');
    // A repeat message on a ready copy changes nothing.
    const puts = storage.puts.length;
    await worker.get(ExportBuilder).build(row.id);
    expect(storage.puts.length).toBe(puts);
  });

  it('marks a build that gave up as failed at once, instead of retrying it for an hour', async () => {
    const { BuildTimedOut } = await import('../src/data-rights/export-builder.js');
    const p = await person('Too Slow');
    const row = await prisma.dataExport.create({ data: { userId: p.id } });
    const put = storage.put.bind(storage);
    storage.put = async () => {
      throw new BuildTimedOut();
    };
    try {
      await worker.get(ExportBuilder).build(row.id);
    } finally {
      storage.put = put;
    }
    const after = await prisma.dataExport.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('failed');
    expect(storage.files.has(row.id)).toBe(false);
  });

  it('leaves no file and sends no email when the account goes before, during or after a build', async () => {
    const sentBefore = email.sent.length;
    // During: deleted between the upload and the finish.
    const during = await person('Gone During');
    await requestExport(during).expect(202);
    const duringRow = await prisma.dataExport.findFirstOrThrow({ where: { userId: during.id } });
    storage.afterPut = async () => {
      await request(server())
        .post('/v1/me/delete-account')
        .set(during.auth)
        .send({ confirm: true })
        .expect(204);
    };
    await relay();
    await relay();
    expect(storage.files.has(duringRow.id)).toBe(false);
    expect(await prisma.dataExport.count({ where: { userId: during.id } })).toBe(0);

    // Before: deleted while queued.
    const before = await person('Gone Before');
    await requestExport(before).expect(202);
    const beforeRow = await prisma.dataExport.findFirstOrThrow({ where: { userId: before.id } });
    await request(server())
      .post('/v1/me/delete-account')
      .set(before.auth)
      .send({ confirm: true })
      .expect(204);
    await relay();
    expect(storage.files.has(beforeRow.id)).toBe(false);

    // After: deleted once ready.
    const after = await person('Gone After');
    const ready = await exportOf(after);
    const sentReady = email.sent.length;
    await request(server())
      .post('/v1/me/delete-account')
      .set(after.auth)
      .send({ confirm: true })
      .expect(204);
    await relay();
    expect(storage.files.has(ready.row.id)).toBe(false);
    expect(
      email.sent.slice(sentBefore).filter((x) => [during.email, before.email].includes(x.to)),
    ).toEqual([]);
    expect(email.sent.length).toBe(sentReady);

    // A late build message on a failed copy writes nothing.
    const late = await person('Late Message');
    const failed = await prisma.dataExport.create({ data: { userId: late.id, status: 'failed' } });
    const puts = storage.puts.length;
    await worker.get(ExportBuilder).build(failed.id);
    expect(storage.puts.length).toBe(puts);
    expect(storage.files.has(failed.id)).toBe(false);
  });

  it('downloads only the caller’s own ready copy, and never writes the link anywhere', async () => {
    const p = await person('Downloader');
    const other = await person('Other Person');
    await request(server())
      .post('/v1/me/data-export/download')
      .set(p.auth)
      .send({ format: 'json' })
      .expect(409);
    const { row } = await exportOf(p);
    const res = await request(server())
      .post('/v1/me/data-export/download')
      .set(p.auth)
      .send({ format: 'html' })
      .expect(200);
    expect(res.body.url).toContain(row.id);
    await request(server())
      .post('/v1/me/data-export/download')
      .set(other.auth)
      .send({ format: 'json' })
      .expect(409);
    const url = res.body.url as string;
    const audit = await prisma.auditLogEntry.findMany({ where: { subjectId: p.id } });
    expect(audit.map((x) => x.action)).toEqual(
      expect.arrayContaining([
        'data_export.requested',
        'data_export.ready',
        'data_export.downloaded',
      ]),
    );
    const signature = url.split('X-Amz-Signature=')[1]!;
    expect(JSON.stringify(audit)).not.toContain(signature);
    const outbox = await prisma.outboxMessage.findMany({
      where: { aggregateId: { in: [row.id, p.id] } },
    });
    expect(JSON.stringify(outbox)).not.toContain(signature);
    expect(JSON.stringify(email.sent)).not.toContain(signature);
    // Expired by the clock, before housekeeping: gone.
    await prisma.dataExport.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const gone = await request(server())
      .post('/v1/me/data-export/download')
      .set(p.auth)
      .send({ format: 'json' })
      .expect(410);
    expect(gone.body.code).toBe('export_expired');
    const state = await request(server()).get('/v1/me/data-export').set(p.auth).expect(200);
    expect(state.body.export.status).toBe('expired');

    // Housekeeping: a failed delete leaves the row for the next run.
    storage.failDelete = true;
    await worker.get(Housekeeping).run();
    expect((await prisma.dataExport.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'ready',
    );
    storage.failDelete = false;
    await worker.get(Housekeeping).run();
    expect((await prisma.dataExport.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'expired',
    );
    expect(storage.files.has(row.id)).toBe(false);
  });

  it('housekeeping deletes again the files of a copy that ended, in case its purge was lost', async () => {
    const p = await person('Purge Retry');
    const lost = await prisma.dataExport.create({
      data: { userId: p.id, status: 'deleted', endedAt: new Date() },
    });
    const failedRow = await prisma.dataExport.create({
      data: { userId: p.id, status: 'failed', endedAt: new Date() },
    });
    const old = await prisma.dataExport.create({
      data: { userId: p.id, status: 'deleted', endedAt: new Date(Date.now() - 30 * 86_400_000) },
    });
    for (const r of [lost, failedRow, old]) storage.files.set(r.id, { json: '{}', html: '' });
    await worker.get(Housekeeping).run();
    expect(storage.files.has(lost.id)).toBe(false);
    expect(storage.files.has(failedRow.id)).toBe(false);
    // Past the window it is left to the dead-letter alarm and the bucket's lifecycle rule.
    expect(storage.files.has(old.id)).toBe(true);
    storage.files.delete(old.id);
  });

  it('account deletion purges only copies that may still have files', async () => {
    const p = await person('Old Copies');
    const longAgo = new Date(Date.now() - 30 * 86_400_000);
    const recent = await prisma.dataExport.create({
      data: { userId: p.id, status: 'failed', endedAt: new Date() },
    });
    const live = await prisma.dataExport.create({ data: { userId: p.id, status: 'queued' } });
    await prisma.dataExport.create({
      data: { userId: p.id, status: 'expired', endedAt: longAgo },
    });
    await prisma.dataExport.create({
      data: { userId: p.id, status: 'deleted', endedAt: longAgo },
    });
    await request(server())
      .post('/v1/me/delete-account')
      .set(p.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.dataExport.count({ where: { userId: p.id } })).toBe(0);
    const purges = await prisma.outboxMessage.findMany({
      where: { aggregateId: p.id, messageType: 'platform.data_export_purge' },
    });
    const ids = purges.flatMap((m) => (m.payload as { exportIds: string[] }).exportIds);
    expect(ids.sort()).toEqual([recent.id, live.id].sort());

    // Nothing left that may have files: no purge at all, so no dead letter once the
    // bucket setting is gone.
    const q = await person('Only Old Copies');
    await prisma.dataExport.create({ data: { userId: q.id, status: 'expired', endedAt: longAgo } });
    await request(server())
      .post('/v1/me/delete-account')
      .set(q.auth)
      .send({ confirm: true })
      .expect(204);
    expect(await prisma.dataExport.count({ where: { userId: q.id } })).toBe(0);
    expect(
      await prisma.outboxMessage.count({
        where: { aggregateId: q.id, messageType: 'platform.data_export_purge' },
      }),
    ).toBe(0);
  });

  it.each([
    ['no bucket', { EXPORTS_BUCKET: undefined }, 'feature_unavailable'],
    ['no retention chosen', { DATA_EXPORT_RETENTION_HOURS: undefined }, 'export_retention_unset'],
  ])('is off with %s, and says so', async (_label, over, code) => {
    const off = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue({ ...loadEnv(), ...over })
      .overrideProvider(MEDIA_STORAGE)
      .useValue(new FakeMedia())
      .overrideProvider(EXPORT_STORAGE)
      .useValue(storage)
      .compile();
    const offApp = off.createNestApplication();
    await offApp.init();
    try {
      const auth = await signIn(`${randomUUID()}@example.com`);
      await request(offApp.getHttpServer())
        .post('/v1/onboarding/date-of-birth')
        .set(auth)
        .send({ dateOfBirth: '1990-03-03' })
        .expect(200);
      await request(offApp.getHttpServer())
        .put('/v1/me/profile')
        .set(auth)
        .send({
          displayName: 'Off Switch',
          username: `u${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        })
        .expect(200);
      const state = await request(offApp.getHttpServer())
        .get('/v1/me/data-export')
        .set(auth)
        .expect(200);
      expect(state.body).toMatchObject({ available: false, unavailableReason: code, export: null });
      const refused = await request(offApp.getHttpServer())
        .post('/v1/me/data-export')
        .set(auth)
        .send({})
        .expect(503);
      expect(refused.body.code).toBe(code);
      await request(offApp.getHttpServer())
        .post('/v1/me/data-export/download')
        .set(auth)
        .send({ format: 'json' })
        .expect(503);
    } finally {
      await offApp.close();
    }
  });
});
