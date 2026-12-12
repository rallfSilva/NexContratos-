import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type PortalAccount,
  type PortalAccountActionResult,
  type PortalAccountActivity,
  type PortalAccountDetail,
  type PortalAccountStatus,
  type PortalGrant,
  type PortalGrantState,
  type PortalProfile,
  portalAccountActionSchema,
  portalAccountListQuerySchema,
  portalGrantInputSchema,
  portalGrantUpdateSchema,
  portalInviteSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../../../core/identity-provider/identity-provisioner';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { PORTAL_MODULE } from './portal.guard';
import { PortalNotifier } from './portal-notify';

interface AccountRow extends Record<string, unknown> {
  id: string;
  supplier_id: string;
  supplier_name: string;
  contact_id: string;
  contact_kind: string;
  full_name: string;
  email: string;
  keycloak_subject: string;
  status: PortalAccountStatus;
  status_reason: string | null;
  invited_at: Date;
  activated_at: Date | null;
  last_access_at: Date | null;
  active_grants: number;
}

interface GrantRow extends Record<string, unknown> {
  id: string;
  account_id: string;
  account_name: string;
  account_email: string;
  account_status: PortalAccountStatus;
  contract_id: string;
  contract_number: string;
  profile: PortalProfile;
  valid_from: string;
  valid_until: string | null;
  reason: string;
  granted_by: string | null;
  granted_at: Date;
  revoked_at: Date | null;
  revoke_reason: string | null;
  state: PortalGrantState;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

const ACCOUNT_SELECT = sql`
  select a.id, a.supplier_id, s.name as supplier_name, a.contact_id, sc.kind as contact_kind,
    a.full_name, a.email, a.keycloak_subject, a.status, a.status_reason, a.invited_at,
    a.activated_at, a.last_access_at,
    (select count(*)::int from contracts.portal_contract_grants g
      where g.account_id = a.id and g.revoked_at is null
        and (g.valid_until is null or g.valid_until >= current_date)) as active_grants
  from contracts.portal_accounts a
  join contracts.suppliers s on s.tenant_id = a.tenant_id and s.id = a.supplier_id
  join contracts.supplier_contacts sc on sc.tenant_id = a.tenant_id and sc.id = a.contact_id`;

const GRANT_SELECT = sql`
  select g.id, g.account_id, a.full_name as account_name, a.email as account_email,
    a.status as account_status, g.contract_id, c.number as contract_number, g.profile,
    g.valid_from::text as valid_from, g.valid_until::text as valid_until, g.reason,
    u.full_name as granted_by, g.granted_at, g.revoked_at, g.revoke_reason,
    case
      when g.revoked_at is not null then 'revogada'
      when g.valid_until is not null and g.valid_until < current_date then 'vencida'
      when g.valid_from > current_date then 'futura'
      else 'vigente'
    end as state
  from contracts.portal_contract_grants g
  join contracts.portal_accounts a on a.tenant_id = g.tenant_id and a.id = g.account_id
  join contracts.contracts c on c.tenant_id = g.tenant_id and c.id = g.contract_id
  left join core.users u on u.id = g.granted_by`;

const toAccount = (r: AccountRow): PortalAccount => ({
  id: r.id,
  supplierId: r.supplier_id,
  supplierName: r.supplier_name,
  contactId: r.contact_id,
  contactKind: r.contact_kind,
  fullName: r.full_name,
  email: r.email,
  status: r.status,
  statusReason: r.status_reason,
  invitedAt: new Date(r.invited_at).toISOString(),
  activatedAt: iso(r.activated_at),
  lastAccessAt: iso(r.last_access_at),
  activeGrants: r.active_grants,
});

const toGrant = (r: GrantRow): PortalGrant => ({
  id: r.id,
  accountId: r.account_id,
  accountName: r.account_name,
  accountEmail: r.account_email,
  accountStatus: r.account_status,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  profile: r.profile,
  validFrom: r.valid_from,
  validUntil: r.valid_until,
  reason: r.reason,
  grantedBy: r.granted_by,
  grantedAt: new Date(r.granted_at).toISOString(),
  revokedAt: iso(r.revoked_at),
  revokeReason: r.revoke_reason,
  state: r.state,
});

const GRANT_CONSTRAINTS = {
  portal_contract_grants_active_key: {
    message: 'esta conta já tem acesso ativo a este contrato; altere a concessão existente',
    conflict: true,
  },
  portal_contract_grants_supplier: {
    field: 'accountId',
    message: 'a conta é de outro fornecedor ou foi revogada',
  },
  portal_contract_grants_revoked_final: { message: 'concessão revogada não pode ser alterada' },
};

/**
 * Gestão interna dos acessos da contratada ao portal (fase 13, entrega 1): convite a partir do
 * contato do fornecedor, concessão por contrato, perfil, suspensão e revogação. Tudo auditado.
 */
@ApiTags('Portal do Contratado (gestão interna)')
@Controller({ version: '1' })
@RequireModule(PORTAL_MODULE)
export class PortalAdminController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly contractAccess: ContractAccess,
    @Inject(IDENTITY_PROVISIONER) private readonly idp: IdentityProvisioner,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('portal-accounts')
  @RequirePermission('contracts:portal:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PortalAccount[] }> {
    const q = parseQuery(portalAccountListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<AccountRow>(sql`
        ${ACCOUNT_SELECT}
        where (${q.fornecedor ?? null}::uuid is null or a.supplier_id = ${q.fornecedor ?? null})
          and (${q.situacao ?? null}::text is null or a.status = ${q.situacao ?? null})
        order by s.name, a.full_name
        limit ${q.limit}`);
      return { items: rows.map(toAccount) };
    });
  }

  @Get('portal-accounts/:id')
  @RequirePermission('contracts:portal:read')
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalAccountDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const account = await this.findAccount(tx, id);
      const { rows } = await tx.execute<GrantRow>(sql`
        ${GRANT_SELECT} where g.account_id = ${id} order by g.granted_at desc`);
      const { rows: logs } = await tx.execute<{
        occurred_at: Date;
        event: PortalAccountActivity['event'];
        details: { route?: string; resource?: string } | null;
      }>(sql`
        select occurred_at, event, details from core.access_logs
        where portal_account_id = ${id} and tenant_id = core.current_tenant_id()
        order by occurred_at desc limit 50`);
      const activity: PortalAccountActivity[] = logs.map((l) => ({
        at: new Date(l.occurred_at).toISOString(),
        event: l.event,
        detail: l.details
          ? [l.details.route, l.details.resource].filter(Boolean).join(' · ') || null
          : null,
      }));
      return { ...toAccount(account), grants: rows.map(toGrant), activity };
    });
  }

  /**
   * Convida o contato do fornecedor. Sem conta de serviço do Keycloak, recusa com 503: o convite
   * não é registrado como enviado.
   */
  @Post('portal-accounts')
  @RequirePermission('contracts:portal:manage')
  invite(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<{ account: PortalAccount; activationSent: boolean }> {
    const body = parseBody(portalInviteSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: cs } = await tx.execute<{
        id: string;
        supplier_id: string;
        name: string;
        email: string | null;
      }>(sql`
        select sc.id, sc.supplier_id, sc.name, sc.email
        from contracts.supplier_contacts sc
        join contracts.suppliers s on s.tenant_id = sc.tenant_id and s.id = sc.supplier_id
        where sc.id = ${body.contactId} and sc.deleted_at is null and s.deleted_at is null`);
      const contact = cs[0];
      if (!contact) throw new ProblemException('notFound', 'Contato não encontrado.');
      const email = contact.email?.trim().toLowerCase();
      if (!email) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'contactId', message: 'o contato precisa ter e-mail para o convite' }],
        });
      }
      const { rows: live } = await tx.execute(sql`
        select 1 from contracts.portal_accounts
        where contact_id = ${contact.id} and status <> 'revoked'`);
      if (live[0]) {
        throw new ProblemException('conflict', 'Este contato já tem conta no portal.');
      }
      if (!this.idp.configured) {
        throw new ProblemException(
          'unavailable',
          'A conta de serviço do Keycloak não está configurada; o convite não pode ser enviado.',
        );
      }

      let subject = await this.idp.findByEmail(email);
      const created = !subject;
      if (!subject) subject = await this.idp.create({ email, fullName: contact.name });

      // Servidor do órgão não representa a contratada no mesmo órgão (conflito de interesse).
      const { rows: member } = await tx.execute(sql`
        select 1 from core.users u join core.memberships m on m.user_id = u.id
        where u.keycloak_subject = ${subject} and m.status in ('active', 'invited')`);
      if (member[0]) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [
            {
              field: 'contactId',
              message: 'este e-mail é de um servidor do órgão; use outro contato',
            },
          ],
        });
      }
      const { rows: sameSub } = await tx.execute(sql`
        select 1 from contracts.portal_accounts
        where keycloak_subject = ${subject} and status <> 'revoked'`);
      if (sameSub[0]) {
        throw new ProblemException(
          'conflict',
          'Esta pessoa já tem conta no portal deste órgão, por outro contato.',
        );
      }

      await this.idp.addRealmRoles?.(subject, ['external', 'mfa-required']);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.portal_accounts
          (tenant_id, supplier_id, contact_id, email, full_name, keycloak_subject,
           created_by, updated_by)
        values (${tenant.tenantId}, ${contact.supplier_id}, ${contact.id}, ${email},
          ${contact.name}, ${subject}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'portal_account.invited',
        entityType: 'portal_account',
        entityId: id,
        after: { supplierId: contact.supplier_id, contactId: contact.id, email },
      });
      // Conta nova recebe o e-mail para confirmar o endereço, definir a senha e o segundo fator.
      // Quem já tem conta no provedor (ex.: contratada de outro órgão) entra com a que tem.
      if (created) await this.idp.sendActivation(subject, 'portal');
      return { account: toAccount(await this.findAccount(tx, id)), activationSent: created };
    });
  }

  @Post('portal-accounts/:id/resend-invite')
  @RequirePermission('contracts:portal:manage')
  resend(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ activationSent: true }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.findAccount(tx, id);
      if (a.status !== 'invited') {
        throw new ProblemException('invalidState', 'Só se reenvia o convite de conta não ativada.');
      }
      if (!this.idp.configured) {
        throw new ProblemException(
          'unavailable',
          'A conta de serviço do Keycloak não está configurada; o convite não pode ser enviado.',
        );
      }
      await this.idp.sendActivation(a.keycloak_subject, 'portal');
      await this.audit.record(tx, tenant, {
        action: 'portal_account.invite_resent',
        entityType: 'portal_account',
        entityId: id,
      });
      return { activationSent: true };
    });
  }

  @Post('portal-accounts/:id/suspend')
  @RequirePermission('contracts:portal:manage')
  suspend(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PortalAccountActionResult> {
    return this.changeStatus(tenant, id, raw, 'suspended');
  }

  @Post('portal-accounts/:id/reactivate')
  @RequirePermission('contracts:portal:manage')
  reactivate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PortalAccountActionResult> {
    return this.changeStatus(tenant, id, raw, 'active');
  }

  /** Revoga a conta e todas as concessões dela. A conta revogada não volta: convide de novo. */
  @Post('portal-accounts/:id/revoke')
  @RequirePermission('contracts:portal:manage')
  revoke(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PortalAccountActionResult> {
    return this.changeStatus(tenant, id, raw, 'revoked');
  }

  @Get('contracts/:id/portal-grants')
  @RequirePermission('contracts:portal:read')
  grants(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<{ items: PortalGrant[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.contractAccess.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<GrantRow>(sql`
        ${GRANT_SELECT} where g.contract_id = ${contractId}
        order by (g.revoked_at is null) desc, g.granted_at desc`);
      return { items: rows.map(toGrant) };
    });
  }

  @Post('contracts/:id/portal-grants')
  @RequirePermission('contracts:portal:manage')
  grant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<PortalGrant> {
    const body = parseBody(portalGrantInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.contractAccess.lockForWrite(
        tx,
        tenant,
        contractId,
        'contracts:portal:manage',
      );
      if (['draft', 'cancelled'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Contrato em rascunho ou cancelado não recebe acesso da contratada.',
        );
      }
      const account = await this.findAccount(tx, body.accountId);
      if (account.status === 'revoked') {
        throw new ProblemException('invalidState', 'Conta revogada não recebe acesso.');
      }
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.portal_contract_grants
            (tenant_id, account_id, contract_id, profile, valid_from, valid_until, reason,
             granted_by, created_by, updated_by)
          values (${tenant.tenantId}, ${body.accountId}, ${contractId}, ${body.profile},
            coalesce(${body.validFrom ?? null}::date, current_date), ${body.validUntil ?? null},
            ${body.reason}, ${tenant.userId}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        mapConstraint(error, GRANT_CONSTRAINTS);
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_grant.created',
        entityType: 'portal_grant',
        entityId: id,
        after: {
          accountId: body.accountId,
          contractId,
          profile: body.profile,
          validUntil: body.validUntil ?? null,
        },
        reason: body.reason,
      });
      const granted = await this.findGrant(tx, id);
      await this.notifier.toContractor(tx, tenant, {
        contractId,
        accountIds: [body.accountId],
        category: 'acesso',
        title: `Você recebeu acesso ao contrato ${granted.contractNumber} no portal`,
        href: `/contratos/${contractId}`,
        key: `acesso:${id}:concedido`,
      });
      return granted;
    });
  }

  @Patch('portal-grants/:id')
  @RequirePermission('contracts:portal:manage')
  updateGrant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PortalGrant> {
    const body = parseBody(portalGrantUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.lockGrant(tx, tenant, id);
      try {
        await tx.execute(sql`
          update contracts.portal_contract_grants
          set profile = coalesce(${body.profile ?? null}, profile),
              valid_until = case when ${body.validUntil !== undefined}
                then ${body.validUntil ?? null}::date else valid_until end,
              updated_by = ${tenant.userId}
          where id = ${id}`);
      } catch (error) {
        mapConstraint(error, {
          ...GRANT_CONSTRAINTS,
          portal_contract_grants_period_check: {
            field: 'validUntil',
            message: 'a validade não pode terminar antes do início',
          },
        });
      }
      const after = await this.findGrant(tx, id);
      await this.audit.record(tx, tenant, {
        action: 'portal_grant.updated',
        entityType: 'portal_grant',
        entityId: id,
        before: { profile: before.profile, validUntil: before.validUntil },
        after: { profile: after.profile, validUntil: after.validUntil },
        reason: body.reason,
      });
      return after;
    });
  }

  @Post('portal-grants/:id/revoke')
  @RequirePermission('contracts:portal:manage')
  revokeGrant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PortalGrant> {
    const body = parseBody(portalAccountActionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.lockGrant(tx, tenant, id);
      await tx.execute(sql`
        update contracts.portal_contract_grants
        set revoked_at = now(), revoked_by = ${tenant.userId}, revoke_reason = ${body.reason},
            updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'portal_grant.revoked',
        entityType: 'portal_grant',
        entityId: id,
        reason: body.reason,
      });
      const revoked = await this.findGrant(tx, id);
      await this.notifier.toContractor(tx, tenant, {
        contractId: revoked.contractId,
        accountIds: [revoked.accountId],
        category: 'acesso',
        title: `Seu acesso ao contrato ${revoked.contractNumber} no portal foi encerrado`,
        href: '/contratos',
        key: `acesso:${id}:revogado`,
      });
      return revoked;
    });
  }

  private async changeStatus(
    tenant: TenantRequestContext,
    id: string,
    raw: unknown,
    target: 'suspended' | 'active' | 'revoked',
  ): Promise<PortalAccountActionResult> {
    const body = parseBody(portalAccountActionSchema, raw);
    const result = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ status: PortalAccountStatus; keycloak_subject: string }>(
        sql`select status, keycloak_subject from contracts.portal_accounts
            where id = ${id} for update`,
      );
      const current = rows[0];
      if (!current) throw new ProblemException('notFound', 'Conta não encontrada.');
      const allowed: Record<typeof target, PortalAccountStatus[]> = {
        suspended: ['invited', 'active'],
        active: ['suspended'],
        revoked: ['invited', 'active', 'suspended'],
      };
      if (!allowed[target].includes(current.status)) {
        throw new ProblemException(
          'invalidState',
          target === 'active'
            ? 'Só se reativa conta suspensa.'
            : 'A conta já está revogada ou nessa situação.',
        );
      }
      await tx.execute(sql`
        update contracts.portal_accounts
        set status = ${target}, status_reason = ${body.reason},
            suspended_at = case when ${target} = 'suspended' then now() else suspended_at end,
            revoked_at = case when ${target} = 'revoked' then now() else revoked_at end,
            updated_by = ${tenant.userId}
        where id = ${id}`);
      if (target === 'revoked') {
        await tx.execute(sql`
          update contracts.portal_contract_grants
          set revoked_at = now(), revoked_by = ${tenant.userId}, revoke_reason = ${body.reason},
              updated_by = ${tenant.userId}
          where account_id = ${id} and revoked_at is null`);
      }
      const action = { suspended: 'suspended', active: 'reactivated', revoked: 'revoked' }[target];
      await this.audit.record(tx, tenant, {
        action: `portal_account.${action}`,
        entityType: 'portal_account',
        entityId: id,
        before: { status: current.status },
        after: { status: target },
        reason: body.reason,
      });
      return {
        account: toAccount(await this.findAccount(tx, id)),
        subject: current.keycloak_subject,
      };
    });
    // A API já barra a conta na próxima requisição; encerrar as sessões no Keycloak tira também
    // o token de atualização. Falha aqui não desfaz a suspensão.
    let sessionsEnded = false;
    if (target !== 'active' && this.idp.configured && this.idp.endSessions) {
      sessionsEnded = await this.idp
        .endSessions(result.subject)
        .then(() => true)
        .catch(() => false);
    }
    return { account: result.account, sessionsEnded };
  }

  private async findAccount(tx: Transaction, id: string): Promise<AccountRow> {
    const { rows } = await tx.execute<AccountRow>(sql`${ACCOUNT_SELECT} where a.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Conta não encontrada.');
    return rows[0];
  }

  private async findGrant(tx: Transaction, id: string): Promise<PortalGrant> {
    const { rows } = await tx.execute<GrantRow>(sql`${GRANT_SELECT} where g.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Concessão não encontrada.');
    return toGrant(rows[0]);
  }

  /** Concessão para alteração: o contrato precisa estar no alcance de escrita de quem altera. */
  private async lockGrant(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<PortalGrant> {
    const { rows } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.portal_contract_grants where id = ${id} for update`);
    if (!rows[0]) throw new ProblemException('notFound', 'Concessão não encontrada.');
    await this.contractAccess.lockForWrite(
      tx,
      tenant,
      rows[0].contract_id,
      'contracts:portal:manage',
    );
    const grant = await this.findGrant(tx, id);
    if (grant.revokedAt) {
      throw new ProblemException('invalidState', 'Concessão revogada não pode ser alterada.');
    }
    return grant;
  }
}
