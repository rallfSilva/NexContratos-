import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { PG_POOL } from '../database/database.module';
import { REDIS } from '../redis/redis.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

async function createApp(deps: { pgOk: boolean; redisOk: boolean }): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      HealthService,
      {
        provide: PG_POOL,
        useValue: {
          query: async () => (deps.pgOk ? { rows: [] } : Promise.reject(new Error('down'))),
        },
      },
      {
        provide: REDIS,
        useValue: {
          status: 'ready',
          ping: async () => (deps.redisOk ? 'PONG' : Promise.reject(new Error('down'))),
        },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  return app;
}

describe('HealthController', () => {
  let app: INestApplication | undefined;
  afterEach(async () => app?.close());

  it('GET /v1/health/live responde sem consultar dependências', async () => {
    app = await createApp({ pgOk: false, redisOk: false });
    const res = await request(app.getHttpServer()).get('/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('GET /v1/health/ready responde 200 com tudo de pé', async () => {
    app = await createApp({ pgOk: true, redisOk: true });
    const res = await request(app.getHttpServer()).get('/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.dependencies).toEqual({ postgres: 'up', redis: 'up' });
  });

  it('GET /v1/health/ready responde 503 quando o banco cai', async () => {
    app = await createApp({ pgOk: false, redisOk: true });
    const res = await request(app.getHttpServer()).get('/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies.postgres).toBe('down');
  });
});
