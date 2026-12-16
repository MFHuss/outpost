// Local stack for the paid-flow click-through: the API, the worker (outbox relay
// and scheduled-job poller) and a webhook pump, all in ONE process.
//
// Why one process: the fake payment provider keeps its state in memory (see
// apps/api/src/payments/provider/fake.ts), so an API process and a worker
// process would each see a different provider and could not find each other's
// customers, cards or holds. The e2e harness does the same (two Nest containers
// in one process). The fake also never POSTs its own webhooks, so the pump below
// delivers them signed, as the e2e harness's deliverWebhooks() does.
//
// Needs the API built (pnpm turbo run build --filter=@outpost/api...) and the
// env from README.md. Run from anywhere: node apps/web/e2e-manual/stack.mjs
import { createRequire } from 'node:module';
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
const { JobPoller } = await load('worker/jobs-runtime.js');
const { OutboxRelay } = await load('worker/outbox-relay.js');
const { PAYMENT_PROVIDER } = await load('payments/provider/types.js');

const env = loadEnv();
const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'] });
app.enableCors({ origin: env.CORS_ORIGINS });
await app.listen(env.PORT);

const worker = await NestFactory.createApplicationContext(WorkerModule, {
  logger: ['error', 'warn'],
});
worker.get(OutboxRelay).start();
worker.get(JobPoller).start(0, 2_000);

const fake = app.get(PAYMENT_PROVIDER);
const pump = setInterval(async () => {
  try {
    for (const event of fake.takeEvents()) {
      const { body, signature } = fake.sign(event);
      const res = await fetch(`http://localhost:${env.PORT}/v1/payments/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': signature },
        body,
      });
      if (!res.ok) console.error('webhook', event.type, res.status);
    }
  } catch (e) {
    console.error('pump', e.message);
  }
}, 1_000);

// Dev-only control port for what the product exposes no route for: failing a
// 3-D Secure step (FakePaymentProvider.failAction). POST /fail-action?pi=<provider intent id>
const { createServer } = await import('node:http');
const ctl = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST' && u.pathname === '/fail-action') {
    try {
      res.end(JSON.stringify(fake.failAction(u.searchParams.get('pi'))));
    } catch (e) {
      res.statusCode = 500;
      res.end(e.message);
    }
  } else {
    res.statusCode = 404;
    res.end();
  }
}).listen(env.PORT + 1, '127.0.0.1');

console.log(`stack ready: api on :${env.PORT}, worker + webhook pump running`);
const stop = async () => {
  clearInterval(pump);
  ctl.close();
  await worker.close();
  await app.close();
  process.exit(0);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
