import { loadEnv } from '../config/env.js';
import { workerBackends } from './backends.js';

const deployed = {
  AUTH_MODE: 'cognito',
  COGNITO_USER_POOL_ID: 'ca-west-1_abc',
  COGNITO_CLIENT_ID: 'client',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  EMAIL_FROM: 'hello@example.com',
  SQS_QUEUE_URL_IDENTITY: 'https://sqs/identity',
  SQS_QUEUE_URL_NOTIFICATIONS: 'https://sqs/notifications',
  SQS_QUEUE_URL_PLATFORM: 'https://sqs/platform',
  SQS_QUEUE_ARN_PLATFORM: 'arn:aws:sqs:ca-west-1:1:platform',
  SQS_QUEUE_URL_VENDORS: 'https://sqs/vendors',
  SCHEDULER_GROUP_NAME: 'outpost',
  SCHEDULER_ROLE_ARN: 'arn:aws:iam::1:role/scheduler',
  // Required in staging and prod (mobile review MOB-9).
  EXPO_ACCESS_TOKEN: 'expo-token',
  // Required outside local (B032).
  APP_URL: 'https://outpost.example',
  FIELD_ENCRYPTION: 'kms',
  FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:1:key/x',
  MEDIA_MODERATION_REGION: 'us-west-2',
};

describe('workerBackends (T08)', () => {
  it('uses the real backends when everything is configured', () => {
    expect(workerBackends(loadEnv({ ...deployed, APP_ENV: 'staging' }))).toEqual({
      email: 'ses',
      publisher: 'sqs',
      schedule: 'eventbridge',
    });
  });

  it.each([
    ['EMAIL_FROM', /EMAIL_FROM/],
    ['SQS_QUEUE_URL_NOTIFICATIONS', /SQS_QUEUE_URL_NOTIFICATIONS/],
    ['SQS_QUEUE_URL_VENDORS', /SQS_QUEUE_URL_VENDORS/],
    ['SCHEDULER_ROLE_ARN', /SCHEDULER_GROUP_NAME/],
  ])('refuses a deployed worker without %s', (key, message) => {
    for (const APP_ENV of ['dev', 'staging', 'prod']) {
      const env = loadEnv({ ...deployed, APP_ENV, [key]: '' });
      expect(() => workerBackends(env)).toThrow(message);
    }
  });

  it('allows the stand-ins on a developer machine', () => {
    const env = loadEnv({
      APP_ENV: 'local',
      AUTH_MODE: 'local',
      LOCAL_AUTH_SECRET: 'x'.repeat(32),
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    });
    expect(workerBackends(env)).toEqual({
      email: 'file',
      publisher: 'in_process',
      schedule: 'noop',
    });
  });
});
