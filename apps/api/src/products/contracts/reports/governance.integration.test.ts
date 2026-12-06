import type { GovernanceDashboard } from '@nexmind/database/reports';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 10, §12: dashboard de governança com o alcance de quem vê. */
const ADMIN = 'admin@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';

let t: InspectionTestApp;

const get = async (email: string, url: string) =>
  request(t.app.getHttpServer())
    .get(url)
    .set({ ...(await t.auth(email)), 'X-Tenant': 'exemplo-norte' });

beforeAll(async () => {
  t = await startInspectionTestApp();
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('dashboard de governança', () => {
  it('traz documentos, tarefas e emissões com o alcance de cada perfil', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');
    const up = await t.upload(
      'contratos@norte.exemplo.invalid',
      '/v1/general-documents',
      {
        kind: 'oficio',
        title: 'Ofício do painel',
        validUntil: '2020-01-01',
        documentDate: '2019-12-01',
      },
      { buf: pdf, name: 'oficio.pdf' },
    );
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const admin = await get(ADMIN, '/v1/governance/dashboard');
    expect(admin.status, JSON.stringify(admin.body)).toBe(200);
    const a = admin.body as GovernanceDashboard;
    expect(a.documents && 'total' in a.documents).toBe(true);
    const docs = a.documents as Extract<GovernanceDashboard['documents'], { total: number }>;
    expect(docs.total).toBeGreaterThan(0);
    expect(docs.bySource.reduce((n, r) => n + r.count, 0)).toBe(docs.total);
    expect(docs.byValidity.find((v) => v.key === 'vencido')?.label).toBe('Vencido');
    expect(docs.bySource.find((v) => v.key === 'avulso')?.count).toBeGreaterThan(0);
    expect(a.workflows && 'tasksByStatus' in a.workflows).toBe(true);
    expect(a.reports.scope).toBe('all');

    const gestor = await get(GESTOR, '/v1/governance/dashboard');
    expect(gestor.status, JSON.stringify(gestor.body)).toBe(200);
    const g = gestor.body as GovernanceDashboard;
    expect(g.reports.scope).toBe('mine');
    if (g.documents && 'total' in g.documents) {
      // O gestor vê só os documentos dos contratos em que atua.
      expect(g.documents.total).toBeLessThanOrEqual(docs.total);
    }
  });
});
