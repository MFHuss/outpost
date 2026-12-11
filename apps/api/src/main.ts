import './load-env.js';
import './tzdata-guard.js';
import './instrumentation.js';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { buildOpenApiDocument } from './openapi-document.js';

async function bootstrap() {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS });
  app.enableShutdownHooks();

  if (env.APP_ENV !== 'prod') {
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app));
  }

  await app.listen(env.PORT);
}

await bootstrap();
