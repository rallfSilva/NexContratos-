import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

const valid = {
  DATABASE_URL: 'postgres://nexmind_app:senha@localhost:5432/nexmind',
  REDIS_URL: 'redis://localhost:6379',
  OIDC_ISSUER_URL: 'http://localhost:8080/realms/nexmind',
  OIDC_JWKS_URL: 'http://localhost:8080/realms/nexmind/protocol/openid-connect/certs',
};

describe('loadEnv', () => {
  it('aplica padrões e separa as origens de CORS', () => {
    const env = loadEnv({ ...valid, API_CORS_ORIGINS: 'http://a.test, http://b.test' });
    expect(env.API_PORT).toBe(3333);
    expect(env.OIDC_AUDIENCE).toBe('api');
    expect(env.API_CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('recusa subir sem banco configurado', () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it('recusa URL de banco que não seja PostgreSQL', () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });
});
