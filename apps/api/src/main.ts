import 'reflect-metadata';
import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { setupOpenApi } from './common/openapi/openapi';
import { ENV } from './config/config.module';
import type { Env } from './config/env';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const env = app.get<Env>(ENV);

  app.useLogger(app.get(Logger));
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.enableVersioning({ type: VersioningType.URI });
  app.enableCors({ origin: env.API_CORS_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  if (env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production') setupOpenApi(app);

  await app.listen(env.API_PORT, '0.0.0.0');
}

void bootstrap();
