// Worker entry point (ADR 0012): the outbox relay plus one SQS consumer per
// configured queue. Same image as the API, different command.
import './load-env.js';
import './tzdata-guard.js';
import './instrumentation.js';
import { SQSClient } from '@aws-sdk/client-sqs';
import { NestFactory } from '@nestjs/core';
import { Logger, PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from './config/env.js';
import { AuditShipper } from './worker/audit-shipper.js';
import { Dispatcher } from './worker/dispatcher.js';
import { Housekeeping } from './worker/housekeeping.js';
import { JobPoller } from './worker/jobs-runtime.js';
import { OutboxRelay } from './worker/outbox-relay.js';
import { SqsConsumer } from './worker/sqs-consumer.js';
import { queueUrls, usesEventBridge, usesSqs, WorkerModule } from './worker/worker.module.js';

const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
const logger = app.get(Logger);
app.useLogger(logger);

const env = app.get<Env>(ENV);
const relay = app.get(OutboxRelay);
const poller = app.get(JobPoller);
const consumers: SqsConsumer[] = [];

if (usesSqs(env)) {
  const client = new SQSClient({ region: env.AWS_REGION });
  const dispatcher = app.get(Dispatcher);
  for (const url of Object.values(queueUrls(env))) {
    if (url)
      consumers.push(new SqsConsumer(client, url, dispatcher, await app.resolve(PinoLogger)));
  }
}

relay.start();
// Copies audit rows to the log stream (ADR 0057). Safe to run on every worker task.
const auditShipper = app.get(AuditShipper);
auditShipper.start();
// With EventBridge the poller only catches jobs more than 5 minutes overdue.
poller.start(usesEventBridge(env) ? 5 * 60_000 : 0);

// Retention sweep, hourly. Safe to run on every worker task at once.
const housekeeping = app.get(Housekeeping);
const sweep = setInterval(() => {
  housekeeping.run().catch((error: unknown) => logger.error(error, 'Housekeeping failed'));
}, 3_600_000);
consumers.forEach((c) => c.start());
logger.log(`Worker started: outbox relay and ${consumers.length} queue consumer(s)`);

// ECS sends SIGTERM and waits (stopTimeout) before SIGKILL. Finish in-flight work.
const shutdown = async () => {
  logger.log('Worker stopping');
  clearInterval(sweep);
  await Promise.all([
    relay.stop(),
    auditShipper.stop(),
    poller.stop(),
    ...consumers.map((c) => c.stop()),
  ]);
  await app.close();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
