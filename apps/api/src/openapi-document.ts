import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { Env } from './config/env.js';

/**
 * Swagger UI at /docs only on a developer's machine (API-15). Dev and staging
 * are on the internet behind the ALB, and the CI job writes the OpenAPI file
 * without serving it (src/openapi.ts).
 */
export function servesApiDocs(appEnv: Env['APP_ENV']): boolean {
  return appEnv === 'local';
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Outpost API')
    .setVersion('0.1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();
  return SwaggerModule.createDocument(app, config);
}
