import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import {
  platformAuditQuerySchema,
  platformReasonSchema,
  platformTeamInviteSchema,
  platformTeamRoleSchema,
} from '@nexmind/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../identity-provider/identity-provisioner';
import { PlatformAuditService } from './platform-audit.service';
import { type PlatformClient, PlatformDb } from './platform-db.service';
import { PLATFORM_ROLE_LABEL, PLATFORM_ROLE_PERMISSIONS } from './platform-permissions';

const idSchema = z.uuid();

interface MemberRow {
  id: string;
  email: string;
  full_name: string;
  role: keyof typeof PLATFORM_ROLE_LABEL;
  is_active: boolean;
  deactivated_at: Date | null;
  created_at: Date;
}

const toMember = (r: MemberRow) => ({
  id: r.id,
  email: r.email,
  fullName: r.full_name,
  role: r.role,
  roleLabel: PLATFORM_ROLE_LABEL[r.role],
  isActive: r.is_active,
  deactivatedAt: r.deactivated_at?.toISOString() ?? null,
  createdAt: new Date(r.created_at).toISOString(),
});

/**
 * Equipe NexMind (fase 14): convite, papel e desativação, sempre com motivo e na trilha da
 * plataforma. A conta é criada no Keycloak com segundo fator obrigatório.
 */
@Platform()
@PlatformPermission('platform:team:manage')
@Controller({ path: 'platform/team', version: '1' })
export class PlatformTeamController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
    @Inject(IDENTITY_PROVISIONER) private readonly idp: IdentityProvisioner,
  ) {}

  @Get()
  async list() {
    const rows = await this.db.query<MemberRow>(
      `select id, email, full_name, role, is_active, deactivated_at, created_at
       from core.platform_users order by is_active desc, full_name`,
    );
    return {
      items: rows.map(toMember),
      roles: Object.entries(PLATFORM_ROLE_LABEL).map(([code, label]) => ({
        code,
        label,
        permissions: PLATFORM_ROLE_PERMISSIONS[code as keyof typeof PLATFORM_ROLE_LABEL],
      })),
    };
  }

  @Post()
  async invite(@Req() req: Request, @Body() raw: unknown) {
    const body = parseBody(platformTeamInviteSchema, raw);
    if (!this.idp.configured) {
      throw new ProblemException('unavailable', 'Conta de serviço do Keycloak não configurada.');
    }
    const [existing] = await this.db.query<{ id: string }>(
      'select id from core.platform_users where lower(email) = $1',
      [body.email],
    );
    if (existing) throw new ProblemException('conflict', 'Esta pessoa já está na equipe.');

    let subject = await this.idp.findByEmail(body.email);
    const created = !subject;
    if (!subject) subject = await this.idp.create({ email: body.email, fullName: body.fullName });
    await this.idp.requireMfa?.(subject);

    const member = await this.db.transaction(async (tx) => {
      const [row] = await tx.query<MemberRow>(
        `insert into core.platform_users (keycloak_subject, email, full_name, role, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $5)
         returning id, email, full_name, role, is_active, deactivated_at, created_at`,
        [subject, body.email, body.fullName, body.role, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        action: 'platform.team.invited',
        entityType: 'platform_users',
        entityId: row!.id,
        after: { email: body.email, fullName: body.fullName, role: body.role },
        reason: body.reason,
      });
      return row!;
    });
    if (created) await this.idp.sendActivation(subject, 'platform');
    return { ...toMember(member), activationSent: created };
  }

  @Post(':id/role')
  async changeRole(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformTeamRoleSchema, raw);
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (before.role === body.role) return toMember(before);
      if (before.role === 'platform_superadmin') await this.assertNotLastSuperadmin(tx, id);
      const [row] = await tx.query<MemberRow>(
        `update core.platform_users set role = $2, updated_by = $3 where id = $1
         returning id, email, full_name, role, is_active, deactivated_at, created_at`,
        [id, body.role, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        action: 'platform.team.role_changed',
        entityType: 'platform_users',
        entityId: id,
        before: { role: before.role },
        after: { role: body.role },
        reason: body.reason,
      });
      return toMember(row!);
    });
  }

  @Post(':id/deactivate')
  async deactivate(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformReasonSchema, raw);
    if (id === req.platformUser!.id) {
      throw new ProblemException('invalidState', 'Ninguém desativa a própria conta.');
    }
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (!before.is_active) throw new ProblemException('invalidState', 'Já está desativado.');
      if (before.role === 'platform_superadmin') await this.assertNotLastSuperadmin(tx, id);
      const [row] = await tx.query<MemberRow>(
        `update core.platform_users set is_active = false, deactivated_at = now(), updated_by = $2
         where id = $1
         returning id, email, full_name, role, is_active, deactivated_at, created_at`,
        [id, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        action: 'platform.team.deactivated',
        entityType: 'platform_users',
        entityId: id,
        reason: body.reason,
      });
      return toMember(row!);
    });
  }

  @Post(':id/reactivate')
  async reactivate(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformReasonSchema, raw);
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (before.is_active) throw new ProblemException('invalidState', 'Já está ativo.');
      const [row] = await tx.query<MemberRow>(
        `update core.platform_users set is_active = true, deactivated_at = null, updated_by = $2
         where id = $1
         returning id, email, full_name, role, is_active, deactivated_at, created_at`,
        [id, req.platformUser!.id],
      );
      await this.audit.record(tx, req, {
        action: 'platform.team.reactivated',
        entityType: 'platform_users',
        entityId: id,
        reason: body.reason,
      });
      return toMember(row!);
    });
  }

  private async lock(tx: PlatformClient, id: string): Promise<MemberRow> {
    const [row] = await tx.query<MemberRow>(
      `select id, email, full_name, role, is_active, deactivated_at, created_at
       from core.platform_users where id = $1 for update`,
      [id],
    );
    if (!row) throw new ProblemException('notFound');
    return row;
  }

  private async assertNotLastSuperadmin(tx: PlatformClient, id: string): Promise<void> {
    // Trava as linhas de superadmin ativos para duas mudanças simultâneas não zerarem o grupo.
    const others = await tx.query<{ id: string }>(
      `select id from core.platform_users
       where role = 'platform_superadmin' and is_active and id <> $1 for update`,
      [id],
    );
    if (others.length === 0) {
      throw new ProblemException(
        'invalidState',
        'A equipe precisa de pelo menos um superadministrador ativo.',
      );
    }
  }
}

/** Trilha da equipe NexMind: consulta e conferência da cadeia. */
@Platform()
@PlatformPermission('platform:audit:read')
@Controller({ path: 'platform/audit', version: '1' })
export class PlatformAuditController {
  constructor(private readonly db: PlatformDb) {}

  @Get()
  async list(@Req() req: Request) {
    const q = parseInput(platformAuditQuerySchema, req.query);
    const values: unknown[] = [];
    const where: string[] = [];
    if (q.tenantId) {
      values.push(q.tenantId);
      where.push(`a.tenant_id = $${values.length}`);
    }
    if (q.action) {
      values.push(`${q.action}%`);
      where.push(`a.action like $${values.length}`);
    }
    if (q.before) {
      values.push(q.before);
      where.push(`a.sequence < $${values.length}`);
    }
    values.push(q.limit + 1);
    const rows = await this.db.query<{
      sequence: string;
      occurred_at: Date;
      action: string;
      entity_type: string;
      entity_id: string | null;
      tenant_id: string | null;
      tenant_name: string | null;
      before_data: unknown;
      after_data: unknown;
      reason: string | null;
      member_email: string | null;
      member_name: string | null;
    }>(
      `select a.sequence::text, a.occurred_at, a.action, a.entity_type, a.entity_id, a.tenant_id,
              t.name as tenant_name, a.before_data, a.after_data, a.reason,
              u.email as member_email, u.full_name as member_name
       from core.platform_audit_logs a
       left join core.platform_users u on u.id = a.platform_user_id
       left join core.tenants t on t.id = a.tenant_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by a.sequence desc limit $${values.length}`,
      values,
    );
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((r) => ({
        sequence: Number(r.sequence),
        occurredAt: new Date(r.occurred_at).toISOString(),
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        tenant: r.tenant_id ? { id: r.tenant_id, name: r.tenant_name } : null,
        member: r.member_email ? { email: r.member_email, fullName: r.member_name } : null,
        before: r.before_data,
        after: r.after_data,
        reason: r.reason,
      })),
      nextCursor: rows.length > q.limit ? Number(page[page.length - 1]!.sequence) : null,
    };
  }

  @Get('verify')
  async verify() {
    const [row] = await this.db.query<{
      checked: string;
      broken_sequence: string | null;
      reason: string | null;
    }>('select * from core.verify_platform_audit_chain()');
    return {
      valid: row?.broken_sequence === null,
      checkedEvents: Number(row?.checked ?? 0),
      brokenSequence: row?.broken_sequence === null ? null : Number(row?.broken_sequence),
      reason: row?.reason ?? null,
    };
  }
}
