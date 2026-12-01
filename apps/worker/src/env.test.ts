import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

describe('loadEnv do worker', () => {
  it('aplica padrões', () => {
    const env = loadEnv({ REDIS_URL: 'redis://localhost:6379' });
    expect(env.WORKER_CONCURRENCY).toBe(5);
    expect(env.WORKER_HEALTH_PORT).toBe(3334);
  });

  it('recusa subir sem Redis', () => {
    expect(() => loadEnv({})).toThrow(/REDIS_URL/);
  });
});
