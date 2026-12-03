import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  DESIGNATION_ROLES,
  type DesignableMember,
  type Designation,
  type DesignationList,
  type DesignationRole,
  type DesignationState,
  designationInputSchema,
  designationListQuerySchema,
  designationRevokeSchema,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { ContractTimeline } from './contract-timeline.service';

export interface DesignationRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  membership_id: string;
  person: string;
  role: DesignationRole;
  is_substitute: boolean;
  act_number: string | null;
  starts_on: string;
  ends_on: string | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
  org_unit_id: string | null;
  org_unit_name: string | null;
  designated_on: string | null;
  act_document_id: string | null;
  replaces_designation_id: string | null;
  replaced_by_designation_id: string | null;
  state: DesignationState;
}

/** Exige os aliases d (designação), c (contrato), pu (usuário designado) e ou (lotação). */
export const DESIGNATION_COLUMNS = sql`
  d.id, d.contract_id, c.number as contract_number, d.membership_id, pu.full_name as person,
  d.role, d.is_substitute, d.act_number, d.starts_on::text as starts_on, d.ends_on::text as ends_on,
  d.revoked_at, d.revoke_reason, d.org_unit_id, ou.name as org_unit_name,
  d.designated_on::text as designated_on, d.act_document_id, d.replaces_designation_id,
  (select n.id from contracts.contract_designations n
    where n.replaces_designation_id = d.id order by n.created_at limit 1) as replaced_by_designation_id,
  case
    when d.revoked_at is not null then 'revogada'
    when d.ends_on is not null and d.ends_on < current_date then 'encerrada'
    when d.starts_on > current_date then 'futura'
    else 'vigente'
  end as state`;

/** Junções usadas com DESIGNATION_COLUMNS (a partir de `contracts.contract_designations d`). */
export const DESIGNATION_JOINS = sql`
  join contracts.contracts c on c.id = d.contract_id
  join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
  join core.users pu on pu.id = m.user_id
  left join core.organizational_units ou on ou.tenant_id = d.tenant_id and ou.id = d.org_unit_id`;

export const toDesignation = (r: DesignationRow): Designation => ({
  id: r.id,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  membershipId: r.membership_id,
  person: r.person,
  role: r.role,
  isSubstitute: r.is_substitute,
  actNumber: r.act_number,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
  revokeReason: r.revoke_reason,
  orgUnit: r.org_unit_id ? { id: r.org_unit_id, name: r.org_unit_name ?? '' } : null,
  designatedOn: r.designated_on,
  actDocumentId: r.act_document_id,
  replacesDesignationId: r.replaces_designation_id,
  replacedByDesignationId: r.replaced_by_designation_id,
  state: r.state,
});

/** Véspera de uma data ISO (AAAA-MM-DD), sem fuso. */
const dayBefore = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Gestores e fiscais designados para os contratos (art. 117 da Lei 14.133/2021). */
@ApiTags('Gestores e fiscais')
@Controller({ version: '1' })
@RequireModule('contracts.core')
export class DesignationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
  ) {}

  /** Designações dos contratos que o perfil enxerga. */
  @Get('designations')
  @RequirePermission('contracts:designation:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<DesignationList> {
    const q = parseQuery(designationListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows } = await tx.execute<DesignationRow>(sql`
        select ${DESIGNATION_COLUMNS}
        from contracts.contract_designations d
        ${DESIGNATION_JOINS}
        where c.deleted_at is null and ${v.where}
          and (${q.funcao ?? null}::text is null or d.role = ${q.funcao ?? null})
          and (not ${q.ativas} or (d.revoked_at is null
               and (d.ends_on is null or d.ends_on >= current_date)))
        order by pu.full_name, c.number
        limit ${q.limit}`);
      return { items: rows.map(toDesignation) };
    });
  }

  /** Servidores com vínculo ativo que podem ser designados. */
  @Get('designations/members')
  @RequirePermission('contracts:designation:manage')
  members(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: DesignableMember[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        membership_id: string;
        full_name: string;
        job_title: string | null;
      }>(sql`
        select m.id as membership_id, u.full_name, m.job_title
        from core.memberships m join core.users u on u.id = m.user_id
        where m.status = 'active'
        order by u.full_name`);
      return {
        items: rows.map((r) => ({
          membershipId: r.membership_id,
          name: r.full_name,
          jobTitle: r.job_title,
        })),
      };
    });
  }

  @Post('contracts/:id/designations')
  @RequirePermission('contracts:designation:manage')
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(designationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows: cs } = await tx.execute<{
        number: string;
        status: string;
        organization_id: string;
        managing_unit_id: string | null;
      }>(sql`
        select c.number, c.status, c.organization_id, c.managing_unit_id
        from contracts.contracts c
        where c.id = ${contractId} and c.deleted_at is null and ${v.where}`);
      const c = cs[0];
      if (!c) throw new ProblemException('notFound', 'Contrato não encontrado.');
      if (!['draft', 'active', 'suspended'].includes(c.status)) {
        throw new ProblemException(
          'invalidState',
          'Não se designa gestor ou fiscal para contrato encerrado.',
        );
      }
      await this.access.assertWriteScope(
        tx,
        tenant,
        'contracts:designation:manage',
        c.organization_id,
        c.managing_unit_id,
      );
      const { rows: ms } = await tx.execute<{ user_id: string; full_name: string }>(sql`
        select m.user_id, u.full_name from core.memberships m join core.users u on u.id = m.user_id
        where m.id = ${body.membershipId} and m.status = 'active'`);
      const member = ms[0];
      if (!member) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'membershipId', message: 'servidor sem vínculo ativo no órgão' }],
        });
      }

      const invalid = (field: string, message: string): never => {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field, message }],
        });
      };
      if (body.orgUnitId) {
        const { rows: us } = await tx.execute(sql`
          select 1 from core.organizational_units
          where id = ${body.orgUnitId} and deleted_at is null and status = 'active'`);
        if (!us[0]) invalid('orgUnitId', 'unidade não encontrada ou inativa');
      }
      if (body.actDocumentId) {
        const { rows: ds } = await tx.execute(sql`
          select 1 from contracts.contract_documents
          where id = ${body.actDocumentId} and contract_id = ${contractId}
            and status = 'current' and deleted_at is null`);
        if (!ds[0]) invalid('actDocumentId', 'documento vigente deste contrato não encontrado');
      }

      // Substituição: a designação anterior termina na véspera do início da nova; nada é apagado.
      let replaced: { id: string; person: string; membership_id: string } | undefined;
      if (body.replacesDesignationId) {
        const { rows: ps } = await tx.execute<{
          id: string;
          role: string;
          starts_on: string;
          ends_on: string | null;
          revoked_at: Date | null;
          person: string;
          membership_id: string;
          replaced: boolean;
        }>(sql`
          select d.id, d.role, d.starts_on::text as starts_on, d.ends_on::text as ends_on,
            d.revoked_at, pu.full_name as person, d.membership_id,
            exists (select 1 from contracts.contract_designations n
                    where n.replaces_designation_id = d.id) as replaced
          from contracts.contract_designations d
          join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
          join core.users pu on pu.id = m.user_id
          where d.id = ${body.replacesDesignationId} and d.contract_id = ${contractId}
          for update of d`);
        const prev = ps[0];
        if (!prev) invalid('replacesDesignationId', 'designação deste contrato não encontrada');
        else if (prev.role !== body.role)
          invalid('replacesDesignationId', 'a substituição deve ser na mesma função');
        else if (prev.revoked_at || prev.replaced)
          invalid('replacesDesignationId', 'esta designação já foi revogada ou substituída');
        else if (prev.ends_on && prev.ends_on < body.startsOn)
          invalid('replacesDesignationId', 'esta designação já estava encerrada no início da nova');
        else if (body.startsOn <= prev.starts_on)
          invalid('startsOn', 'o início deve ser posterior ao início da designação substituída');
        else if (prev.membership_id === body.membershipId)
          invalid('membershipId', 'o substituto deve ser outro servidor');
        else {
          await tx.execute(sql`
            update contracts.contract_designations
            set ends_on = ${dayBefore(body.startsOn)}, updated_by = ${tenant.userId}
            where id = ${prev.id}`);
          await this.audit.record(tx, tenant, {
            action: 'designation.ended',
            entityType: 'contract_designation',
            entityId: prev.id,
            before: { endsOn: prev.ends_on },
            after: { endsOn: dayBefore(body.startsOn) },
            reason: body.reason,
          });
          replaced = prev;
        }
      }

      const inserted = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.contract_designations
            (tenant_id, contract_id, membership_id, role, is_substitute, act_number,
             starts_on, ends_on, org_unit_id, designated_on, act_document_id,
             replaces_designation_id, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.membershipId}, ${body.role},
            ${body.isSubstitute}, ${body.actNumber ?? null}, ${body.startsOn},
            ${body.endsOn ?? null}, ${body.orgUnitId ?? null}, ${body.designatedOn ?? null},
            ${body.actDocumentId ?? null}, ${body.replacesDesignationId ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((error: unknown) => {
          if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
            throw new ProblemException(
              'conflict',
              'Este servidor já está designado nesta função para o contrato.',
            );
          }
          throw error;
        });
      const id = inserted.rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'designation.created',
        entityType: 'contract_designation',
        entityId: id,
        after: { contractId, ...body, reason: undefined },
        reason: body.reason,
      });
      const act = body.actNumber ? ` (ato ${body.actNumber})` : '';
      const roleLabel = DESIGNATION_ROLES[body.role].toLowerCase();
      if (replaced) {
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'designation_replaced',
          `${member.full_name} substitui ${replaced.person} como ${roleLabel} a partir de ${body.startsOn}${act}`,
          {
            designationId: id,
            replacedDesignationId: replaced.id,
            role: body.role,
            membershipId: body.membershipId,
            previousMembershipId: replaced.membership_id,
          },
          body.actDocumentId ?? null,
        );
      } else {
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'designation_added',
          `${member.full_name} designado ${roleLabel}${body.isSubstitute ? ' substituto' : ''}${act}`,
          { designationId: id, role: body.role, membershipId: body.membershipId },
          body.actDocumentId ?? null,
        );
      }

      // Aviso para o servidor designado, na mesma transação.
      if (member.user_id !== tenant.userId) {
        const role = DESIGNATION_ROLES[body.role].toLowerCase();
        await tx.execute(sql`
          insert into core.notifications (tenant_id, user_id, type, title, body, payload, channel)
          values (${tenant.tenantId}, ${member.user_id}, 'contratos.designacao',
            ${`Você foi designado ${role}${body.isSubstitute ? ' substituto' : ''} do contrato ${c.number}`},
            ${body.actNumber ? `Ato de designação: ${body.actNumber}.` : null},
            ${JSON.stringify({ href: `/contratos/${contractId}` })}::jsonb, 'in_app')`);
      }
      return { id };
    });
  }

  @Post('designations/:id/revoke')
  @RequirePermission('contracts:designation:manage')
  revoke(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(designationRevokeSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows } = await tx.execute<{
        revoked_at: Date | null;
        contract_id: string;
        role: keyof typeof DESIGNATION_ROLES;
        membership_id: string;
        person: string;
        organization_id: string;
        managing_unit_id: string | null;
      }>(sql`
        select d.revoked_at, d.contract_id, d.role, d.membership_id, pu.full_name as person,
          c.organization_id, c.managing_unit_id
        from contracts.contract_designations d
        join contracts.contracts c on c.id = d.contract_id
        join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
        join core.users pu on pu.id = m.user_id
        where d.id = ${id} and ${v.where}
        for update of d`);
      const d = rows[0];
      if (!d) throw new ProblemException('notFound', 'Designação não encontrada.');
      if (d.revoked_at) throw new ProblemException('invalidState', 'A designação já foi revogada.');
      await this.access.assertWriteScope(
        tx,
        tenant,
        'contracts:designation:manage',
        d.organization_id,
        d.managing_unit_id,
      );
      await tx.execute(sql`
        update contracts.contract_designations
        set revoked_at = now(), revoke_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'designation.revoked',
        entityType: 'contract_designation',
        entityId: id,
        before: { revoked: false },
        after: { revoked: true },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        d.contract_id,
        'designation_revoked',
        `Designação de ${d.person} (${DESIGNATION_ROLES[d.role].toLowerCase()}) revogada: ${body.reason}`,
        { designationId: id, role: d.role, membershipId: d.membership_id },
      );
      return { id };
    });
  }
}
