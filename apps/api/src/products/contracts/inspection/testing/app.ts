import 'reflect-metadata';
import { Readable } from 'node:stream';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { ConfigModule } from '../../../../config/config.module';
import { JWKS_RESOLVER } from '../../../../core/auth/jwt-verifier.service';
import { CoreModule } from '../../../../core/core.module';
import { OBJECT_STORAGE, type ObjectStorage } from '../../../../core/files/object-storage';
import { DatabaseModule } from '../../../../infra/database/database.module';
import { ContractsModule } from '../../contracts.module';

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

/** Bucket em memória para os testes. */
export class MemoryStorage implements ObjectStorage {
  readonly bucket = 'teste';
  readonly objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer) {
    this.objects.set(key, body);
  }
  async get(key: string) {
    return Readable.from(this.objects.get(key)!);
  }
}

/**
 * API de teste da fiscalização: banco real em container, módulo de contratos, JWT assinado
 * localmente e armazenamento em memória. Usado pelos testes de integração da fase 05.
 */
export async function startInspectionTestApp(
  env: Record<string, string> = {},
  configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
) {
  const db: TestDatabase = await startTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: db.appUrl,
    DATABASE_PLATFORM_URL: db.platformUrl,
    REDIS_URL: 'redis://localhost:6379',
    OIDC_ISSUER_URL: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: 'http://keycloak.test/certs',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
    ...env,
  });
  const pair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const storage = new MemoryStorage();
  const moduleRef = await configure(
    Test.createTestingModule({
      imports: [ConfigModule, DatabaseModule, CoreModule, ContractsModule],
    })
      .overrideProvider(JWKS_RESOLVER)
      .useValue(createLocalJWKSet({ keys: [jwk] }))
      .overrideProvider(OBJECT_STORAGE)
      .useValue(storage),
  ).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });

  const auth = async (email: string) => {
    const token = await new SignJWT({ email, typ: 'Bearer', azp: 'contratos-web' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject(devSubject(email))
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(pair.privateKey);
    return { Authorization: `Bearer ${token}` };
  };
  const http = () => request(app.getHttpServer());
  const one = async <T>(query: string, params: unknown[] = []): Promise<T> =>
    (await owner.query(query, params)).rows[0] as T;

  return {
    app,
    db,
    owner,
    storage,
    auth,
    one,
    get: async (email: string, url: string) =>
      http()
        .get(url)
        .set(await auth(email)),
    post: async (email: string, url: string, body: object = {}, headers = {}) =>
      http()
        .post(url)
        .set({ ...(await auth(email)), ...headers })
        .send(body),
    patch: async (email: string, url: string, body: object) =>
      http()
        .patch(url)
        .set(await auth(email))
        .send(body),
    put: async (email: string, url: string, body: object) =>
      http()
        .put(url)
        .set(await auth(email))
        .send(body),
    upload: async (
      email: string,
      url: string,
      data: object,
      file?: { buf: Buffer; name: string },
    ) => {
      const r = http()
        .post(url)
        .set(await auth(email))
        .field('dados', JSON.stringify(data));
      return file ? r.attach('arquivo', file.buf, file.name) : r;
    },
    /** Id do vínculo do e-mail no órgão do norte. */
    membershipOf: async (email: string) =>
      (
        await one<{ id: string }>(
          `select m.id from core.memberships m join core.users u on u.id = m.user_id
           join core.tenants t on t.id = m.tenant_id
           where t.slug = 'exemplo-norte' and u.email = $1`,
          [email],
        )
      ).id,
    /** Id do contrato do órgão do norte pelo número. */
    contractOf: async (number: string) =>
      (
        await one<{ id: string }>(
          `select c.id from contracts.contracts c join core.tenants t on t.id = c.tenant_id
           where t.slug = 'exemplo-norte' and c.number = $1`,
          [number],
        )
      ).id,
    stop: async () => {
      await owner.end();
      await app.close();
      await db.stop();
    },
  };
}

export type InspectionTestApp = Awaited<ReturnType<typeof startInspectionTestApp>>;
