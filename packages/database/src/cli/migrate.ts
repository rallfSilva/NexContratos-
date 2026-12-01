import { runMigrations } from '../migrate.js';

const url = process.env.DATABASE_MIGRATION_URL;
if (!url) {
  console.error('Defina DATABASE_MIGRATION_URL (usuário nexmind_owner) para rodar as migrações.');
  process.exit(1);
}

await runMigrations(url);
console.warn('Migrações aplicadas.');
