import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createInAppNotification } from '../in-app.js';
import { GENERAL_REPORT_KINDS } from '@nexmind/database/reports';
import { type ReportRequest, buildReportHtml } from './builders.js';

/** Tela onde quem pediu acompanha a emissão. */
export const reportHref = (kind: string, id: string) =>
  kind in GENERAL_REPORT_KINDS || kind === 'minuta_ia'
    ? `/inteligencia/relatorios/emissoes/${id}`
    : kind.startsWith('financeiro_')
      ? `/financeiro/relatorios`
      : kind.startsWith('atas_')
        ? `/atas/relatorios`
        : kind.startsWith('alteracoes_') || kind === 'minuta_documento'
          ? `/contratos/alteracoes/relatorios`
          : `/fiscalizacao/relatorios/${id}`;

export interface ReportDeps {
  bucket: string;
  getObject(bucket: string, key: string): Promise<Buffer>;
  putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void>;
  render(html: string, verificationCode: string): Promise<Buffer>;
  now?: () => Date;
}

export type ReportOutcome = 'emitido' | 'skipped';

const EMBEDDABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Limite por imagem e do total embutido no HTML, para o Chromium não estourar memória. */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 60 * 1024 * 1024;

/**
 * Gera o PDF de um relatório pendente: lê os dados com o contexto do órgão (RLS), monta o HTML,
 * converte no Chromium, guarda o arquivo e marca o relatório como emitido. Repetir é seguro: só
 * relatórios ainda pendentes são processados, e a troca de situação é condicional.
 */
export async function processReport(
  pool: Pool,
  deps: ReportDeps,
  job: { tenantId: string; reportId: string },
): Promise<{ outcome: ReportOutcome; fileId?: string; sizeBytes?: number }> {
  const now = deps.now?.() ?? new Date();
  const built = await withTenant(pool, job.tenantId, null, async (client) => {
    const { rows } = await client.query<ReportRequest & { status: string }>(
      `select id, kind, title, contract_id, inspection_id, occurrence_id,
              to_char(period_start, 'YYYY-MM-DD') as period_start,
              to_char(period_end, 'YYYY-MM-DD') as period_end,
              filters, verification_code, created_by, status
       from contracts.report_issuances where id = $1`,
      [job.reportId],
    );
    const r = rows[0];
    if (!r || r.status !== 'pendente') return null;
    let embedded = 0;
    const image = async (fileId: string): Promise<string | null> => {
      const f = (
        await client.query<{ bucket: string; object_key: string; mime_type: string; size: string }>(
          `select bucket, object_key, mime_type, size_bytes as size from core.files
           where id = $1 and status = 'stored' and deleted_at is null`,
          [fileId],
        )
      ).rows[0];
      if (!f || !EMBEDDABLE.has(f.mime_type)) return null;
      const size = Number(f.size);
      if (size > MAX_IMAGE_BYTES || embedded + size > MAX_TOTAL_IMAGE_BYTES) return null;
      try {
        const data = await deps.getObject(f.bucket, f.object_key);
        embedded += data.length;
        return `data:${f.mime_type};base64,${data.toString('base64')}`;
      } catch {
        return null;
      }
    };
    return { request: r, ...(await buildReportHtml(client, r, { image, now })) };
  });
  if (!built) return { outcome: 'skipped' };

  const { request: r, html, fileName } = built;
  const pdf = await deps.render(html, r.verification_code);
  const fileId = randomUUID();
  const key = `${job.tenantId}/${now.toISOString().slice(0, 7)}/${fileId}`;
  await deps.putObject(deps.bucket, key, pdf, 'application/pdf');
  const sha256 = createHash('sha256').update(pdf).digest('hex');

  const issued = await withTenant(pool, job.tenantId, r.created_by, async (client) => {
    await client.query(
      `insert into core.files (id, tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status, created_by, updated_by)
       values ($1, $2, $3, $4, $5, 'application/pdf', $6, $7, 'stored', $8, $8)`,
      [fileId, job.tenantId, deps.bucket, key, fileName, pdf.length, sha256, r.created_by],
    );
    const res = await client.query(
      `update contracts.report_issuances
         set status = 'emitido', file_id = $2, issued_at = $3, status_reason = null
       where id = $1 and status = 'pendente'`,
      [r.id, fileId, now],
    );
    // Outro processamento chegou antes: o insert do arquivo é desfeito com o rollback.
    if (res.rowCount !== 1) throw new SkipReport();
    return true;
  }).catch((err: unknown) => {
    if (err instanceof SkipReport) return false;
    throw err;
  });
  if (!issued) return { outcome: 'skipped' };

  if (r.created_by) {
    await createInAppNotification(pool, {
      tenantId: job.tenantId,
      userId: r.created_by,
      type: 'contratos.relatorio_emitido',
      title: 'Relatório pronto',
      body: `${r.title} (código ${r.verification_code}) está disponível para download.`,
      href: reportHref(r.kind, r.id),
    }).catch(() => undefined);
  }
  return { outcome: 'emitido', fileId, sizeBytes: pdf.length };
}

/** Marca como falho o relatório que esgotou as tentativas, e avisa quem pediu. */
export async function markReportFailed(
  pool: Pool,
  job: { tenantId: string; reportId: string },
  reason: string,
): Promise<boolean> {
  const row = await withTenant(pool, job.tenantId, null, async (client) => {
    const { rows } = await client.query<{ title: string; created_by: string | null; kind: string }>(
      `update contracts.report_issuances set status = 'falhou', status_reason = $2
       where id = $1 and status = 'pendente' returning title, created_by, kind`,
      [job.reportId, reason.slice(0, 500)],
    );
    return rows[0];
  });
  if (!row) return false;
  if (row.created_by) {
    await createInAppNotification(pool, {
      tenantId: job.tenantId,
      userId: row.created_by,
      type: 'contratos.relatorio_falhou',
      title: 'Não foi possível gerar o relatório',
      body: `${row.title} não pôde ser gerado. Peça de novo; se o erro continuar, avise o suporte.`,
      href: reportHref(row.kind, job.reportId),
    }).catch(() => undefined);
  }
  return true;
}

class SkipReport extends Error {}

async function withTenant<T>(
  pool: Pool,
  tenantId: string,
  userId: string | null,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      "select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
      [tenantId, userId ?? ''],
    );
    const out = await work(client);
    await client.query('commit');
    return out;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
