import type { TestProject } from 'vitest/node';
import { startTestDatabase, type TestDatabase } from '../src/testing/index.js';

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
  const db: TestDatabase = await startTestDatabase();
  project.provide('superuserUrl', db.superuserUrl);
  project.provide('ownerUrl', db.ownerUrl);
  project.provide('appUrl', db.appUrl);
  project.provide('platformUrl', db.platformUrl);
  project.provide('tenants', db.tenants);
  return db.stop;
}
