import type { ReportQuery } from './finance.js';
import { canReadArea } from './general.js';
import { ScopeTooLargeError, computeReportScope } from './scope.js';

/**
 * Dashboard de governança (fase 10, §12): indicadores do índice documental, das tarefas e das
 * emissões, com o mesmo alcance de quem vê (documentos e processos visíveis). Cada bloco só vem
 * para quem lê a área; acima do limite de alcance, o bloco avisa em vez de contar errado.
 */

const TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;

export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface GovernanceDashboard {
  documents:
    | {
        total: number;
        byCategory: CountItem[];
        bySource: CountItem[];
        byReview: CountItem[];
        byValidity: CountItem[];
      }
    | { unavailable: string }
    | null;
  workflows:
    | {
        tasksByStatus: CountItem[];
        instancesByStage: CountItem[];
        averageDays: { flow: string; finished: number; days: number | null }[];
        stalled: {
          id: string;
          number: string;
          title: string;
          stage: string | null;
          idleDays: number;
        }[];
        pendingByUnit: CountItem[];
      }
    | { unavailable: string }
    | null;
  reports: {
    byMonth: { month: string; count: number }[];
    byKind: CountItem[];
    scope: 'mine' | 'all';
  };
}

const uuids = (list: string[]) => `{${list.join(',')}}`;

export async function governanceDashboard(
  q: ReportQuery,
  membershipId: string,
  userId: string,
  opts: {
    modules: Set<string>;
    labels: {
      sources: Record<string, string>;
      review: Record<string, string>;
      validity: Record<string, string>;
      taskStatus: Record<string, string>;
      reportKinds: Record<string, string>;
    };
    stalledDays?: number;
  },
): Promise<GovernanceDashboard> {
  const perms = (
    await q<{ code: string }>(
      `select distinct p.code from core.user_roles ur
     join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
     join core.permissions p on p.id = rp.permission_id
     where ur.membership_id = $1
       and (ur.valid_from is null or ur.valid_from <= current_date)
       and (ur.valid_until is null or ur.valid_until >= current_date)`,
      [membershipId],
    )
  ).map((r) => r.code);
  const permissions = new Set(perms);
  const readDocs =
    opts.modules.has('contracts.documents') && canReadArea('contracts:document:read', permissions);
  const readFlows =
    opts.modules.has('contracts.workflows') && canReadArea('contracts:workflow:read', permissions);
  const label = (map: Record<string, string>) => (key: string | null) =>
    key === null ? 'Sem informação' : (map[key] ?? key);

  let documents: GovernanceDashboard['documents'] = null;
  let workflows: GovernanceDashboard['workflows'] = null;
  if (readDocs || readFlows) {
    let scope: Awaited<ReturnType<typeof computeReportScope>> | null = null;
    try {
      scope = await computeReportScope(q, membershipId, {
        contracts: readFlows,
        documents: readDocs,
        instances: readFlows,
      });
    } catch (err) {
      if (!(err instanceof ScopeTooLargeError)) throw err;
      const message = `Há ${err.what} demais no seu alcance para o painel; use os relatórios com filtro.`;
      if (readDocs) documents = { unavailable: message };
      if (readFlows) workflows = { unavailable: message };
    }
    if (scope && readDocs) {
      const ids = uuids(scope.documentIds ?? []);
      const base = `from contracts.document_index i
        left join contracts.document_categories cat on cat.id = i.category_id
        where i.is_current and i.id = any($1::uuid[])`;
      const group = async (expr: string, lbl: (k: string | null) => string) =>
        (
          await q<{ key: string | null; name: string | null; n: number }>(
            `select ${expr} as key, max(cat.name) as name, count(*)::int as n ${base}
             group by 1 order by n desc`,
            [ids],
          )
        ).map((r) => ({ key: r.key ?? 'nenhum', label: lbl(r.key), count: r.n }));
      const byCategory = (
        await q<{ key: string | null; name: string | null; n: number }>(
          `select i.category_id::text as key, cat.name, count(*)::int as n ${base}
           group by 1, 2 order by n desc, 2`,
          [ids],
        )
      ).map((r) => ({ key: r.key ?? 'nenhuma', label: r.name ?? 'Sem categoria', count: r.n }));
      const validity = `case when i.valid_until is null then 'sem_validade'
        when i.valid_until < ${TODAY} then 'vencido'
        when i.valid_until <= ${TODAY} + coalesce(cat.expiry_alert_days, 30) then 'a_vencer'
        else 'valido' end`;
      const bySource = await group('i.source', label(opts.labels.sources));
      documents = {
        total: bySource.reduce((n, r) => n + r.count, 0),
        byCategory,
        bySource,
        byReview: await group('i.review_status', label(opts.labels.review)),
        byValidity: await group(validity, label(opts.labels.validity)),
      };
    }
    if (scope && readFlows) {
      const ids = uuids(scope.instanceIds ?? []);
      const days = opts.stalledDays ?? 15;
      const tasksByStatus = (
        await q<{ key: string; n: number }>(
          `select t.status as key, count(*)::int as n from contracts.workflow_tasks t
           where t.instance_id = any($1::uuid[]) group by 1 order by n desc`,
          [ids],
        )
      ).map((r) => ({ key: r.key, label: label(opts.labels.taskStatus)(r.key), count: r.n }));
      const instancesByStage = (
        await q<{ key: string; n: number }>(
          `select s.name as key, count(*)::int as n from contracts.workflow_instances w
           join contracts.workflow_stages s on s.id = w.current_stage_id
           where w.id = any($1::uuid[])
             and w.status in ('em_andamento', 'aguardando_complementacao', 'suspensa')
           group by 1 order by n desc`,
          [ids],
        )
      ).map((r) => ({ key: r.key, label: r.key, count: r.n }));
      const generic = await q<{ flow: string; n: number; days: string | null }>(
        `select d.name as flow, count(*)::int as n,
           round(avg(extract(epoch from w.finished_at - w.created_at) / 86400)::numeric, 1)::text as days
         from contracts.workflow_instances w
         join contracts.workflow_definitions d on d.id = w.definition_id
         where w.id = any($1::uuid[]) and w.finished_at is not null
           and w.status in ('aprovada', 'rejeitada')
         group by 1 order by 1`,
        [ids],
      );
      // Fluxo especializado: alterações contratuais concluídas, nos contratos visíveis.
      const contractScope =
        scope.contractIds === null ? 'true' : `ch.contract_id = any($1::uuid[])`;
      const changes = await q<{ n: number; days: string | null }>(
        `select count(*)::int as n,
           round(avg(extract(epoch from ch.updated_at - ch.created_at) / 86400)::numeric, 1)::text as days
         from contracts.contract_changes ch
         where ${contractScope} and ch.status in ('indeferida', 'formalizada', 'encerrada')`,
        scope.contractIds === null ? [] : [uuids(scope.contractIds)],
      );
      const stalled = await q<{
        id: string;
        number: string;
        title: string;
        stage: string | null;
        idle: number;
      }>(
        `select w.id, w.number, w.title, s.name as stage,
           (${TODAY} - (coalesce((select max(e.created_at) from contracts.workflow_events e
             where e.instance_id = w.id), w.created_at) at time zone 'America/Sao_Paulo')::date)::int as idle
         from contracts.workflow_instances w
         left join contracts.workflow_stages s on s.id = w.current_stage_id
         where w.id = any($1::uuid[])
           and w.status in ('em_andamento', 'aguardando_complementacao', 'suspensa')
           and coalesce((select max(e.created_at) from contracts.workflow_events e
             where e.instance_id = w.id), w.created_at) < now() - make_interval(days => $2::int)
         order by idle desc limit 10`,
        [ids, days],
      );
      const pendingByUnit = (
        await q<{ key: string | null; name: string | null; n: number }>(
          `select coalesce(t.assignee_unit_id, w.organizational_unit_id)::text as key,
             coalesce(tu.name, wu.name) as name, count(*)::int as n
           from contracts.workflow_tasks t
           join contracts.workflow_instances w on w.id = t.instance_id
           left join core.organizational_units tu on tu.id = t.assignee_unit_id
           left join core.organizational_units wu on wu.id = w.organizational_unit_id
           where t.instance_id = any($1::uuid[])
             and t.status in ('pendente', 'em_andamento', 'aguardando_complementacao')
           group by 1, 2 order by n desc limit 15`,
          [ids],
        )
      ).map((r) => ({ key: r.key ?? 'nenhuma', label: r.name ?? 'Sem unidade', count: r.n }));
      workflows = {
        tasksByStatus,
        instancesByStage,
        averageDays: [
          ...generic.map((g) => ({
            flow: g.flow,
            finished: g.n,
            days: g.days === null ? null : Number(g.days),
          })),
          ...changes
            .filter((c) => c.n > 0)
            .map((c) => ({
              flow: 'Alterações contratuais',
              finished: c.n,
              days: c.days === null ? null : Number(c.days),
            })),
        ],
        stalled: stalled.map((s) => ({
          id: s.id,
          number: s.number,
          title: s.title,
          stage: s.stage,
          idleDays: s.idle,
        })),
        pendingByUnit,
      };
    }
  }

  // Emissões: as próprias; todas com leitura da auditoria (só contagem, sem conteúdo).
  const all = permissions.has('core:audit:read');
  const mine = all ? 'true' : 'r.created_by = $1';
  const params = all ? [] : [userId];
  const byMonth = await q<{ month: string; n: number }>(
    `select to_char(date_trunc('month', r.issued_at at time zone 'America/Sao_Paulo'), 'YYYY-MM') as month,
       count(*)::int as n
     from contracts.report_issuances r
     where r.status = 'emitido' and r.issued_at > now() - interval '6 months' and ${mine}
     group by 1 order by 1`,
    params,
  );
  const byKind = await q<{ key: string; n: number }>(
    `select r.kind as key, count(*)::int as n from contracts.report_issuances r
     where r.status = 'emitido' and r.issued_at > now() - interval '6 months' and ${mine}
     group by 1 order by n desc limit 10`,
    params,
  );
  return {
    documents,
    workflows,
    reports: {
      byMonth: byMonth.map((r) => ({ month: r.month, count: r.n })),
      byKind: byKind.map((r) => ({
        key: r.key,
        label: opts.labels.reportKinds[r.key] ?? r.key,
        count: r.n,
      })),
      scope: all ? 'all' : 'mine',
    },
  };
}
