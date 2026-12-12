import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FieldPanel } from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';

const TODAY = sql`(now() at time zone 'America/Sao_Paulo')::date`;
const iso = (d: Date | string) => new Date(d).toISOString();
const day = (d: Date | string) =>
  typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);

/**
 * Painel de campo (fase 13, entrega 7): o dia de quem fiscaliza no celular, só nos contratos
 * em que a pessoa tem designação vigente (e nas inspeções em que é a responsável).
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class FieldPanelController {
  constructor(private readonly tenantDb: TenantDb) {}

  @Get('me/field-panel')
  @RequirePermission('contracts:inspection:read')
  panel(@CurrentTenant() tenant: TenantRequestContext): Promise<FieldPanel> {
    const mine = sql`(select d.contract_id from contracts.contract_designations d
      where d.membership_id = ${tenant.membershipId} and d.revoked_at is null
        and d.starts_on <= ${TODAY} and (d.ends_on is null or d.ends_on >= ${TODAY}))`;
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: t } = await tx.execute<{ today: string }>(sql`select ${TODAY}::text as today`);
      const { rows: insp } = await tx.execute<{
        id: string;
        code: string;
        contract_id: string;
        contract_number: string;
        objective: string;
        scheduled_start: Date;
        location: string | null;
        status: string;
      }>(sql`
        select i.id, i.number || '/' || i.year as code, i.contract_id, c.number as contract_number,
          i.objective, i.scheduled_start, i.location, i.status
        from contracts.inspections i join contracts.contracts c on c.id = i.contract_id
        where i.responsible_membership_id = ${tenant.membershipId}
          and i.status in ('agendada', 'em_andamento')
          and (i.scheduled_start at time zone 'America/Sao_Paulo')::date <= ${TODAY}
          and (i.status = 'em_andamento'
            or (i.scheduled_start at time zone 'America/Sao_Paulo')::date = ${TODAY})
        order by i.scheduled_start limit 20`);
      const { rows: occ } = await tx.execute<{
        id: string;
        code: string;
        contract_id: string;
        contract_number: string;
        severity: string;
        status: string;
        summary: string;
      }>(sql`
        select o.id, o.number || '/' || o.year as code, o.contract_id, c.number as contract_number,
          o.severity, o.status, left(o.description, 140) as summary
        from contracts.contract_occurrences o join contracts.contracts c on c.id = o.contract_id
        where o.contract_id in ${mine}
          and o.status in ('aberta', 'em_analise', 'aguardando_manifestacao', 'em_tratamento', 'reaberta')
        order by case o.severity when 'critica' then 0 when 'alta' then 1 else 2 end,
          o.created_at desc
        limit 20`);
      const { rows: due } = await tx.execute<{
        kind: 'comunicacao' | 'solicitacao' | 'obrigacao';
        id: string;
        label: string;
        contract_id: string;
        contract_number: string;
        due_on: string;
      }>(sql`
        select * from (
          select 'comunicacao' as kind, m.id, 'Resposta à comunicação ' || m.number || '/' || m.year
              as label, m.contract_id, c.number as contract_number, m.response_due_on::text as due_on
            from contracts.occurrence_communications m join contracts.contracts c on c.id = m.contract_id
            where m.contract_id in ${mine} and m.origin = 'orgao'
              and m.status in ('enviada', 'recebida') and m.response_due_on <= ${TODAY} + 7
          union all
          select 'solicitacao', r.id, 'Solicitação SOL-' || r.number || ': ' || r.title,
              r.contract_id, c.number, r.due_on::text
            from contracts.contractor_requests r join contracts.contracts c on c.id = r.contract_id
            where r.contract_id in ${mine} and r.status in ('aguardando_envio', 'complementacao')
              and r.due_on <= ${TODAY} + 7
          union all
          select 'obrigacao', o.id, 'Obrigação OBR-' || o.number || ': ' || o.title,
              o.contract_id, c.number, o.due_on::text
            from contracts.contract_obligations o join contracts.contracts c on c.id = o.contract_id
            where o.contract_id in ${mine}
              and o.status in ('pendente', 'em_andamento', 'aguardando_comprovacao', 'em_esclarecimento')
              and o.due_on <= ${TODAY} + 7
        ) x order by due_on limit 30`);
      const { rows: man } = await tx.execute<{
        id: string;
        code: string;
        contract_id: string;
        contract_number: string;
        subject: string;
        received_at: Date;
        origin: 'orgao' | 'contratada';
      }>(sql`
        select m.id, m.number || '/' || m.year as code, m.contract_id, c.number as contract_number,
          m.subject, m.received_at, m.origin
        from contracts.occurrence_communications m join contracts.contracts c on c.id = m.contract_id
        where m.contract_id in ${mine} and m.received_at >= now() - interval '15 days'
          and (m.origin = 'contratada' or m.status = 'respondida')
        order by m.received_at desc limit 20`);
      const today = t[0]!.today;
      const contract = (r: { contract_id: string; contract_number: string }) => ({
        id: r.contract_id,
        number: r.contract_number,
      });
      const hrefs = {
        comunicacao: (id: string) => `/fiscalizacao/comunicacoes/${id}`,
        solicitacao: (id: string, c: string) => `/contratos/${c}/solicitacoes/${id}`,
        obrigacao: (id: string, c: string) => `/contratos/${c}/obrigacoes/${id}`,
      };
      return {
        today,
        inspectionsToday: insp.map((i) => ({
          id: i.id,
          code: i.code,
          contract: contract(i),
          objective: i.objective,
          scheduledStart: iso(i.scheduled_start),
          location: i.location,
          status: i.status,
        })),
        openOccurrences: occ.map((o) => ({
          id: o.id,
          code: o.code,
          contract: contract(o),
          severity: o.severity,
          status: o.status,
          summary: o.summary,
        })),
        deadlines: due.map((d) => ({
          kind: d.kind,
          id: d.id,
          label: d.label,
          contract: contract(d),
          dueOn: day(d.due_on),
          overdue: day(d.due_on) < today,
          href: hrefs[d.kind](d.id, d.contract_id),
        })),
        manifestations: man.map((m) => ({
          id: m.id,
          code: m.code,
          contract: contract(m),
          subject: m.subject,
          receivedAt: iso(m.received_at),
          origin: m.origin,
        })),
      };
    });
  }
}
