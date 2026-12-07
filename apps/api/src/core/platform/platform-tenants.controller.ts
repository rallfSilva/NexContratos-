import { Body, Controller, Inject, Logger, Param, Patch, Post, Req } from '@nestjs/common';
import {
  platformTenantCreateSchema,
  platformTenantStatusSchema,
  platformTenantUpdateSchema,
  TENANT_STATUS_TRANSITIONS,
  type TenantStatusCode,
} from '@nexmind/contracts';
import { createTenantStructure, type Database, sql, withTenantContext } from '@nexmind/database';
import { isValidCnpj } from '@nexmind/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { DB } from '../../infra/database/database.module';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../identity-provider/identity-provisioner';
import { PlatformAuditService } from './platform-audit.service';
import { type PlatformClient, PlatformDb } from './platform-db.service';

const idSchema = z.uuid();

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: TenantStatusCode;
  timezone: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  contracted_on: string | null;
  usage_started_on: string | null;
  ended_on: string | null;
  implementation_owner_id: string | null;
  notes: string | null;
  bootstrapped_at: Date | null;
}

const TENANT_COLUMNS = `id, slug, name, status, timezone, contact_name, contact_email, contact_phone,
  contracted_on::text, usage_started_on::text, ended_on::text, implementation_owner_id, notes,
  bootstrapped_at`;

/** Campos editáveis e a coluna correspondente. */
const UPDATABLE: Record<string, string> = {
  name: 'name',
  timezone: 'timezone',
  contactName: 'contact_name',
  contactEmail: 'contact_email',
  contactPhone: 'contact_phone',
  contractedOn: 'contracted_on',
  usageStartedOn: 'usage_started_on',
  implementationOwnerId: 'implementation_owner_id',
  notes: 'notes',
};

/**
 * Clientes no Painel NexMind (fase 14, entrega 1): provisionamento, dados comerciais e ciclo de
 * vida. O papel de plataforma grava o cliente, a assinatura e os módulos; a estrutura do órgão
 * (entidade principal, perfis, catálogos e o convite do administrador) é gravada com o papel da
 * aplicação, no contexto RLS do novo órgão, como o seed faz.
 */
@Platform()
@PlatformPermission('platform:tenants:manage')
@Controller({ path: 'platform/tenants', version: '1' })
export class PlatformTenantsController {
  private readonly logger = new Logger(PlatformTenantsController.name);

  constructor(
    private readonly platform: PlatformDb,
    private readonly audit: PlatformAuditService,
    @Inject(DB) private readonly db: Database,
    @Inject(IDENTITY_PROVISIONER) private readonly idp: IdentityProvisioner,
  ) {}

  @Post()
  async create(@Req() req: Request, @Body() raw: unknown) {
    const body = parseBody(platformTenantCreateSchema, raw);
    if (!isValidCnpj(body.organization.cnpj)) {
      throw new ProblemException('validation', 'CNPJ inválido.', {
        errors: [{ path: 'organization.cnpj', message: 'CNPJ inválido' }],
      });
    }

    // 1. Cliente, produto, assinatura e módulos do plano (papel de plataforma).
    const tenant = await this.platform.transaction(async (tx) => {
      const [plan] = await tx.query<{ id: string; is_active: boolean }>(
        'select id, is_active from core.plans where code = $1',
        [body.planCode],
      );
      if (!plan?.is_active) {
        throw new ProblemException('validation', 'Plano inexistente ou inativo.', {
          errors: [{ path: 'planCode', message: 'plano inexistente ou inativo' }],
        });
      }
      const [dupe] = await tx.query<{ id: string }>('select id from core.tenants where slug = $1', [
        body.slug,
      ]);
      if (dupe) throw new ProblemException('conflict', 'Já existe um cliente com este endereço.');

      const [row] = await tx.query<{ id: string }>(
        `insert into core.tenants (slug, name, billing_cnpj, sphere, status, timezone, status_reason,
           status_changed_at, contact_name, contact_email, contact_phone, contracted_on,
           implementation_owner_id, notes, created_by, updated_by)
         values ($1, $2, $3, $4, 'implementation', $5, 'Cadastro inicial', now(), $6, $7, $8, $9,
           $10, $11, $12, $12)
         returning id`,
        [
          body.slug,
          body.name,
          body.organization.cnpj,
          body.sphere,
          body.timezone,
          body.contactName ?? null,
          body.contactEmail ?? null,
          body.contactPhone ?? null,
          body.contractedOn ?? null,
          body.implementationOwnerId ?? null,
          body.notes ?? null,
          req.platformUser!.id,
        ],
      );
      const tenantId = row!.id;
      await tx.query(
        `insert into core.tenant_products (tenant_id, product_id, created_by)
         select $1, id, $2 from core.products where code = 'contracts'`,
        [tenantId, req.platformUser!.id],
      );
      await tx.query(
        `insert into core.subscriptions (tenant_id, plan_id, status, starts_on, ends_on, terms,
           status_reason, created_by, updated_by)
         select $1, p.id, 'trial', current_date,
                case when p.trial_days > 0 then current_date + p.trial_days end,
                core.plan_terms(p.id), 'Avaliação inicial', $3, $3
           from core.plans p where p.id = $2`,
        [tenantId, plan.id, req.platformUser!.id],
      );
      await tx.query(
        `insert into core.tenant_modules (tenant_id, product_module_id, source, created_by)
         select $1, product_module_id, 'plan', $3 from core.plan_modules where plan_id = $2`,
        [tenantId, plan.id, req.platformUser!.id],
      );
      return { id: tenantId };
    });

    // 2. Estrutura do órgão e convite do administrador inicial (papel da aplicação).
    let subject: string | null = null;
    let createdInIdp = false;
    try {
      if (this.idp.configured) {
        subject = await this.idp.findByEmail(body.admin.email);
        if (!subject) {
          subject = await this.idp.create({
            email: body.admin.email,
            fullName: body.admin.fullName,
          });
          createdInIdp = true;
        }
      }
      await withTenantContext(this.db, { tenantId: tenant.id }, async (tx) => {
        const roleIds = await createTenantStructure(tx, tenant.id);
        await tx.execute(sql`
          insert into core.organizations (tenant_id, name, legal_name, cnpj, kind, power, city, uf,
            email, phone, is_primary)
          values (${tenant.id}, ${body.organization.name}, ${body.organization.legalName},
            ${body.organization.cnpj}, ${body.organization.kind}, ${body.organization.power ?? null},
            ${body.organization.city ?? null}, ${body.organization.uf ?? null},
            ${body.organization.email ?? null}, ${body.organization.phone ?? null}, true)`);
        await tx.execute(sql`
          insert into core.tenant_settings (tenant_id, key, value) values
            (${tenant.id}, 'locale.timezone', ${JSON.stringify(body.timezone)}::jsonb),
            (${tenant.id}, 'security.mfa_required_for_all', 'false'::jsonb)`);
        const { rows: ids } = await tx.execute<{ user_id: string }>(
          sql`select * from core.invite_identity(${body.admin.email}, ${body.admin.fullName}, ${subject})`,
        );
        const { rows: m } = await tx.execute<{ id: string }>(sql`
          insert into core.memberships (tenant_id, user_id, job_title, status, valid_from, invited_at)
          values (${tenant.id}, ${ids[0]!.user_id}, 'Administrador do órgão', 'invited',
            current_date, now())
          returning id`);
        await tx.execute(sql`
          insert into core.user_roles (tenant_id, membership_id, role_id)
          values (${tenant.id}, ${m[0]!.id}, ${roleIds.get('tenant_admin')!})`);
      });
    } catch (err) {
      await this.undoProvisioning(tenant.id).catch((undoErr: unknown) =>
        this.logger.error({ err: undoErr, tenantId: tenant.id }, 'falha ao desfazer o cadastro'),
      );
      throw err;
    }

    // 3. Estrutura pronta: registra na trilha e libera o e-mail de ativação.
    await this.platform.transaction(async (tx) => {
      await tx.query(
        'update core.tenants set bootstrapped_at = now(), updated_by = $2 where id = $1',
        [tenant.id, req.platformUser!.id],
      );
      // O histórico é só de inserção: entra depois do passo que pode ser desfeito.
      await tx.query(
        `insert into core.subscription_events (tenant_id, subscription_id, kind, ends_on, details,
           reason, platform_user_id)
         select tenant_id, id, 'created', ends_on, jsonb_build_object('status', status,
           'planCode', terms->>'planCode'), 'Avaliação inicial', $2
           from core.subscriptions where tenant_id = $1`,
        [tenant.id, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        tenantId: tenant.id,
        action: 'platform.tenant.created',
        entityType: 'tenants',
        entityId: tenant.id,
        after: {
          slug: body.slug,
          name: body.name,
          sphere: body.sphere,
          planCode: body.planCode,
          organization: { cnpj: body.organization.cnpj, kind: body.organization.kind },
          adminEmail: body.admin.email,
        },
      });
    });
    if (subject && createdInIdp) await this.idp.sendActivation(subject, 'tenant');
    return {
      id: tenant.id,
      slug: body.slug,
      status: 'implementation',
      invitation: !this.idp.configured ? 'not_configured' : createdInIdp ? 'sent' : 'existing',
    };
  }

  @Patch(':id')
  async update(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformTenantUpdateSchema, raw);
    return this.platform.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      const sets: string[] = [];
      const values: unknown[] = [id];
      const changedBefore: Record<string, unknown> = {};
      const changedAfter: Record<string, unknown> = {};
      for (const [key, column] of Object.entries(UPDATABLE)) {
        const value = (body as Record<string, unknown>)[key];
        if (value === undefined) continue;
        const current = (before as unknown as Record<string, unknown>)[column];
        if (current === value) continue;
        values.push(value);
        sets.push(`${column} = $${values.length}`);
        changedBefore[key] = current;
        changedAfter[key] = value;
      }
      if (sets.length === 0) return this.toTenant(before);
      values.push(req.platformUser!.id);
      const [row] = await tx.query<TenantRow>(
        `update core.tenants set ${sets.join(', ')}, updated_by = $${values.length}
         where id = $1 returning ${TENANT_COLUMNS}`,
        values,
      );
      await this.audit.record(tx, req, {
        tenantId: id,
        action: 'platform.tenant.updated',
        entityType: 'tenants',
        entityId: id,
        before: changedBefore,
        after: changedAfter,
        reason: body.reason,
      });
      return this.toTenant(row!);
    });
  }

  /**
   * Muda a situação do cliente. Suspender ou encerrar exige `platform:tenants:suspend`; nada é
   * apagado. Sair da implantação exige a estrutura do órgão pronta.
   */
  @Post(':id/status')
  async changeStatus(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformTenantStatusSchema, raw);
    const restrictive = body.status === 'suspended' || body.status === 'terminated';
    if (restrictive && !req.platformUser!.permissions.includes('platform:tenants:suspend')) {
      throw new ProblemException('permissionDenied', undefined, {
        missing: ['platform:tenants:suspend'],
      });
    }
    return this.platform.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (!TENANT_STATUS_TRANSITIONS[before.status].includes(body.status)) {
        throw new ProblemException(
          'invalidState',
          `Não é possível passar de "${before.status}" para "${body.status}".`,
        );
      }
      if (before.status === 'implementation' && !before.bootstrapped_at) {
        throw new ProblemException(
          'invalidState',
          'A estrutura inicial do órgão ainda não foi criada.',
        );
      }
      const [row] = await tx.query<TenantRow>(
        `update core.tenants set status = $2, status_reason = $3, status_changed_at = now(),
           usage_started_on = case when $2 in ('trial', 'active') then coalesce(usage_started_on, current_date)
                                   else usage_started_on end,
           ended_on = case when $2 = 'terminated' then current_date else ended_on end,
           terminated_at = case when $2 = 'terminated' then now() else terminated_at end,
           updated_by = $4
         where id = $1 returning ${TENANT_COLUMNS}`,
        [id, body.status, body.reason, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        tenantId: id,
        action: 'platform.tenant.status_changed',
        entityType: 'tenants',
        entityId: id,
        before: { status: before.status },
        after: { status: body.status },
        reason: body.reason,
      });
      return this.toTenant(row!);
    });
  }

  private async lock(tx: PlatformClient, id: string): Promise<TenantRow> {
    const [row] = await tx.query<TenantRow>(
      `select ${TENANT_COLUMNS} from core.tenants where id = $1 for update`,
      [id],
    );
    if (!row) throw new ProblemException('notFound');
    return row;
  }

  /** Desfaz o passo 1 quando a estrutura do órgão falha (a transação do órgão já voltou). */
  private async undoProvisioning(tenantId: string): Promise<void> {
    await this.platform.transaction(async (tx) => {
      await tx.query('delete from core.tenant_modules where tenant_id = $1', [tenantId]);
      await tx.query('delete from core.subscriptions where tenant_id = $1', [tenantId]);
      await tx.query('delete from core.tenant_products where tenant_id = $1', [tenantId]);
      await tx.query(
        "delete from core.tenants where id = $1 and status = 'implementation' and bootstrapped_at is null",
        [tenantId],
      );
    });
  }

  private toTenant(r: TenantRow) {
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      status: r.status,
      timezone: r.timezone,
      contactName: r.contact_name,
      contactEmail: r.contact_email,
      contactPhone: r.contact_phone,
      contractedOn: r.contracted_on,
      usageStartedOn: r.usage_started_on,
      endedOn: r.ended_on,
      implementationOwnerId: r.implementation_owner_id,
      notes: r.notes,
      bootstrappedAt: r.bootstrapped_at?.toISOString() ?? null,
    };
  }
}
