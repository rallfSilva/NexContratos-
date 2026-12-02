import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { fileURLToPath } from 'node:url';
import { runMigrations } from '../migrate.js';
import { seedDevelopment } from '../seed/seed.js';

/**
 * Banco real para testes: PostgreSQL 18 + pgvector em container, com o MESMO script de
 * inicialização do Docker Compose (papéis e extensões), migrações aplicadas como
 * nexmind_owner e dados fictícios gravados pelos papéis reais. Usado pelos testes do
 * pacote database e da API.
 */
const INIT_SCRIPT = fileURLToPath(
  new URL('../../../../infrastructure/postgres/init/01-roles-and-extensions.sh', import.meta.url),
);

const PASSWORDS = {
  owner: 'test-owner',
  app: 'test-app',
  platform: 'test-platform',
  readonly: 'test-readonly',
};

export interface TestDatabase {
  superuserUrl: string;
  ownerUrl: string;
  appUrl: string;
  platformUrl: string;
  tenants: { slug: string; id: string }[];
  stop: () => Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'pgvector/pgvector:pg18',
  )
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

  return {
    superuserUrl: container.getConnectionUri(),
    ownerUrl,
    appUrl,
    platformUrl,
    tenants: seeded.tenants.map(({ slug, id }) => ({ slug, id })),
    stop: async () => {
      await container.stop();
    },
  };
}
