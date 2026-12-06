import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  GENERAL_REPORT_NOTICE,
  ReportAccessError,
  ScopeTooLargeError,
  type TemplateDefinition,
  nextRunAt,
  runTemplate,
} from '@nexmind/database/reports';
import { reportToCsv, reportToXlsx } from '@nexmind/shared/spreadsheet';
import type { Pool, PoolClient } from 'pg';
import { createInAppNotification } from '../in-app.js';
import { sectionsReportHtml } from './builders.js';

/**
 * Agendamentos de relatórios (fase 10, §11.5). A cada volta, pega os agendamentos vencidos de
 * cada órgão, marca a próxima execução e gera um arquivo **por destinatário, com o alcance
 * dele** naquele momento. Quem perdeu o vínculo, a permissão ou o módulo não recebe: a entrega
 * fica como "sem permissão" e a pessoa sai da lista, com aviso ao responsável. O e-mail (quando
 * pedido e com SMTP seguro configurado) leva só o link para a tela, nunca o arquivo.
 */

export const DELIVERIES_HREF = '/inteligencia/relatorios/entregas';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIME = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
} as const;

export interface ScheduleDeps {
  bucket: string;
  getObject(bucket: string, key: string): Promise<Buffer>;
  putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void>;
  /** `null`: sem Chromium; entregas em PDF falham com motivo. */
  render: ((html: string, code: string) => Promise<Buffer>) | null;
  /** `null`: sem SMTP com TLS e autenticação; o aviso fica só no sistema. */
  email: ((to: string, subject: string, text: string) => Promise<void>) | null;
  appUrl: string;
  now?: () => Date;
}

export interface ScheduleRunResult {
  tenants: number;
  runs: number;
  delivered: number;
  failed: number;
  removed: number;
  failures: { tenantId: string; error: string }[];
}

interface DueSchedule {
  id: string;
  name: string;
  frequency: 'diario' | 'semanal' | 'mensal' | 'personalizado';
  weekday: number | null;
  month_day: number | null;
  interval_days: number | null;
  hour: number;
  format: keyof typeof MIME;
  recipient_membership_ids: string[];
  email_link: boolean;
  responsible_user_id: string;
  template_kind: TemplateDefinition['kind'];
  template_name: string;
  definition: TemplateDefinition['definition'];
  archived: boolean;
  tz: string;
}

export const newCode = () =>
  Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''),
  ).join('-');

export async function runDueSchedules(
  pool: Pool,
  deps: ScheduleDeps,
  opts: { maxPerTenant?: number } = {},
): Promise<ScheduleRunResult> {
  const out: ScheduleRunResult = {
    tenants: 0,
    runs: 0,
    delivered: 0,
    failed: 0,
    removed: 0,
    failures: [],
  };
  const { rows } = await pool.query<{ id: string }>('select contracts.alert_tenants() as id');
  for (const { id: tenantId } of rows) {
    try {
      const r = await runTenantSchedules(pool, deps, tenantId, opts.maxPerTenant ?? 20);
      if (r.runs > 0) out.tenants += 1;
      out.runs += r.runs;
      out.delivered += r.delivered;
      out.failed += r.failed;
      out.removed += r.removed;
    } catch (error) {
      out.failures.push({ tenantId, error: (error as Error).message });
    }
  }
  return out;
}

async function runTenantSchedules(pool: Pool, deps: ScheduleDeps, tenantId: string, max: number) {
  const res = { runs: 0, delivered: 0, failed: 0, removed: 0 };
  for (let i = 0; i < max; i += 1) {
    const claimed = await claimNext(pool, deps, tenantId);
    if (!claimed) break;
    res.runs += 1;
    const r = await executeRun(pool, deps, tenantId, claimed.schedule, claimed.runId);
    res.delivered += r.delivered;
    res.failed += r.failed;
    res.removed += r.removed;
  }
  return res;
}

/**
 * Pega um agendamento vencido (com trava, para várias réplicas), já marca a próxima execução e
 * abre o registro da execução. Repetir a volta não gera execução duplicada.
 */
async function claimNext(
  pool: Pool,
  deps: ScheduleDeps,
  tenantId: string,
): Promise<{ schedule: DueSchedule; runId: string } | null> {
  const now = deps.now?.() ?? new Date();
  return withTenant(pool, tenantId, null, async (client) => {
    const { rows } = await client.query<DueSchedule>(
      `select s.id, s.name, s.frequency, s.weekday, s.month_day, s.interval_days, s.hour,
         s.format, s.recipient_membership_ids, s.email_link, s.responsible_user_id,
         t.kind as template_kind, t.name as template_name, t.definition,
         t.archived_at is not null as archived,
         coalesce((select timezone from core.tenants where id = s.tenant_id), 'America/Sao_Paulo') as tz
       from contracts.report_schedules s
       join contracts.report_templates t on t.tenant_id = s.tenant_id and t.id = s.template_id
       where s.active and s.next_run_at <= $1
       order by s.next_run_at limit 1
       for update of s skip locked`,
      [now],
    );
    const s = rows[0];
    if (!s) return null;
    const next = s.archived
      ? null
      : nextRunAt(
          {
            frequency: s.frequency,
            hour: s.hour,
            weekday: s.weekday,
            monthDay: s.month_day,
            intervalDays: s.interval_days,
          },
          now,
          s.tz,
          now,
        );
    await client.query(
      `update contracts.report_schedules
         set last_run_at = $2, next_run_at = $3, active = $4, last_status = 'executando'
       where id = $1`,
      [s.id, now, next, !s.archived],
    );
    const run = await client.query<{ id: string }>(
      `insert into contracts.report_schedule_runs (tenant_id, schedule_id, started_at)
       values ($1, $2, $3) returning id`,
      [tenantId, s.id, now],
    );
    return { schedule: s, runId: run.rows[0]!.id };
  });
}

async function executeRun(
  pool: Pool,
  deps: ScheduleDeps,
  tenantId: string,
  s: DueSchedule,
  runId: string,
) {
  const res = { delivered: 0, failed: 0, removed: 0 };
  const removedNames: string[] = [];
  let runError: string | null = s.archived ? 'modelo arquivado: agendamento desativado' : null;
  if (!s.archived) {
    for (const membershipId of s.recipient_membership_ids) {
      const r = await deliver(pool, deps, tenantId, s, runId, membershipId).catch(
        (err: unknown) => ({
          status: 'falhou' as const,
          name: null,
          error: (err as Error).message,
        }),
      );
      if (r.status === 'entregue') res.delivered += 1;
      else if (r.status === 'sem_permissao') {
        res.removed += 1;
        if (r.name) removedNames.push(r.name);
      } else {
        res.failed += 1;
        runError = r.error ?? runError;
      }
    }
  }
  const status =
    s.archived || (res.delivered === 0 && res.failed > 0)
      ? 'falhou'
      : res.failed > 0 || res.removed > 0
        ? 'concluida_falhas'
        : 'concluida';
  const now = deps.now?.() ?? new Date();
  await withTenant(pool, tenantId, null, async (client) => {
    await client.query(
      `update contracts.report_schedule_runs set finished_at = $2, status = $3, error = $4,
         delivered = $5, failed = $6, removed = $7 where id = $1`,
      [runId, now, status, runError?.slice(0, 500) ?? null, res.delivered, res.failed, res.removed],
    );
    await client.query(
      `update contracts.report_schedules set last_status = $2, last_error = $3 where id = $1`,
      [s.id, status, runError?.slice(0, 500) ?? null],
    );
  });
  if (removedNames.length > 0 || status === 'falhou') {
    await createInAppNotification(pool, {
      tenantId,
      userId: s.responsible_user_id,
      type: 'contratos.relatorio_agendado_alerta',
      title:
        status === 'falhou'
          ? `Falha no agendamento "${s.name}"`
          : `Destinatários removidos de "${s.name}"`,
      body:
        removedNames.length > 0
          ? `Sem permissão para o relatório, saíram da lista: ${removedNames.join(', ')}.`
          : (runError ?? 'Nenhuma entrega foi concluída.'),
      href: '/inteligencia/relatorios/agendamentos',
    }).catch(() => undefined);
  }
  return res;
}

type DeliveryOutcome =
  | { status: 'entregue'; name: string; error?: undefined }
  | { status: 'sem_permissao'; name: string | null; error?: undefined }
  | { status: 'falhou'; name: string | null; error: string };

async function deliver(
  pool: Pool,
  deps: ScheduleDeps,
  tenantId: string,
  s: DueSchedule,
  runId: string,
  membershipId: string,
): Promise<DeliveryOutcome> {
  const now = deps.now?.() ?? new Date();
  const person = await withTenant(pool, tenantId, null, async (client) => {
    const { rows } = await client.query<{
      user_id: string;
      name: string;
      email: string | null;
      active: boolean;
    }>(
      `select m.user_id, u.full_name as name, u.email,
         (m.status = 'active' and u.status = 'active') as active
       from core.memberships m join core.users u on u.id = m.user_id where m.id = $1`,
      [membershipId],
    );
    return rows[0] ?? null;
  });

  const removeRecipient = async (reason: string) => {
    await withTenant(pool, tenantId, null, async (client) => {
      if (person) {
        await client.query(
          `insert into contracts.report_deliveries (tenant_id, run_id, schedule_id, membership_id,
             user_id, status, reason) values ($1, $2, $3, $4, $5, 'sem_permissao', $6)`,
          [tenantId, runId, s.id, membershipId, person.user_id, reason],
        );
      }
      // A lista não fica vazia: sem ninguém, o agendamento é desativado.
      const { rows } = await client.query<{ n: number }>(
        `select cardinality(recipient_membership_ids) as n from contracts.report_schedules
         where id = $1`,
        [s.id],
      );
      if ((rows[0]?.n ?? 0) > 1) {
        await client.query(
          `update contracts.report_schedules
             set recipient_membership_ids = array_remove(recipient_membership_ids, $2::uuid)
           where id = $1`,
          [s.id, membershipId],
        );
      } else {
        await client.query(
          `update contracts.report_schedules set active = false, next_run_at = null
           where id = $1`,
          [s.id],
        );
      }
    });
    return { status: 'sem_permissao' as const, name: person?.name ?? null };
  };

  if (!person || !person.active) return removeRecipient('vínculo inativo no órgão');

  // Dados com o alcance do destinatário, na transação dele (RLS do órgão).
  let built: { buffer: Buffer; name: string; rows: number; code: string } | null = null;
  try {
    built = await withTenant(pool, tenantId, person.user_id, async (client) => {
      const q = async <T>(text: string, params: unknown[]) =>
        (await client.query(text, params)).rows as T[];
      const data = await runTemplate(q, membershipId, s.name, {
        kind: s.template_kind,
        definition: s.definition,
      } as TemplateDefinition);
      const code = newCode();
      const stamp = new Intl.DateTimeFormat('pt-BR', {
        timeZone: s.tz,
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(now);
      const slug = slugOf(s.name);
      if (s.format === 'pdf') {
        if (!deps.render) throw new Error('Chromium não encontrado no worker (CHROMIUM_PATH)');
        const { html, fileName } = await sectionsReportHtml(
          client,
          {
            title: s.name,
            facts: data.facts,
            sections: data.sections,
            organizationId: data.organizationId,
            userId: person.user_id,
            verificationCode: code,
            disclaimer: GENERAL_REPORT_NOTICE,
          },
          {
            now,
            image: async (fileId) => {
              const f = (
                await client.query<{ bucket: string; object_key: string; mime_type: string }>(
                  `select bucket, object_key, mime_type from core.files
                   where id = $1 and status = 'stored' and deleted_at is null`,
                  [fileId],
                )
              ).rows[0];
              if (!f || !['image/png', 'image/jpeg', 'image/webp'].includes(f.mime_type)) {
                return null;
              }
              try {
                const data = await deps.getObject(f.bucket, f.object_key);
                return `data:${f.mime_type};base64,${data.toString('base64')}`;
              } catch {
                return null;
              }
            },
          },
        );
        return { buffer: await deps.render(html, code), name: fileName, rows: data.rows, code };
      }
      const header: [string, string][] = [
        ['Relatório', s.name],
        ...data.facts,
        ['Gerado em', stamp],
        ['Destinatário', person.name],
        ['Código', code],
      ];
      return s.format === 'csv'
        ? {
            buffer: reportToCsv(header, data.sections, GENERAL_REPORT_NOTICE),
            name: `${slug}.csv`,
            rows: data.rows,
            code,
          }
        : {
            buffer: reportToXlsx(header, data.sections, GENERAL_REPORT_NOTICE),
            name: `${slug}.xlsx`,
            rows: data.rows,
            code,
          };
    });
  } catch (err) {
    if (err instanceof ReportAccessError) {
      return removeRecipient(
        err.reason === 'module'
          ? 'módulo desativado no órgão'
          : err.reason === 'contract'
            ? 'contrato fora do alcance do destinatário'
            : 'sem permissão de leitura da área',
      );
    }
    const message =
      err instanceof ScopeTooLargeError
        ? `alcance grande demais (${err.what}); refine o modelo`
        : (err as Error).message;
    await withTenant(pool, tenantId, null, (client) =>
      client.query(
        `insert into contracts.report_deliveries (tenant_id, run_id, schedule_id, membership_id,
           user_id, status, reason) values ($1, $2, $3, $4, $5, 'falhou', $6)`,
        [tenantId, runId, s.id, membershipId, person.user_id, message.slice(0, 500)],
      ),
    );
    return { status: 'falhou', name: person.name, error: message };
  }

  const fileId = randomUUID();
  const key = `${tenantId}/${now.toISOString().slice(0, 7)}/${fileId}`;
  const mime = MIME[s.format];
  await deps.putObject(deps.bucket, key, built.buffer, mime);
  const sha256 = createHash('sha256').update(built.buffer).digest('hex');
  await withTenant(pool, tenantId, person.user_id, async (client) => {
    await client.query(
      `insert into core.files (id, tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'stored', $9, $9)`,
      [
        fileId,
        tenantId,
        deps.bucket,
        key,
        built.name,
        mime,
        built.buffer.length,
        sha256,
        person.user_id,
      ],
    );
    await client.query(
      `insert into contracts.report_deliveries (tenant_id, run_id, schedule_id, membership_id,
         user_id, status, file_id, rows, verification_code, delivered_at)
       values ($1, $2, $3, $4, $5, 'entregue', $6, $7, $8, $9)`,
      [tenantId, runId, s.id, membershipId, person.user_id, fileId, built.rows, built.code, now],
    );
  });
  await createInAppNotification(pool, {
    tenantId,
    userId: person.user_id,
    type: 'contratos.relatorio_agendado',
    title: 'Relatório agendado disponível',
    body: `${s.name} (${built.rows} registro(s)) está disponível para download.`,
    href: DELIVERIES_HREF,
  }).catch(() => undefined);

  if (s.email_link && deps.email && person.email) {
    // Só o link: o arquivo fica no sistema, com login e registro de download.
    const sent = await deps
      .email(
        person.email,
        `Relatório disponível: ${s.name}`,
        `O relatório agendado "${s.name}" foi gerado e está disponível no NexContratos.\n\n` +
          `Acesse com o seu login: ${deps.appUrl.replace(/\/$/, '')}${DELIVERIES_HREF}\n\n` +
          'Por segurança, o arquivo não segue anexado a este e-mail.',
      )
      .then(() => true)
      .catch(() => false);
    if (sent) {
      await withTenant(pool, tenantId, null, (client) =>
        client.query(
          `update contracts.report_deliveries set emailed = true
           where run_id = $1 and membership_id = $2`,
          [runId, membershipId],
        ),
      );
    }
  }
  return { status: 'entregue', name: person.name };
}

const slugOf = (title: string) =>
  title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 80);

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
