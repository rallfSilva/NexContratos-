import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GENERAL_REPORT_KINDS } from '@nexmind/database/reports';
import { buildReportHtml } from './builders.js';
import { esc } from './html.js';
import { markReportFailed, processReport, type ReportDeps } from './process.js';
import { PdfRenderer, findChromium } from './render.js';

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let merenda: string;
let fiscal: { user: string; membership: string };
let code = 0;

const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const chromium = findChromium(process.env.CHROMIUM_PATH);

/** PNG 2x2 válido, montado na hora. */
function png(): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const objects = new Map<string, Buffer>();
const deps = (render: ReportDeps['render']): ReportDeps => ({
  bucket: 'nexmind-files',
  getObject: async (bucket, key) => {
    const o = objects.get(`${bucket}/${key}`);
    if (!o) throw new Error('não encontrado');
    return o;
  },
  putObject: async (bucket, key, body) => {
    objects.set(`${bucket}/${key}`, body);
  },
  render,
});
const fakePdf: ReportDeps['render'] = async (html, c) =>
  Buffer.from(`%PDF-1.7\n${c}\n${html.length}`);

async function storeImage(name: string): Promise<string> {
  const data = png();
  const { rows } = await su.query<{ id: string }>(
    `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type, size_bytes,
       sha256, status, created_by)
     values ($1, 'nexmind-files', $2, $3, 'image/png', $4, $5, 'stored', $6) returning id`,
    [
      norte,
      `${norte}/2026-12/${name}`,
      name,
      data.length,
      createHash('sha256').update(data).digest('hex'),
      fiscal.user,
    ],
  );
  objects.set(`nexmind-files/${norte}/2026-12/${name}`, data);
  return rows[0]!.id;
}

async function report(kind: string, extra: Record<string, string> = {}) {
  code += 1;
  const verification = `TEST-AAAA-BBBB-${String(code).padStart(4, '0')}`;
  const { rows } = await su.query<{ id: string }>(
    `insert into contracts.report_issuances (tenant_id, kind, title, contract_id, inspection_id,
       period_start, period_end, verification_code, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [
      norte,
      kind,
      `Relatório ${kind} <teste>`,
      merenda,
      extra.inspectionId ?? null,
      extra.periodStart ?? null,
      extra.periodEnd ?? null,
      verification,
      fiscal.user,
    ],
  );
  return { id: rows[0]!.id, verification };
}

const statusOf = async (id: string) =>
  (
    await su.query<{ status: string; file_id: string | null; status_reason: string | null }>(
      'select status, file_id, status_reason from contracts.report_issuances where id = $1',
      [id],
    )
  ).rows[0]!;

let inspectionId: string;

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  merenda = (
    await su.query<{ id: string }>(
      `select id from contracts.contracts where tenant_id = $1 and number = '014/2026'`,
      [norte],
    )
  ).rows[0]!.id;
  fiscal = (
    await su.query<{ user: string; membership: string }>(
      `select u.id as "user", m.id as membership from core.users u
       join core.memberships m on m.user_id = u.id and m.tenant_id = $1 where u.email = $2`,
      [norte, FISCAL],
    )
  ).rows[0]!;
  inspectionId = (
    await su.query<{ id: string }>(
      `insert into contracts.inspections (tenant_id, contract_id, kind, scheduled_start,
         responsible_membership_id, objective, location)
       values ($1, $2, 'presencial', now(), $3, 'Conferir a entrega da merenda', 'Escola <Centro>')
       returning id`,
      [norte, merenda, fiscal.membership],
    )
  ).rows[0]!.id;
  const photo = await storeImage('foto-entrega.png');
  await su.query(
    `insert into contracts.inspection_evidences (tenant_id, contract_id, file_id, received_sha256,
       description, inspection_id, created_by)
     values ($1, $2, $3, $4, 'Foto da entrega', $5, $6)`,
    [norte, merenda, photo, 'a'.repeat(64), inspectionId, fiscal.user],
  );
  const brasao = await storeImage('brasao.png');
  await su.query(
    `insert into core.tenant_settings (tenant_id, key, value)
     values ($1, 'identidade.brasao', $2::jsonb)`,
    [norte, JSON.stringify({ fileId: brasao, name: 'brasao.png' })],
  );
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

describe('montagem do relatório', () => {
  it('relatório de inspeção traz timbre com brasão, contrato, fotos e código, com texto escapado', async () => {
    const r = await report('inspecao', { inspectionId });
    const client = await app.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
      const row = (
        await client.query(
          `select id, kind, title, contract_id, inspection_id, occurrence_id, null as period_start,
             null as period_end, filters, verification_code, created_by
           from contracts.report_issuances where id = $1`,
          [r.id],
        )
      ).rows[0];
      const { html, fileName } = await buildReportHtml(client, row, {
        image: async () => 'data:image/png;base64,AAAA',
        now: new Date('2026-12-03T15:00:00Z'),
      });
      await client.query('rollback');
      expect(html).toContain('alt="Brasão"');
      expect(html).toContain('014/2026');
      expect(html).toContain(r.verification);
      expect(html).toContain('Este documento não tem assinatura digital');
      expect(html).toContain('Foto da entrega');
      expect(html).toContain(esc('Escola <Centro>'));
      expect(html).not.toContain('Escola <Centro>');
      expect(html).not.toContain('<teste>');
      expect(fileName).toMatch(/^Relatorio-inspecao-teste-TEST-AAAA-BBBB-\d{4}\.pdf$/);
    } finally {
      client.release();
    }
  });
});

describe('processamento', () => {
  it('emite o relatório, guarda o PDF e avisa quem pediu; repetir não gera outro arquivo', async () => {
    const r = await report('consolidado', { periodStart: '2026-01-01', periodEnd: '2026-12-31' });
    const out = await processReport(app.pool, deps(fakePdf), { tenantId: norte, reportId: r.id });
    expect(out.outcome).toBe('emitido');
    const s = await statusOf(r.id);
    expect(s.status).toBe('emitido');
    expect(s.file_id).toBe(out.fileId);
    const file = (
      await su.query(
        'select mime_type, status, sha256, object_key, created_by from core.files where id = $1',
        [out.fileId],
      )
    ).rows[0];
    expect(file).toMatchObject({ mime_type: 'application/pdf', status: 'stored' });
    expect(file.created_by).toBe(fiscal.user);
    const stored = objects.get(`nexmind-files/${file.object_key}`)!;
    expect(createHash('sha256').update(stored).digest('hex')).toBe(file.sha256);
    const n = await su.query(
      `select title from core.notifications where user_id = $1 and type = 'contratos.relatorio_emitido'`,
      [fiscal.user],
    );
    expect(n.rowCount).toBe(1);

    const again = await processReport(app.pool, deps(fakePdf), {
      tenantId: norte,
      reportId: r.id,
    });
    expect(again.outcome).toBe('skipped');
    // Emitido não muda mais (colunas congeladas no banco).
    await expect(
      su.query(`update contracts.report_issuances set title = 'outro' where id = $1`, [r.id]),
    ).rejects.toThrow();
  });

  it('falha na conversão mantém pendente; esgotadas as tentativas, marca falhou e avisa', async () => {
    const r = await report('providencias');
    await expect(
      processReport(
        app.pool,
        deps(async () => {
          throw new Error('Chromium caiu');
        }),
        { tenantId: norte, reportId: r.id },
      ),
    ).rejects.toThrow('Chromium caiu');
    expect((await statusOf(r.id)).status).toBe('pendente');
    expect(
      await markReportFailed(app.pool, { tenantId: norte, reportId: r.id }, 'Chromium caiu'),
    ).toBe(true);
    expect(await statusOf(r.id)).toMatchObject({
      status: 'falhou',
      status_reason: 'Chromium caiu',
    });
    expect(await markReportFailed(app.pool, { tenantId: norte, reportId: r.id }, 'de novo')).toBe(
      false,
    );
  });

  it('outro órgão não enxerga o relatório', async () => {
    const r = await report('consolidado');
    const sul = db.tenants.find((t) => t.slug !== 'exemplo-norte')!.id;
    const out = await processReport(app.pool, deps(fakePdf), { tenantId: sul, reportId: r.id });
    expect(out.outcome).toBe('skipped');
    expect((await statusOf(r.id)).status).toBe('pendente');
  });
});

describe.skipIf(!chromium)('PDF no Chromium', () => {
  it('gera um PDF A4 a partir do HTML do relatório, sem acessar a rede', async () => {
    const renderer = new PdfRenderer(chromium!, 30_000);
    try {
      const r = await report('fotografico', { inspectionId });
      const out = await processReport(
        app.pool,
        deps((html, c) => renderer.render(html, c)),
        { tenantId: norte, reportId: r.id },
      );
      expect(out.outcome).toBe('emitido');
      const key = (
        await su.query<{ object_key: string }>('select object_key from core.files where id = $1', [
          out.fileId,
        ])
      ).rows[0]!.object_key;
      const pdf = objects.get(`nexmind-files/${key}`)!;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[\s*0 0 595\.9\d* 842\.0?\d*\s*\]/);

      // Recurso externo no HTML é bloqueado: a conversão termina mesmo sem rede.
      const blocked = await renderer.render(
        '<html><body><img src="http://10.255.255.1/x.png"><p>ok</p></body></html>',
        'TEST-0000-0000-0000',
      );
      expect(blocked.subarray(0, 5).toString()).toBe('%PDF-');
    } finally {
      await renderer.close();
    }
  }, 60_000);
});

describe('relatórios financeiros (fase 06)', () => {
  it('monta o PDF com a composição dos saldos, o aviso e o caminho de conferência', async () => {
    const c = (
      await su.query<{ organization_id: string; supplier_id: string }>(
        'select organization_id, supplier_id from contracts.contracts where id = $1',
        [merenda],
      )
    ).rows[0]!;
    const e = (
      await su.query<{ id: string }>(
        `insert into contracts.commitments (tenant_id, contract_id, organization_id, supplier_id,
           number, year, issued_on, kind, funding_source)
         values ($1, $2, $3, $4, '2026NE777', 2026, '2026-02-01', 'global', '1550 <PNAE>')
         returning id`,
        [norte, merenda, c.organization_id, c.supplier_id],
      )
    ).rows[0]!;
    await su.query(
      `insert into contracts.commitment_movements (tenant_id, commitment_id, contract_id, kind,
         moved_on, amount)
       values ($1, $2, $3, 'inicial', '2026-02-01', 12345.67)`,
      [norte, e.id, merenda],
    );
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    const contrato = await report('financeiro_contrato');
    const out = await processReport(app.pool, deps(capture), {
      tenantId: norte,
      reportId: contrato.id,
    });
    expect(out.outcome).toBe('emitido');
    expect(html).toContain('Composição dos saldos');
    expect(html).toContain('2026NE777/2026');
    expect(html).toContain('R$ 12.345,67');
    expect(html).toContain(esc('1550 <PNAE>'));
    expect(html).not.toContain('1550 <PNAE>');
    expect(html).toContain('Financeiro &gt; Relatórios &gt; Conferir código');
    expect(html).toContain('Não substituem os demonstrativos do sistema contábil oficial');

    const execucao = await report('financeiro_execucao');
    await su.query(`update contracts.report_issuances set filters = $2::jsonb where id = $1`, [
      execucao.id,
      JSON.stringify({ year: 2026 }),
    ]);
    await processReport(app.pool, deps(capture), { tenantId: norte, reportId: execucao.id });
    expect(html).toContain('Por secretaria ou unidade gestora');
    expect(html).toContain('Exercício');
  });
});

describe('alterações contratuais (fase 07)', () => {
  it('monta o histórico de alterações do contrato pelos livros', async () => {
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    const r = await report('alteracoes_contrato');
    const out = await processReport(app.pool, deps(capture), { tenantId: norte, reportId: r.id });
    expect(out.outcome).toBe('emitido');
    expect(html).toContain('Livro de vigência');
    expect(html).toContain('Livro de valores');
    expect(html).toContain('R$ 1.210.000,00');
    expect(html).toContain('Alterações &gt; Relatórios &gt; Conferir código');
  });

  it('gera a minuta a partir do modelo, com a marca MINUTA e os campos escapados', async () => {
    const type = (
      await su.query<{ id: string }>(
        `select id from contracts.contract_change_types where tenant_id = $1 and code = 'reajuste'`,
        [norte],
      )
    ).rows[0]!;
    const change = (
      await su.query<{ id: string }>(
        `insert into contracts.contract_changes (tenant_id, contract_id, change_type_id, track,
           description, justification, requested_on, planned_instrument)
         values ($1, $2, $3, 'reajuste', 'Reajuste anual <IPCA>', 'Cláusula sétima do contrato',
           current_date, 'apostila') returning id`,
        [norte, merenda, type.id],
      )
    ).rows[0]!;
    const template = (
      await su.query<{ id: string }>(
        `select id from contracts.change_document_templates
         where tenant_id = $1 and kind = 'parecer_tecnico' and is_default`,
        [norte],
      )
    ).rows[0]!;
    const r = await report('minuta_documento');
    await su.query(`update contracts.report_issuances set filters = $2::jsonb where id = $1`, [
      r.id,
      JSON.stringify({ changeId: change.id, templateId: template.id }),
    ]);
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    const out = await processReport(app.pool, deps(capture), { tenantId: norte, reportId: r.id });
    expect(out.outcome).toBe('emitido');
    expect(html).toContain('<div class="watermark">MINUTA</div>');
    expect(html).toContain('014/2026');
    expect(html).toContain(esc('Reajuste anual <IPCA>'));
    expect(html).not.toContain('Reajuste anual <IPCA>');
    expect(html).not.toContain('{{');
  });
});

describe('atas de registro de preços (fase 08)', () => {
  /** Ata vigente com item de 100 (todo do gerenciador) e 30 consumidos por um contrato. */
  async function ata() {
    const org = (
      await su.query<{ id: string }>(
        `select id from core.organizations where tenant_id = $1 and is_primary`,
        [norte],
      )
    ).rows[0]!;
    const supplier = (
      await su.query<{ id: string }>(
        `select supplier_id as id from contracts.contracts where id = $1`,
        [merenda],
      )
    ).rows[0]!;
    const pr = (
      await su.query<{ id: string }>(
        `insert into contracts.price_registrations (tenant_id, number, year, role, organization_id,
           object, starts_on, ends_on)
         values ($1, 'REL-1', 2026, 'gerenciador', $2, 'Material de limpeza <escolas>',
           current_date - 30, current_date + 300) returning id`,
        [norte, org.id],
      )
    ).rows[0]!;
    const rs = (
      await su.query<{ id: string }>(
        `insert into contracts.price_registration_suppliers (tenant_id, price_registration_id, supplier_id)
         values ($1, $2, $3) returning id`,
        [norte, pr.id, supplier.id],
      )
    ).rows[0]!;
    const item = (
      await su.query<{ id: string }>(
        `insert into contracts.price_registration_items (tenant_id, price_registration_id, number,
           description, unit, registration_supplier_id, registered_quantity, unit_price)
         values ($1, $2, 1, 'Detergente neutro 5 L', 'galão', $3, 100, 12.5) returning id`,
        [norte, pr.id, rs.id],
      )
    ).rows[0]!;
    const party = (
      await su.query<{ id: string }>(
        `insert into contracts.price_registration_parties (tenant_id, price_registration_id, kind, organization_id)
         values ($1, $2, 'gerenciador', $3) returning id`,
        [norte, pr.id, org.id],
      )
    ).rows[0]!;
    await su.query(
      `insert into contracts.price_registration_item_allocations
         (tenant_id, price_registration_id, item_id, party_id, quantity)
       values ($1, $2, $3, $4, 100)`,
      [norte, pr.id, item.id, party.id],
    );
    await su.query(`update contracts.price_registrations set status = 'vigente' where id = $1`, [
      pr.id,
    ]);
    const contract = (
      await su.query<{ id: string }>(
        `insert into contracts.contracts (tenant_id, organization_id, supplier_id, number, object,
           year, category_id, procurement_origin, starts_on, ends_on, global_value,
           price_registration_id)
         values ($1, $2, $3, 'ATA-CT-1/2026', 'Detergente pela ata', 2026,
           (select id from contracts.contract_categories where tenant_id = $1 and code = 'servico_continuo'),
           'licitacao', current_date, current_date + 200, 375, $4) returning id`,
        [norte, org.id, supplier.id, pr.id],
      )
    ).rows[0]!;
    await su.query(
      `insert into contracts.contract_items (tenant_id, contract_id, position, description, unit,
         quantity, unit_price, price_registration_item_id)
       values ($1, $2, 1, 'Detergente neutro 5 L', 'galão', 30, 12.5, $3)`,
      [norte, contract.id, item.id],
    );
    await su.query(
      `update contracts.contracts set status = 'active', approved_at = now() where id = $1`,
      [contract.id],
    );
    return pr.id;
  }

  it('monta os 6 relatórios pelos livros, com valores só para quem lê valores', async () => {
    const id = await ata();
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    const run = async (kind: string, filters: object) => {
      const r = await report(kind);
      await su.query(`update contracts.report_issuances set filters = $2::jsonb where id = $1`, [
        r.id,
        JSON.stringify(filters),
      ]);
      const out = await processReport(app.pool, deps(capture), { tenantId: norte, reportId: r.id });
      expect(out.outcome).toBe('emitido');
      return html;
    };
    const relacao = await run('atas_relacao', { priceRegistrationId: id, includeValues: true });
    expect(relacao).toContain('REL-1/2026');
    expect(relacao).toContain(esc('Material de limpeza <escolas>'));
    expect(relacao).not.toContain('Material de limpeza <escolas>');
    expect(relacao).toContain('R$ 1.250,00');
    expect(relacao).toContain('R$ 375,00');
    expect(relacao).toContain('Atas &gt; Relatórios &gt; Conferir código');

    const saldos = await run('atas_itens_saldos', { priceRegistrationId: id });
    expect(saldos).toContain('Detergente neutro 5 L');
    expect(saldos).toContain('Omitidos');
    expect(saldos).not.toContain('Preço vigente');

    const consumo = await run('atas_consumo', { priceRegistrationId: id, includeValues: true });
    expect(consumo).toContain('Consumo por item e órgão');
    expect(consumo).toContain('Gerenciador');

    expect(await run('atas_adesoes', { priceRegistrationId: id })).toContain('Nenhum procedimento');
    expect(await run('atas_procedimentos', { priceRegistrationId: id })).toContain(
      'Remanejamentos, revisões e cancelamentos',
    );
    const contratos = await run('atas_contratacoes', {
      priceRegistrationId: id,
      includeValues: true,
    });
    expect(contratos).toContain('ATA-CT-1/2026');
    expect(contratos).toContain('Dentro da vigência da ata');
  });

  it.skipIf(!chromium)(
    'gera o PDF real da relação de atas',
    async () => {
      const renderer = new PdfRenderer(chromium!, 30_000);
      try {
        const r = await report('atas_relacao');
        const out = await processReport(
          app.pool,
          deps((h, c) => renderer.render(h, c)),
          { tenantId: norte, reportId: r.id },
        );
        expect(out.outcome).toBe('emitido');
        const key = (
          await su.query<{ object_key: string }>(
            'select object_key from core.files where id = $1',
            [out.fileId],
          )
        ).rows[0]!.object_key;
        expect(objects.get(`nexmind-files/${key}`)!.subarray(0, 5).toString()).toBe('%PDF-');
      } finally {
        await renderer.close();
      }
    },
    60_000,
  );
});

describe('central de relatórios (fase 10)', () => {
  it('monta todos os relatórios novos com o aviso e o caminho de conferência', async () => {
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    for (const kind of Object.keys(GENERAL_REPORT_KINDS)) {
      const r = await report(kind, { periodStart: '2025-01-01', periodEnd: '2027-12-31' });
      const out = await processReport(app.pool, deps(capture), { tenantId: norte, reportId: r.id });
      expect(out.outcome, kind).toBe('emitido');
      expect(html, kind).toContain('Inteligência &gt; Relatórios &gt; Conferir código');
      expect(html, kind).toContain(r.verification);
    }
    // relação geral traz o contrato da merenda; o alcance congelado vazio não traz nada
    const geral = await report('contratos_relacao');
    await su.query('update contracts.report_issuances set contract_id = null where id = $1', [
      geral.id,
    ]);
    await processReport(app.pool, deps(capture), { tenantId: norte, reportId: geral.id });
    expect(html).toContain('014/2026');
    const vazio = await report('contratos_relacao');
    await su.query(`update contracts.report_issuances set filters = $2::jsonb where id = $1`, [
      vazio.id,
      JSON.stringify({ contractIds: [] }),
    ]);
    await su.query('update contracts.report_issuances set contract_id = null where id = $1', [
      vazio.id,
    ]);
    await processReport(app.pool, deps(capture), { tenantId: norte, reportId: vazio.id });
    expect(html).not.toContain('014/2026');
    expect(html).toContain('Nenhum contrato no filtro.');
  }, 120_000);
});

describe('minuta com apoio de IA (fase 12)', () => {
  it('monta o PDF com o texto revisado escapado, sem as marcas de citação, e a marca MINUTA', async () => {
    let html = '';
    const capture: ReportDeps['render'] = async (h, c2) => {
      html = h;
      return fakePdf(h, c2);
    };
    const r = await report('minuta_ia');
    await su.query(`update contracts.report_issuances set filters = $2::jsonb where id = $1`, [
      r.id,
      JSON.stringify({
        draftVersion: 2,
        body: '## Assunto\n\nOcorrência <atraso> na entrega [F1].\n\n- Item um [F1, F2]\n- Item dois\n\nPrazo: [preencher: prazo]',
        sources: [{ label: 'Contrato 014/2026 <merenda>' }],
      }),
    ]);
    const out = await processReport(app.pool, deps(capture), { tenantId: norte, reportId: r.id });
    expect(out.outcome).toBe('emitido');
    expect(html).toContain('<div class="watermark">MINUTA</div>');
    expect(html).toContain('apoio de IA');
    expect(html).toContain('<h3>Assunto</h3>');
    expect(html).toContain(`<p>Ocorrência ${esc('<atraso>')} na entrega.</p>`);
    expect(html).toContain('<ul><li>Item um</li><li>Item dois</li></ul>');
    expect(html).toContain('[preencher: prazo]');
    expect(html).not.toContain('[F1');
    expect(html).toContain(esc('Contrato 014/2026 <merenda>'));
    expect(html).toContain('Inteligência &gt; Relatórios &gt; Conferir código');
  });
});
