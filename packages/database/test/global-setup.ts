import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../src/migrate.js';
import { seedDevelopment } from '../src/seed/seed.js';

/**
 * Sobe um PostgreSQL 18 + pgvector real, roda o MESMO script de inicialização do
 * Docker Compose (papéis e extensões), aplica as migrações como nexmind_owner e
 * popula os dados fictícios com os papéis de plataforma e aplicação.
 */
const INIT_SCRIPT = fileURLToPath(
  new URL('../../../infrastructure/postgres/init/01-roles-and-extensions.sh', import.meta.url),
);

const PASSWORDS = {
  owner: 'test-owner',
  app: 'test-app',
  platform: 'test-platform',
  readonly: 'test-readonly',
};

let container: StartedPostgreSqlContainer | undefined;

declare module 'vitest' {
  export interface ProvidedContext {
    superuserUrl: string;
    appUrl: string;
    platformUrl: string;
    ownerUrl: string;
    tenants: { slug: string; id: string }[];
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  container = await new PostgreSqlContainer('pgvector/pgvector:pg18')
    .withDatabase('nexmind')
    .withUsername('postgres')
    .withPassword('test-superuser')
    .withEnvironment({
      DB_OWNER_PASSWORD: PASSWORDS.owner,
      DB_APP_PASSWORD: PASSWORDS.app,
      DB_PLATFORM_PASSWORD: PASSWORDS.platform,
      DB_READONLY_PASSWORD: PASSWORDS.readonly,
    })
    .withCopyFilesToContainer([
      {
        source: INIT_SCRIPT,
        target: '/docker-entrypoint-initdb.d/01-roles-and-extensions.sh',
        mode: 0o755,
      },
    ])
    .start();

  const host = container.getHost();
  const port = container.getPort();
  const url = (user: string, password: string) =>
    `postgres://${user}:${password}@${host}:${port}/nexmind`;

  const ownerUrl = url('nexmind_owner', PASSWORDS.owner);
  const appUrl = url('nexmind_app', PASSWORDS.app);
  const platformUrl = url('nexmind_platform', PASSWORDS.platform);

  await runMigrations(ownerUrl);
  const seeded = await seedDevelopment({ platformUrl, appUrl });

  project.provide('superuserUrl', container.getConnectionUri());
  project.provide('ownerUrl', ownerUrl);
  project.provide('appUrl', appUrl);
  project.provide('platformUrl', platformUrl);
  project.provide(
    'tenants',
    seeded.tenants.map(({ slug, id }) => ({ slug, id })),
  );

  return async () => {
    await container?.stop();
  };
}
