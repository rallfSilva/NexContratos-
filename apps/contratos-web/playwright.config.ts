import { defineConfig } from '@playwright/test';

/**
 * E2E contra a pilha real (Keycloak, API, worker, Redis, PostgreSQL e este frontend no ar):
 *   pnpm dev:up && pnpm dev:db && pnpm dev   (ou o perfil `apps` do Docker Compose)
 *   pnpm --filter @nexmind/contratos-web e2e
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    locale: 'pt-BR',
    trace: 'off',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
});
