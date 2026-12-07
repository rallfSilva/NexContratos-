import 'reflect-metadata';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { uuidv7 } from '@nexmind/shared';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { ConfigModule } from '../../config/config.module';
import { DatabaseModule } from '../../infra/database/database.module';
import { JWKS_RESOLVER } from '../auth/jwt-verifier.service';
import { CoreModule } from '../core.module';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../identity-provider/identity-provisioner';

/** Só para testes: sobe banco real, API com o Core e um Keycloak falso. */

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

export class FakeProvisioner implements IdentityProvisioner {
  readonly configured = true;
  readonly accounts = new Map<string, string>();
  readonly activations: { subject: string; target: string }[] = [];
  readonly mfa: string[] = [];
  /** Liga para simular falha do provedor na próxima criação de conta. */
  failNextCreate = false;
  async findByEmail(email: string) {
    return this.accounts.get(email) ?? null;
  }
  async create(input: { email: string }) {
    if (this.failNextCreate) {
      this.failNextCreate = false;
      throw new Error('provedor fora do ar (simulado)');
    }
    const sub = uuidv7();
    this.accounts.set(input.email, sub);
    return sub;
  }
  async sendActivation(subject: string, target: 'tenant' | 'platform' = 'tenant') {
    this.activations.push({ subject, target });
  }
  async requireMfa(subject: string) {
    this.mfa.push(subject);
  }
}

export interface PlatformHarness {
  db: TestDatabase;
  app: INestApplication;
  idp: FakeProvisioner;
  owner: pg.Pool;
  token: (email: string, opts?: { amr?: string[]; sub?: string }) => Promise<string>;
  as: (
    email: string,
    opts?: { amr?: string[]; tenant?: string; sub?: string },
  ) => Promise<{
    get: (url: string) => request.Test;
    post: (url: string, body?: object) => request.Test;
    patch: (url: string, body?: object) => request.Test;
    put: (url: string, body?: object) => request.Test;
    delete: (url: string) => request.Test;
  }>;
  close: () => Promise<void>;
}

export async function startPlatformHarness(
  env: Record<string, string> = {},
  extra: { imports?: unknown[] } = {},
): Promise<PlatformHarness> {
  const db = await startTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: db.appUrl,
    DATABASE_PLATFORM_URL: db.platformUrl,
    REDIS_URL: 'redis://localhost:6379',
    OIDC_ISSUER_URL: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: 'http://keycloak.test/certs',
    API_CORS_ORIGINS: 'http://localhost:3000',
    ...env,
  });
  const pair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const idp = new FakeProvisioner();
  const moduleRef = await Test.createTestingModule({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    imports: [ConfigModule, DatabaseModule, CoreModule, ...((extra.imports ?? []) as any[])],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(IDENTITY_PROVISIONER)
    .useValue(idp)
    .compile();
  const app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();

  const token = (email: string, opts: { amr?: string[]; sub?: string } = {}) =>
    new SignJWT({
      email,
      email_verified: true,
      typ: 'Bearer',
      azp: 'admin',
      amr: opts.amr ?? ['pwd', 'otp'],
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject(opts.sub ?? devSubject(email))
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(pair.privateKey);

  const as: PlatformHarness['as'] = async (email, opts = {}) => {
    const server = app.getHttpServer();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await token(email, opts)}`,
    };
    if (opts.tenant) headers['X-Tenant'] = opts.tenant;
    return {
      get: (url) => request(server).get(url).set(headers),
      post: (url, body) =>
        request(server)
          .post(url)
          .set(headers)
          .send(body ?? {}),
      patch: (url, body) =>
        request(server)
          .patch(url)
          .set(headers)
          .send(body ?? {}),
      put: (url, body) =>
        request(server)
          .put(url)
          .set(headers)
          .send(body ?? {}),
      delete: (url) => request(server).delete(url).set(headers),
    };
  };

  const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 2 });
  return {
    db,
    app,
    idp,
    owner,
    token,
    as,
    close: async () => {
      await owner.end();
      await app.close();
      await db.stop();
    },
  };
}
