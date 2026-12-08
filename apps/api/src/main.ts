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
  const express = app.getHttpAdapter().getInstance();
  express.disable('x-powered-by');
  // IP real atrás do balanceador (limite de requisições por IP e registros de acesso).
  if (env.API_TRUST_PROXY) express.set('trust proxy', trustProxyValue(env.API_TRUST_PROXY));
  app.enableVersioning({ type: VersioningType.URI });
  app.enableCors({ origin: env.API_CORS_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  if (env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production') setupOpenApi(app);

  await app.listen(env.API_PORT, '0.0.0.0');
}

/** `1` vira número de saltos; `true`/`false` viram booleano; o resto segue como texto. */
function trustProxyValue(raw: string): number | boolean | string {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === 'true' || raw === 'false') return raw === 'true';
  return raw;
}

void bootstrap();
