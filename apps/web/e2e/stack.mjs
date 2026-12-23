// The API, the worker (outbox relay and scheduled-job poller) and a webhook pump
// in ONE process, for the browser suite. Playwright starts it (playwright.config.ts).
//
// Why one process: the fake payment provider keeps its state in memory
// (apps/api/src/payments/provider/fake.ts), so a separate worker process would
// not know the API's customers, cards or holds. The API e2e harness does the
// same. The fake never POSTs its own webhooks, so the pump delivers them, signed.
//
// A control server on PORT+1 (127.0.0.1 only) does what the product has no
// route for: moving an event in time and running its scheduled jobs now.
// Each call drains the outbox and the webhooks before it answers, so a test
// can look at the page straight after, without sleeping.
//
// Needs the API built (pnpm turbo run build --filter=@outpost/api...) and the
// env in playwright.config.ts.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api/dist');
const load = (p) => import(pathToFileURL(path.join(dist, p)).href);
// Nest lives in apps/api's node_modules, not in this app's.
const { NestFactory } = await import(
  pathToFileURL(createRequire(path.join(dist, 'main.js')).resolve('@nestjs/core')).href
);

await load('load-env.js');
const { AppModule } = await load('app.module.js');
const { loadEnv } = await load('config/env.js');
const { WorkerModule } = await load('worker/worker.module.js');
const { JobPoller, JobRunner } = await load('worker/jobs-runtime.js');
const { OutboxRelay } = await load('worker/outbox-relay.js');
const { PrismaService } = await load('prisma/prisma.service.js');
const { PAYMENT_PROVIDER } = await load('payments/provider/types.js');
const { LocalAuthController } = await load('auth/local-auth.controller.js');

const env = loadEnv();
const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'] });
app.enableCors({ origin: env.CORS_ORIGINS });
await app.listen(env.PORT);

const worker = await NestFactory.createApplicationContext(WorkerModule, {
  logger: ['error', 'warn'],
});
const relay = worker.get(OutboxRelay);
const runner = worker.get(JobRunner);
const prisma = worker.get(PrismaService);
relay.start();
worker.get(JobPoller).start(0, 2_000);

// Data export (ADR 0051): the API and the worker each have a storage instance; both use the
// in-memory bucket in stack-exports.mjs, served by the control server below.
const { EXPORT_STORAGE } = await load('data-rights/export-storage.js');
const { fakeExportStorage } = await import('./stack-exports.mjs');
const exportsFake = fakeExportStorage({ origin: `http://127.0.0.1:${env.PORT + 1}` });
for (const ctx of [app, worker]) {
  Object.assign(ctx.get(EXPORT_STORAGE, { strict: false }), exportsFake.storage);
}

// Recap photos (ADR 0050): the media bucket is the in-memory one in stack-media.mjs,
// also served by the control server below.
const { MEDIA_STORAGE } = await load('media/storage.js');
const { MediaModeration } = await load('media/moderation.js');
const { fakeMediaStorage, mediaActions } = await import('./stack-media.mjs');
const mediaFake = fakeMediaStorage({ origin: `http://127.0.0.1:${env.PORT + 1}` });
for (const ctx of [app, worker]) {
  Object.assign(ctx.get(MEDIA_STORAGE, { strict: false }), mediaFake.storage);
}

const fake = app.get(PAYMENT_PROVIDER);
const localAuth = app.get(LocalAuthController);

/** Delivers the fake provider's pending events to the webhook endpoint. Returns how many. */
async function pumpOnce() {
  const events = fake.takeEvents();
  for (const event of events) {
    const { body, signature } = fake.sign(event);
    const res = await fetch(`http://localhost:${env.PORT}/v1/payments/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body,
    });
    if (!res.ok) console.error('webhook', event.type, res.status);
  }
  return events.length;
}

const pump = setInterval(() => pumpOnce().catch((e) => console.error('pump', e.message)), 1_000);

/** Relays the outbox and delivers webhooks until two quiet rounds in a row. */
async function drain() {
  let quiet = 0;
  for (let i = 0; i < 60 && quiet < 2; i++) {
    let moved = 0;
    for (let j = 0; j < 20; j++) {
      const n = await relay.relayBatch();
      moved += n;
      if (n === 0) break;
    }
    moved += await pumpOnce();
    // Payment handlers run on the in-process queue after the relay hands them over.
    await new Promise((r) => setTimeout(r, 150));
    quiet = moved === 0 ? quiet + 1 : 0;
  }
}

const hours = (h) => new Date(Date.now() + h * 3600e3);

// Venue requests (ADR 0049): see stack-venues.mjs.
const { venueActions } = await import('./stack-venues.mjs');
const { hashToken } = await load('vendors/vendor-links.js');
const { emailHash } = await load('identity/email-hash.js');

const { VendorBookings } = await load('vendors/vendor-bookings.js');

// Policy acceptance (ADR 0052): the API's registry, empty in the code, filled by a test.
const { POLICY_REGISTRY } = await load('identity/policies.service.js');
const policyRegistry = app.get(POLICY_REGISTRY, { strict: false });

const actions = {
  ...venueActions({ prisma, hashToken, emailHash, vendorBookings: app.get(VendorBookings) }),
  ...mediaActions({
    prisma,
    moderations: [worker.get(MediaModeration, { strict: false })],
  }),
  /** { eventId, startsInHours, goNoGoInHours? } Hours from now; negative is the past. */
  async 'move-event'({ eventId, startsInHours, goNoGoInHours }) {
    await prisma.event.update({
      where: { id: eventId },
      data: {
        startsAt: hours(startsInHours),
        endsAt: hours(startsInHours + 2),
        ...(goNoGoInHours !== undefined && { goNoGoAt: hours(goNoGoInHours) }),
      },
    });
    return {};
  },
  /** { kind, match } Runs scheduled jobs of a kind whose name contains `match` (an event or participation id). */
  async 'run-jobs'({ kind, match }) {
    const jobs = await prisma.scheduledJob.findMany({
      where: { kind, status: 'scheduled', scheduleName: { contains: match } },
    });
    const now = new Date();
    for (const job of jobs) {
      await prisma.scheduledJob.update({ where: { id: job.id }, data: { runAt: now } });
      await runner.run(job.id, now);
    }
    await drain();
    return { ran: jobs.map((j) => j.scheduleName) };
  },
  /** { eventId, email } The participation id, for jobs named after it. */
  async participation({ eventId, email }) {
    const p = await prisma.participation.findFirstOrThrow({
      where: { eventId, user: { email } },
      select: { id: true },
    });
    return p;
  },
  async drain() {
    await drain();
    return {};
  },
  /** { terms: PolicyVersion[], privacy_notice: PolicyVersion[] } Replaces what is published. */
  async 'publish-policies'(versions) {
    for (const document of ['terms', 'privacy_notice']) {
      policyRegistry[document].splice(0, Infinity, ...(versions[document] ?? []));
    }
    return {};
  },
  /** { eventId, email } Makes the person a co-host (there is no API for it yet). */
  async 'add-cohost'({ eventId, email }) {
    const user = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } });
    await prisma.eventCohost.create({ data: { eventId, userId: user.id } });
    return {};
  },
  /**
   * { eventId, email, paymentState?, status? } Puts one person's spot in a given state, for
   * screens that show states the fake provider cannot reach in a test (a partial refund).
   */
  async 'set-participation'({ eventId, email, paymentState, status }) {
    await prisma.participation.updateMany({
      where: { eventId, user: { email } },
      data: { ...(paymentState && { paymentState }), ...(status && { status }) },
    });
    return {};
  },
  /**
   * { email } A local sign-in token, from the same code as POST /local-auth/token. Set-up
   * calls come here so they don't use up the API's per-IP limit for signed-out requests
   * (120 a minute), which the browser's own sign-ins through the web server share.
   */
  async token({ email }) {
    return localAuth.token({ email });
  },
};

const ctl = createServer(async (req, res) => {
  if (exportsFake.serve(req, res)) return;
  if (await mediaFake.serve(req, res)) return;
  const name = new URL(req.url, 'http://x').pathname.slice(1);
  const action = req.method === 'POST' && actions[name];
  if (!action) {
    res.statusCode = 404;
    return res.end();
  }
  try {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const out = await action(raw ? JSON.parse(raw) : {});
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(out));
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e?.message ?? e));
  }
}).listen(env.PORT + 1, '127.0.0.1');

console.log(`stack ready: api on :${env.PORT}, control on :${env.PORT + 1}`);
const stop = async () => {
  clearInterval(pump);
  ctl.close();
  await worker.close();
  await app.close();
  process.exit(0);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
