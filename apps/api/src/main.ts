import './load-env.js';
import './tzdata-guard.js';
import './instrumentation.js';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { buildOpenApiDocument, servesApiDocs } from './openapi-document.js';

async function bootstrap() {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    // Payment webhooks are signed over the exact bytes received (payments.md).
    rawBody: true,
  });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS });
  app.enableShutdownHooks();

  if (servesApiDocs(env.APP_ENV)) {
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app));
  }

  await app.listen(env.PORT);
}

await bootstrap();
