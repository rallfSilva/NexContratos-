import { describe, expect, it } from 'vitest';
import { healthCheckSchema } from './health.js';

describe('healthCheckSchema', () => {
  it('aceita uma resposta válida', () => {
    const parsed = healthCheckSchema.parse({
      status: 'ok',
      service: 'api',
      version: '0.0.0',
      timestamp: '2026-12-01T21:00:00.000Z',
      dependencies: { postgres: 'up', redis: 'up' },
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejeita status desconhecido de dependência', () => {
    expect(() =>
      healthCheckSchema.parse({
        status: 'ok',
        service: 'api',
        version: '0.0.0',
        timestamp: '2026-12-01T21:00:00.000Z',
        dependencies: { postgres: 'talvez' },
      }),
    ).toThrow();
  });
});
