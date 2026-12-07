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

  it('portal desligado por padrão, com limites padrão', () => {
    const env = loadEnv(valid);
    expect(env.PORTAL_ENABLED).toBe(false);
    expect(env.PORTAL_RATE_LIMIT_PER_MINUTE).toBe(120);
    expect(env.PORTAL_UPLOAD_LIMIT_PER_HOUR).toBe(30);
  });

  it('em produção, recusa portal ligado sem antivírus', () => {
    expect(() =>
      loadEnv({ ...valid, NODE_ENV: 'production', PORTAL_ENABLED: 'true', ANTIVIRUS_MODE: 'off' }),
    ).toThrow(/ANTIVIRUS_MODE/);
  });

  it('em produção, aceita portal ligado com antivírus no worker', () => {
    const env = loadEnv({
      ...valid,
      NODE_ENV: 'production',
      PORTAL_ENABLED: 'true',
      ANTIVIRUS_MODE: 'worker',
    });
    expect(env.PORTAL_ENABLED).toBe(true);
  });

  it('fora de produção, aceita portal sem antivírus (desenvolvimento)', () => {
    expect(loadEnv({ ...valid, PORTAL_ENABLED: 'true' }).PORTAL_ENABLED).toBe(true);
  });
});
