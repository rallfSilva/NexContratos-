import type {
  PrImpediment,
  PrPartyKind,
  PrRequestStatus,
  PrRequestTrack,
  PrWorkflowStep,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { addDays } from '../changes/shared';
import { todayLocal } from '../inspection/record-history';
import { prGuard } from './shared';

/** Quantidades em décimos de milésimo (inteiros), sem erro de ponto flutuante. */
export const units = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 10_000);
export const fromUnits = (n: number) => (n / 10_000).toFixed(4);
export const fmt = (v: string | number) =>
  Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
export const ACCESSION_TRACKS: PrRequestTrack[] = ['adesao_recebida', 'adesao_solicitada'];

export interface Rule extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  per_agency_limit_pct: string | null;
  total_limit_multiple: string | null;
  accession_contract_days: number | null;
  federal_blocked_from_subnational: boolean;
  municipal_requires_bidding: boolean;
}

export const brDate = (d: string) => d.split('-').reverse().join('/');

export async function templateSteps(tx: Transaction, templateId: string) {
  const { rows } = await tx.execute<{
    stepCode: PrWorkflowStep;
    roleCode: string | null;
    dueDays: number | null;
    required: boolean;
  }>(sql`
    select step_code as "stepCode", role_code as "roleCode", due_days as "dueDays", required
    from contracts.change_workflow_steps where template_id = ${templateId} order by position`);
  return rows;
}

export interface StepInput {
  action: string;
  stepCode?: PrWorkflowStep | null;
  opinionKind?: string;
  fromStatus?: PrRequestStatus;
  toStatus?: PrRequestStatus;
  roleCode?: string | null;
  dueOn?: string | null;
  text: string;
}

export async function insertStep(
  tx: Transaction,
  tenant: TenantRequestContext,
  registrationId: string,
  requestId: string,
  s: StepInput,
) {
  await prGuard(
    tx.execute(sql`
      insert into contracts.price_registration_request_steps
        (tenant_id, price_registration_id, request_id, step_code, action, opinion_kind,
         from_status, to_status, assigned_role_code, due_on, text, created_by)
      values (${tenant.tenantId}, ${registrationId}, ${requestId}, ${s.stepCode ?? null}, ${s.action},
        ${s.opinionKind ?? null}, ${s.fromStatus ?? null}, ${s.toStatus ?? null},
        ${s.roleCode ?? null}, ${s.dueOn ?? null}, ${s.text}, ${tenant.userId})`),
  );
}

export interface NewRequest {
  registrationId: string;
  track: PrRequestTrack;
  description: string;
  justification: string;
  legalBasis: string;
  requestedOn: string;
  partyId?: string | null;
  registrationSupplierId?: string | null;
  cancellationReason?: string | null;
  keepWithoutNewContracts?: boolean;
  label: string;
}

/**
 * Abre o procedimento no fluxo padrão da trilha (o primeiro passo define a etapa e o prazo) e
 * registra o passo inicial.
 */
export async function createRequest(
  tx: Transaction,
  tenant: TenantRequestContext,
  r: NewRequest,
): Promise<{ id: string; number: number; year: number }> {
  const { rows: flows } = await tx.execute<{ id: string }>(sql`
    select id from contracts.change_workflow_templates
    where track = ${r.track} and is_default and active`);
  const workflowId = flows[0]?.id ?? null;
  const steps = workflowId ? await templateSteps(tx, workflowId) : [];
  const today = await todayLocal(tx);
  const first = steps[0];
  const { rows } = await prGuard(
    tx.execute<{ id: string; number: number; year: number }>(sql`
      insert into contracts.price_registration_requests
        (tenant_id, price_registration_id, track, number, year, status, party_id,
         registration_supplier_id, description, justification, legal_basis, requested_on,
         cancellation_reason, keep_without_new_contracts, workflow_template_id, current_step,
         step_due_on, created_by, updated_by)
      values (${tenant.tenantId}, ${r.registrationId}, ${r.track}, 0,
        ${Number(r.requestedOn.slice(0, 4))}, 'em_instrucao', ${r.partyId ?? null},
        ${r.registrationSupplierId ?? null}, ${r.description}, ${r.justification}, ${r.legalBasis},
        ${r.requestedOn}, ${r.cancellationReason ?? null}, ${r.keepWithoutNewContracts ?? false},
        ${workflowId}, ${first?.stepCode ?? 'registro'},
        ${first?.dueDays ? addDays(today, first.dueDays) : null}, ${tenant.userId}, ${tenant.userId})
      returning id, number, year`),
  );
  const req = rows[0]!;
  await insertStep(tx, tenant, r.registrationId, req.id, {
    action: 'situacao',
    stepCode: first?.stepCode ?? 'registro',
    toStatus: 'em_instrucao',
    text: `${r.label} ${req.number}/${req.year} registrado`,
  });
  return req;
}

/**
 * Impedimentos aparentes do pedido de adesão: sem regra vigente, limite por órgão, limite total
 * e quem pode aderir. `useApproved` calcula com a quantidade autorizada (na decisão).
 */
export async function requestImpediments(
  tx: Transaction,
  tenantId: string,
  requestId: string,
  useApproved = false,
): Promise<PrImpediment[]> {
  const { rows: base } = await tx.execute<{
    price_registration_id: string;
    requested_on: string;
    track: PrRequestTrack;
    role: string;
    procurement_origin: string;
    adherent_sphere: string | null;
    manager_sphere: string | null;
  }>(sql`
    select r.price_registration_id, r.requested_on::text as requested_on, r.track,
      pr.role, pr.procurement_origin,
      coalesce(ea.sphere, case when p.organization_id is not null then t.sphere end) as adherent_sphere,
      case when pr.role = 'gerenciador' then t.sphere else mea.sphere end as manager_sphere
    from contracts.price_registration_requests r
    join contracts.price_registrations pr on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
    join core.tenants t on t.id = r.tenant_id
    left join contracts.price_registration_parties p on p.tenant_id = r.tenant_id and p.id = r.party_id
    left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id
    left join contracts.external_agencies mea on mea.tenant_id = pr.tenant_id and mea.id = pr.manager_agency_id
    where r.id = ${requestId}`);
  const b = base[0]!;
  const accession = ACCESSION_TRACKS.includes(b.track);
  if (!accession && b.track !== 'remanejamento') return [];
  const { rows: all } = await tx.execute<{
    number: number;
    quantity: string;
    registered_quantity: string;
    party_used: string;
    total_used: string;
    to_kind: PrPartyKind;
  }>(sql`
    select i.number,
      ${useApproved ? sql`coalesce(l.approved_quantity, 0)` : sql`coalesce(l.requested_quantity, 0)`}::text as quantity,
      i.registered_quantity::text as registered_quantity,
      coalesce((select pb.distributed + pb.reserved from contracts.price_registration_party_balances pb
        where pb.item_id = i.id and pb.party_id = l.party_id), 0)::text as party_used,
      ib.accession_used::text as total_used, p.kind as to_kind
    from contracts.price_registration_request_lines l
    join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
    join contracts.price_registration_parties p on p.tenant_id = l.tenant_id and p.id = l.party_id
    join contracts.price_registration_item_balances ib on ib.tenant_id = i.tenant_id and ib.item_id = i.id
    where l.request_id = ${requestId}
    order by i.number, l.position`);
  // no remanejamento, só o destino não participante conta nos limites da adesão (art. 30, § 3º)
  const rows = accession ? all : all.filter((x) => x.to_kind === 'nao_participante');
  if (rows.length === 0) return [];
  const rule = await requestRule(tx, tenantId, b.price_registration_id, b.requested_on);
  if (!rule) {
    return [
      {
        code: 'sem_regra',
        message:
          'Sem regra de adesão vigente para o regulamento e a data do pedido: exige análise.',
      },
    ];
  }
  const list: PrImpediment[] = [];
  if (
    accession &&
    rule.federal_blocked_from_subnational &&
    b.adherent_sphere === 'federal' &&
    b.manager_sphere !== 'federal'
  ) {
    list.push({
      code: 'esfera_federal',
      message:
        'Órgão federal não adere a ata de órgão estadual, distrital ou municipal (art. 86, § 8º).',
    });
  }
  if (
    accession &&
    rule.municipal_requires_bidding &&
    b.adherent_sphere === 'municipal' &&
    b.manager_sphere === 'municipal' &&
    b.procurement_origin !== 'licitacao'
  ) {
    list.push({
      code: 'municipal_sem_licitacao',
      message:
        'Município só adere a ata de outro município quando ela vem de licitação (art. 86, § 3º, II).',
    });
  }
  for (const x of rows) {
    const q = units(x.quantity);
    if (q === 0) continue;
    if (rule.per_agency_limit_pct !== null) {
      const limit = Math.round(
        (units(x.registered_quantity) * Number(rule.per_agency_limit_pct)) / 100,
      );
      const after = units(x.party_used) + q;
      if (after > limit) {
        list.push({
          code: 'limite_orgao',
          itemNumber: x.number,
          message: `Item ${x.number}: o órgão chegaria a ${fmt(fromUnits(after))}, acima do limite de ${fmt(fromUnits(limit))} (${fmt(rule.per_agency_limit_pct)}% da quantidade registrada, art. 86, § 4º).`,
        });
      }
    }
    if (rule.total_limit_multiple !== null) {
      const limit = Math.round(units(x.registered_quantity) * Number(rule.total_limit_multiple));
      const after = units(x.total_used) + q;
      if (after > limit) {
        list.push({
          code: 'limite_total',
          itemNumber: x.number,
          message: `Item ${x.number}: as adesões somariam ${fmt(fromUnits(after))}, acima do limite total de ${fmt(fromUnits(limit))} (${fmt(rule.total_limit_multiple)} vezes a quantidade registrada, art. 86, § 5º).`,
        });
      }
    }
  }
  return list;
}

export async function requestRule(
  tx: Transaction,
  tenantId: string,
  registrationId: string,
  on: string,
): Promise<Rule | null> {
  const { rows } = await tx.execute<Rule>(sql`
    select r.id, r.code, r.name, r.per_agency_limit_pct::text as per_agency_limit_pct,
      r.total_limit_multiple::text as total_limit_multiple, r.accession_contract_days,
      r.federal_blocked_from_subnational, r.municipal_requires_bidding
    from contracts.price_registrations pr,
      lateral contracts.pr_rule_for(${tenantId}::uuid, pr.regulation, ${on}::date) r
    where pr.id = ${registrationId}`);
  return rows[0] ?? null;
}
