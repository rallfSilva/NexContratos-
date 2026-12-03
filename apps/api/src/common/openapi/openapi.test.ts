import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupOpenApi } from './openapi';

@Controller('exemplo')
class ExampleController {
  @Get()
  list(): string[] {
    return [];
  }
}

describe('setupOpenApi', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ExampleController],
    }).compile();
    app = moduleRef.createNestApplication();
    setupOpenApi(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('publica a interface em /docs', async () => {
    const res = await request(app.getHttpServer()).get('/docs');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger');
  });

  it.each(['/docs-json', '/openapi.json'])('publica a especificação em %s', async (path) => {
    const res = await request(app.getHttpServer()).get(path);
    expect(res.status).toBe(200);
    expect(res.body.info.title).toBe('NexMind API');
    expect(Object.keys(res.body.paths)).toContain('/exemplo');
  });
});
