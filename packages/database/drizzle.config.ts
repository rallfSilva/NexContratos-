import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  schemaFilter: ['core', 'contracts'],
  casing: 'snake_case',
  migrations: { schema: 'drizzle', table: '__migrations' },
});
