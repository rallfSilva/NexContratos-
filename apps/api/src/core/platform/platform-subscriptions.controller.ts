import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import {
  platformAddonSchema,
  platformAmendmentSchema,
  platformInvoiceSchema,
  platformInvoiceUpdateSchema,
  platformLimitSchema,
  platformPlanChangeSchema,
  platformReasonSchema,
  platformSubscriptionCreateSchema,
  platformSubscriptionStatusSchema,
  platformSubscriptionUpdateSchema,
  SUBSCRIPTION_STATUS_TRANSITIONS,
  type SubscriptionStatusCode,
  TENANT_LIMIT_CODES,
} from '@nexmind/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { PlatformAuditService } from './platform-audit.service';
import { type PlatformClient, PlatformDb } from './platform-db.service';
import { canSeePrices } from './platform-plans.controller';

const idSchema = z.uuid();
const moduleCodeSchema = z.string().regex(/^[a-z]+\.[a-z_]+$/);
const limitCodeSchema = z.enum(TENANT_LIMIT_CODES);
const attentionQuerySchema = z.object({
  within: z.coerce.number().int().min(1).max(365).default(120),
});

/** Situações em que a assinatura é a corrente do cliente. */
const CURRENT = ['trial', 'active', 'irregular', 'suspended'];
/** Marcos de aviso de vigência (dias antes do fim). */
export const VIGENCIA_MILESTONES = [120, 90, 60, 30] as const;

interface SubscriptionRow {
  id: string;
  tenant_id: string;
  status: SubscriptionStatusCode;
  status_reason: string | null;
  plan_id: string;
  plan_code: string;
  plan_name: string;
  starts_on: string;
  ends_on: string | null;
  procurement_modality: string | null;
  process_number: string | null;
  contract_number: string | null;
  pncp_url: string | null;
  signed_on: string | null;
  contract_value_cents: number | null;
  monthly_value_cents: number | null;
  payment_term_days: number;
  notes: string | null;
  terms: Record<string, unknown>;
  days_left: number | null;
}

const SUBSCRIPTION_SELECT = `
  select s.id, s.tenant_id, s.status, s.status_reason, s.plan_id, p.code as plan_code,
         p.name as plan_name, s.starts_on::text, s.ends_on::text, s.procurement_modality,
         s.process_number, s.contract_number, s.pncp_url, s.signed_on::text,
         s.contract_value_cents::float8, s.monthly_value_cents::float8, s.payment_term_days,
         s.notes, s.terms, (s.ends_on - current_date) as days_left
  from core.subscriptions s join core.plans p on p.id = s.plan_id`;

const INVOICE_STATUS = `case when i.paid_on is not null then 'paid'
  when i.due_on < current_date then 'overdue' else 'issued' end`;

/** Aviso de vigência: o maior marco já alcançado, ou "vencida". */
export function vigenciaMilestone(daysLeft: number | null): number | 'expired' | null {
  if (daysLeft === null) return null;
  if (daysLeft < 0) return 'expired';
  const hit = [...VIGENCIA_MILESTONES].reverse().find((m) => daysLeft <= m);
  return hit ?? null;
}

/**
 * Assinaturas no Painel NexMind (fase 14, entrega 2). A venda é por contratação pública: a
 * assinatura espelha o contrato (ou ata) do órgão com a NexMind, os aditivos viram eventos e as
 * notas fiscais e pagamentos são registrados à mão. Nada aqui cobra nem suspende o órgão.
 */
@Platform()
@Controller({ path: 'platform', version: '1' })
export class PlatformSubscriptionsController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
  ) {}

  /** Vigências a vencer (120/90/60/30 dias), vencidas e notas em atraso. */
  @Get('subscriptions/attention')
  @PlatformPermission('platform:tenants:read')
  async attention(@Req() req: Request, @Query() rawQuery: unknown) {
    const { within } = parseInput(attentionQuerySchema, rawQuery);
    const prices = canSeePrices(req);
    const expiring = await this.db.query<{
      tenant_id: string;
      tenant_name: string;
      subscription_id: string;
      status: string;
      contract_number: string | null;
      ends_on: string;
      days_left: number;
    }>(
      `select t.id as tenant_id, t.name as tenant_name, s.id as subscription_id, s.status,
              s.contract_number, s.ends_on::text, (s.ends_on - current_date) as days_left
       from core.subscriptions s join core.tenants t on t.id = s.tenant_id
       where s.status = any($1::text[]) and s.ends_on is not null
         and s.ends_on - current_date <= $2 and t.status <> 'terminated'
       order by s.ends_on`,
      [CURRENT, within],
    );
    const overdue = await this.db.query<{
      tenant_id: string;
      tenant_name: string;
      invoice_id: string;
      invoice_number: string;
      competence: string;
      due_on: string;
      amount_cents: number;
      days_late: number;
    }>(
      `select t.id as tenant_id, t.name as tenant_name, i.id as invoice_id, i.invoice_number,
              i.competence::text, i.due_on::text, i.amount_cents::float8,
              (current_date - i.due_on) as days_late
       from core.subscription_invoices i join core.tenants t on t.id = i.tenant_id
       where i.paid_on is null and i.due_on < current_date
       order by i.due_on`,
    );
    return {
      expiring: expiring.map((r) => ({
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        subscriptionId: r.subscription_id,
        status: r.status,
        contractNumber: r.contract_number,
        endsOn: r.ends_on,
        daysLeft: r.days_left,
        milestone: vigenciaMilestone(r.days_left),
      })),
      overdueInvoices: overdue.map((r) => ({
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        invoiceId: r.invoice_id,
        invoiceNumber: r.invoice_number,
        competence: r.competence,
        dueOn: r.due_on,
        amountCents: prices ? r.amount_cents : null,
        daysLate: r.days_late,
      })),
    };
  }

  /** Assinatura corrente (ou a mais recente), histórico, notas, módulos adicionais e limites. */
  @Get('tenants/:id/subscription')
  @PlatformPermission('platform:tenants:read')
  async detail(@Req() req: Request, @Param('id') rawId: string) {
    const tenantId = parseInput(idSchema, rawId);
    const [tenant] = await this.db.query('select 1 from core.tenants where id = $1', [tenantId]);
    if (!tenant) throw new ProblemException('notFound');
    const prices = canSeePrices(req);
    const [current] = await this.db.query<SubscriptionRow>(
      `${SUBSCRIPTION_SELECT} where s.tenant_id = $1
       order by (s.status = any($2::text[])) desc, s.starts_on desc, s.created_at desc limit 1`,
      [tenantId, CURRENT],
    );
    const history = await this.db.query<{
      id: string;
      status: string;
      plan_code: string;
      starts_on: string;
      ends_on: string | null;
      contract_number: string | null;
    }>(
      `select s.id, s.status, p.code as plan_code, s.starts_on::text, s.ends_on::text, s.contract_number
       from core.subscriptions s join core.plans p on p.id = s.plan_id
       where s.tenant_id = $1 order by s.starts_on desc, s.created_at desc`,
      [tenantId],
    );
    const events = current
      ? await this.db.query<{
          id: string;
          kind: string;
          amendment_kind: string | null;
          term_number: string | null;
          effective_on: string | null;
          ends_on: string | null;
          contract_value_cents: number | null;
          monthly_value_cents: number | null;
          details: Record<string, unknown>;
          reason: string | null;
          author: string | null;
          created_at: Date;
        }>(
          `select e.id, e.kind, e.amendment_kind, e.term_number, e.effective_on::text, e.ends_on::text,
                  e.contract_value_cents::float8, e.monthly_value_cents::float8, e.details, e.reason,
                  u.full_name as author, e.created_at
           from core.subscription_events e left join core.platform_users u on u.id = e.platform_user_id
           where e.subscription_id = $1 order by e.created_at desc, e.id desc`,
          [current.id],
        )
      : [];
    const invoices = current
      ? await this.db.query<{
          id: string;
          invoice_number: string;
          competence: string;
          amount_cents: number;
          issued_on: string;
          due_on: string;
          commitment_number: string | null;
          paid_on: string | null;
          notes: string | null;
          status: string;
        }>(
          `select i.id, i.invoice_number, i.competence::text, i.amount_cents::float8, i.issued_on::text,
                  i.due_on::text, i.commitment_number, i.paid_on::text, i.notes, ${INVOICE_STATUS} as status
           from core.subscription_invoices i where i.subscription_id = $1
           order by i.competence desc, i.issued_on desc`,
          [current.id],
        )
      : [];
    const addons = await this.db.query<{
      code: string;
      name: string;
      enabled: boolean;
      valid_until: string | null;
    }>(
      `select pm.code, pm.name, tm.enabled, tm.valid_until::text
       from core.tenant_modules tm join core.product_modules pm on pm.id = tm.product_module_id
       where tm.tenant_id = $1 and tm.source = 'addon' order by pm.code`,
      [tenantId],
    );
    const limits = await this.db.query<{ limit_code: string; limit_value: number }>(
      'select limit_code, limit_value::float8 from core.tenant_limits where tenant_id = $1 order by limit_code',
      [tenantId],
    );
    const money = (v: number | null) => (prices ? v : null);
    return {
      pricesVisible: prices,
      current: current ? toSubscription(current, prices) : null,
      history: history.map((h) => ({
        id: h.id,
        status: h.status,
        planCode: h.plan_code,
        startsOn: h.starts_on,
        endsOn: h.ends_on,
        contractNumber: h.contract_number,
      })),
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        amendmentKind: e.amendment_kind,
        termNumber: e.term_number,
        effectiveOn: e.effective_on,
        endsOn: e.ends_on,
        contractValueCents: money(e.contract_value_cents),
        monthlyValueCents: money(e.monthly_value_cents),
        details: prices ? e.details : stripMoney(e.details),
        reason: e.reason,
        author: e.author,
        createdAt: e.created_at.toISOString(),
      })),
      invoices: invoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoice_number,
        competence: i.competence,
        amountCents: money(i.amount_cents),
        issuedOn: i.issued_on,
        dueOn: i.due_on,
        commitmentNumber: i.commitment_number,
        paidOn: i.paid_on,
        notes: i.notes,
        status: i.status,
      })),
      addons: addons.map((a) => ({
        code: a.code,
        name: a.name,
        enabled: a.enabled,
        validUntil: a.valid_until,
      })),
      limits: limits.map((l) => ({ code: l.limit_code, value: l.limit_value })),
    };
  }

  /**
   * Registra a contratação (pregão, dispensa, inexigibilidade ou adesão a ata). Encerra a
   * avaliação em curso; com um contrato vigente, o caminho é o aditivo ou a troca de plano.
   */
  @Post('tenants/:id/subscriptions')
  @PlatformPermission('platform:subscriptions:manage')
  async create(@Req() req: Request, @Param('id') rawId: string, @Body() raw: unknown) {
    const tenantId = parseInput(idSchema, rawId);
    const body = parseBody(platformSubscriptionCreateSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const [tenant] = await tx.query<{ status: string }>(
        'select status from core.tenants where id = $1 for update',
        [tenantId],
      );
      if (!tenant) throw new ProblemException('notFound');
      if (tenant.status === 'terminated') {
        throw new ProblemException('invalidState', 'O cliente está encerrado.');
      }
      const plan = await this.activePlan(tx, body.planCode);
      const [open] = await tx.query<{ id: string; status: string }>(
        `select id, status from core.subscriptions
         where tenant_id = $1 and status = any($2::text[]) for update`,
        [tenantId, CURRENT],
      );
      if (open && open.status !== 'trial') {
        throw new ProblemException(
          'invalidState',
          'Já há um contrato vigente. Registre um aditivo, troque o plano ou encerre o atual.',
        );
      }
      if (open) {
        await tx.query(
          `update core.subscriptions set status = 'ended', status_reason = $2, updated_by = $3
           where id = $1`,
          [open.id, 'Avaliação encerrada pela contratação', actor],
        );
        await this.event(tx, tenantId, open.id, actor, {
          kind: 'status_changed',
          details: { from: 'trial', to: 'ended' },
          reason: 'Avaliação encerrada pela contratação',
        });
      }
      const status = body.endsOn < today() ? 'irregular' : 'active';
      const [row] = await tx.query<{ id: string }>(
        `insert into core.subscriptions (tenant_id, plan_id, status, status_reason, starts_on, ends_on,
           procurement_modality, process_number, contract_number, pncp_url, signed_on,
           contract_value_cents, monthly_value_cents, payment_term_days, notes, terms,
           created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
           core.plan_terms($2), $16, $16)
         returning id`,
        [
          tenantId,
          plan.id,
          status,
          body.reason,
          body.startsOn,
          body.endsOn,
          body.procurementModality,
          body.processNumber,
          body.contractNumber,
          body.pncpUrl ?? null,
          body.signedOn,
          body.contractValueCents,
          body.monthlyValueCents ?? null,
          body.paymentTermDays,
          body.notes ?? null,
          actor,
        ],
      );
      const id = row!.id;
      await this.syncPlanModules(tx, tenantId, plan.id, actor);
      await this.event(tx, tenantId, id, actor, {
        kind: 'created',
        effectiveOn: body.startsOn,
        endsOn: body.endsOn,
        contractValueCents: body.contractValueCents,
        monthlyValueCents: body.monthlyValueCents ?? null,
        details: {
          planCode: body.planCode,
          procurementModality: body.procurementModality,
          processNumber: body.processNumber,
          contractNumber: body.contractNumber,
          status,
        },
        reason: body.reason,
      });
      const { reason, ...after } = body;
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.subscription.created',
        entityType: 'subscriptions',
        entityId: id,
        after,
        reason,
      });
      return this.load(tx, id, canSeePrices(req));
    });
  }

  @Patch('subscriptions/:sid')
  @PlatformPermission('platform:subscriptions:manage')
  async update(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformSubscriptionUpdateSchema, raw);
    const columns: Record<string, string> = {
      processNumber: 'process_number',
      contractNumber: 'contract_number',
      pncpUrl: 'pncp_url',
      paymentTermDays: 'payment_term_days',
      notes: 'notes',
    };
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      const sets: string[] = [];
      const values: unknown[] = [id];
      const changedBefore: Record<string, unknown> = {};
      const changedAfter: Record<string, unknown> = {};
      for (const [key, column] of Object.entries(columns)) {
        const value = (body as Record<string, unknown>)[key];
        const current = (before as unknown as Record<string, unknown>)[column];
        if (value === undefined || value === current) continue;
        values.push(value);
        sets.push(`${column} = $${values.length}`);
        changedBefore[key] = current;
        changedAfter[key] = value;
      }
      if (sets.length > 0) {
        values.push(req.platformUser!.id);
        await tx.query(
          `update core.subscriptions set ${sets.join(', ')}, updated_by = $${values.length}
           where id = $1`,
          values,
        );
        await this.audit.record(tx, req, {
          tenantId: before.tenant_id,
          action: 'platform.subscription.updated',
          entityType: 'subscriptions',
          entityId: id,
          before: changedBefore,
          after: changedAfter,
          reason: body.reason,
        });
      }
      return this.load(tx, id, canSeePrices(req));
    });
  }

  /** Termo aditivo: prorrogação, reajuste, acréscimo ou supressão. Nunca é automático. */
  @Post('subscriptions/:sid/amendments')
  @PlatformPermission('platform:subscriptions:manage')
  async amend(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformAmendmentSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.assertCurrent(before);
      if (before.status === 'trial') {
        throw new ProblemException(
          'invalidState',
          'A avaliação não tem contrato: registre a contratação.',
        );
      }
      if (body.endsOn && body.endsOn < before.starts_on) {
        throw new ProblemException('validation', 'A nova vigência termina antes do início.', {
          errors: [{ path: 'endsOn', message: 'fim antes do início' }],
        });
      }
      const endsOn = body.endsOn ?? before.ends_on;
      // Prorrogação que cobre o dia de hoje tira a assinatura de "em regularização".
      const reactivate =
        before.status === 'irregular' && endsOn !== null && endsOn >= today() && !!body.endsOn;
      await tx.query(
        `update core.subscriptions set
           ends_on = coalesce($2, ends_on),
           contract_value_cents = coalesce($3, contract_value_cents),
           monthly_value_cents = coalesce($4, monthly_value_cents),
           status = case when $5 then 'active' else status end,
           status_reason = case when $5 then $6 else status_reason end,
           updated_by = $7
         where id = $1`,
        [
          id,
          body.endsOn ?? null,
          body.contractValueCents ?? null,
          body.monthlyValueCents ?? null,
          reactivate,
          `Aditivo ${body.termNumber}`,
          actor,
        ],
      );
      await this.event(tx, before.tenant_id, id, actor, {
        kind: 'amendment',
        amendmentKind: body.amendmentKind,
        termNumber: body.termNumber,
        effectiveOn: body.signedOn,
        endsOn: body.endsOn ?? null,
        contractValueCents: body.contractValueCents ?? null,
        monthlyValueCents: body.monthlyValueCents ?? null,
        details: {
          previousEndsOn: before.ends_on,
          previousContractValueCents: before.contract_value_cents,
          previousMonthlyValueCents: before.monthly_value_cents,
          ...(reactivate ? { from: 'irregular', to: 'active' } : {}),
        },
        reason: body.reason,
      });
      const { reason, ...after } = body;
      await this.audit.record(tx, req, {
        tenantId: before.tenant_id,
        action: 'platform.subscription.amended',
        entityType: 'subscriptions',
        entityId: id,
        before: {
          endsOn: before.ends_on,
          contractValueCents: before.contract_value_cents,
          monthlyValueCents: before.monthly_value_cents,
          status: before.status,
        },
        after: { ...after, status: reactivate ? 'active' : before.status },
        reason,
      });
      return this.load(tx, id, canSeePrices(req));
    });
  }

  @Post('subscriptions/:sid/change-plan')
  @PlatformPermission('platform:subscriptions:manage')
  async changePlan(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformPlanChangeSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.assertCurrent(before);
      const plan = await this.activePlan(tx, body.planCode);
      if (plan.id === before.plan_id) {
        throw new ProblemException('invalidState', 'A assinatura já está neste plano.');
      }
      await tx.query(
        `update core.subscriptions set plan_id = $2, terms = core.plan_terms($2), updated_by = $3
         where id = $1`,
        [id, plan.id, actor],
      );
      await this.syncPlanModules(tx, before.tenant_id, plan.id, actor);
      await this.event(tx, before.tenant_id, id, actor, {
        kind: 'plan_changed',
        details: { from: before.plan_code, to: body.planCode },
        reason: body.reason,
      });
      await this.audit.record(tx, req, {
        tenantId: before.tenant_id,
        action: 'platform.subscription.plan_changed',
        entityType: 'subscriptions',
        entityId: id,
        before: { planCode: before.plan_code, terms: before.terms },
        after: { planCode: body.planCode },
        reason: body.reason,
      });
      return this.load(tx, id, canSeePrices(req));
    });
  }

  /** Aplica os termos atuais do plano (limites e módulos) a uma assinatura existente. */
  @Post('subscriptions/:sid/apply-terms')
  @PlatformPermission('platform:subscriptions:manage')
  async applyTerms(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformReasonSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.assertCurrent(before);
      const [row] = await tx.query<{ terms: Record<string, unknown> }>(
        `update core.subscriptions set terms = core.plan_terms(plan_id), updated_by = $2
         where id = $1 returning terms`,
        [id, actor],
      );
      await this.syncPlanModules(tx, before.tenant_id, before.plan_id, actor);
      await this.event(tx, before.tenant_id, id, actor, {
        kind: 'terms_applied',
        details: { before: before.terms, after: row!.terms },
        reason: body.reason,
      });
      await this.audit.record(tx, req, {
        tenantId: before.tenant_id,
        action: 'platform.subscription.terms_applied',
        entityType: 'subscriptions',
        entityId: id,
        before: before.terms,
        after: row!.terms,
        reason: body.reason,
      });
      return this.load(tx, id, canSeePrices(req));
    });
  }

  /**
   * Situação da assinatura. "Em regularização" é marcada à mão (ou pela rotina diária quando a
   * vigência acaba sem aditivo) e NÃO suspende o órgão: a situação do cliente é outra ação.
   */
  @Post('subscriptions/:sid/status')
  @PlatformPermission('platform:subscriptions:manage')
  async changeStatus(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformSubscriptionStatusSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (!SUBSCRIPTION_STATUS_TRANSITIONS[before.status].includes(body.status)) {
        throw new ProblemException(
          'invalidState',
          `Não é possível passar de "${before.status}" para "${body.status}".`,
        );
      }
      if (body.status === 'active' && before.ends_on !== null && before.ends_on < today()) {
        throw new ProblemException(
          'invalidState',
          'A vigência já terminou. Registre o aditivo de prorrogação.',
        );
      }
      await tx.query(
        `update core.subscriptions set status = $2, status_reason = $3, updated_by = $4,
           ends_on = case when $2 in ('cancelled', 'ended') and (ends_on is null or ends_on > current_date)
                          then greatest(starts_on, current_date) else ends_on end
         where id = $1`,
        [id, body.status, body.reason, actor],
      );
      await this.event(tx, before.tenant_id, id, actor, {
        kind: 'status_changed',
        details: { from: before.status, to: body.status },
        reason: body.reason,
      });
      await this.audit.record(tx, req, {
        tenantId: before.tenant_id,
        action: 'platform.subscription.status_changed',
        entityType: 'subscriptions',
        entityId: id,
        before: { status: before.status },
        after: { status: body.status },
        reason: body.reason,
      });
      return this.load(tx, id, canSeePrices(req));
    });
  }

  /** Nota fiscal emitida pela NexMind (registro manual; o vencimento segue o prazo da assinatura). */
  @Post('subscriptions/:sid/invoices')
  @PlatformPermission('platform:subscriptions:manage')
  async addInvoice(@Req() req: Request, @Param('sid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformInvoiceSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const sub = await this.lock(tx, id);
      if (body.paidOn && body.paidOn < body.issuedOn) {
        throw new ProblemException('validation', 'Pagamento antes da emissão.', {
          errors: [{ path: 'paidOn', message: 'pagamento antes da emissão' }],
        });
      }
      const [dupe] = await tx.query(
        'select 1 from core.subscription_invoices where subscription_id = $1 and invoice_number = $2',
        [id, body.invoiceNumber],
      );
      if (dupe) throw new ProblemException('conflict', 'Esta nota fiscal já foi registrada.');
      const [row] = await tx.query<{ id: string }>(
        `insert into core.subscription_invoices (tenant_id, subscription_id, invoice_number, competence,
           amount_cents, issued_on, due_on, commitment_number, paid_on, notes, created_by, updated_by)
         values ($1, $2, $3, date_trunc('month', $4::date)::date, $5, $6, $6::date + $7::int, $8, $9,
           $10, $11, $11)
         returning id`,
        [
          sub.tenant_id,
          id,
          body.invoiceNumber,
          body.competence,
          body.amountCents,
          body.issuedOn,
          sub.payment_term_days,
          body.commitmentNumber ?? null,
          body.paidOn ?? null,
          body.notes ?? null,
          actor,
        ],
      );
      await this.audit.record(tx, req, {
        tenantId: sub.tenant_id,
        action: 'platform.invoice.recorded',
        entityType: 'subscription_invoices',
        entityId: row!.id,
        after: body,
      });
      return { id: row!.id };
    });
  }

  /** Registra o pagamento informado (ou corrige empenho e observações). */
  @Patch('invoices/:iid')
  @PlatformPermission('platform:subscriptions:manage')
  async updateInvoice(@Req() req: Request, @Param('iid') rawId: string, @Body() raw: unknown) {
    const id = parseInput(idSchema, rawId);
    const body = parseBody(platformInvoiceUpdateSchema, raw);
    return this.db.transaction(async (tx) => {
      const [before] = await tx.query<{
        tenant_id: string;
        issued_on: string;
        commitment_number: string | null;
        paid_on: string | null;
        notes: string | null;
      }>(
        `select tenant_id, issued_on::text, commitment_number, paid_on::text, notes
         from core.subscription_invoices where id = $1 for update`,
        [id],
      );
      if (!before) throw new ProblemException('notFound');
      if (body.paidOn && body.paidOn < before.issued_on) {
        throw new ProblemException('validation', 'Pagamento antes da emissão.', {
          errors: [{ path: 'paidOn', message: 'pagamento antes da emissão' }],
        });
      }
      await tx.query(
        `update core.subscription_invoices set
           commitment_number = case when $2 then $3 else commitment_number end,
           paid_on = case when $4 then $5::date else paid_on end,
           notes = case when $6 then $7 else notes end,
           updated_by = $8
         where id = $1`,
        [
          id,
          body.commitmentNumber !== undefined,
          body.commitmentNumber ?? null,
          body.paidOn !== undefined,
          body.paidOn ?? null,
          body.notes !== undefined,
          body.notes ?? null,
          req.platformUser!.id,
        ],
      );
      const { reason, ...after } = body;
      await this.audit.record(tx, req, {
        tenantId: before.tenant_id,
        action: 'platform.invoice.updated',
        entityType: 'subscription_invoices',
        entityId: id,
        before: {
          commitmentNumber: before.commitment_number,
          paidOn: before.paid_on,
          notes: before.notes,
        },
        after,
        reason,
      });
      return { id };
    });
  }

  /** Módulo adicional fora do plano (`source = 'addon'`), com validade opcional. */
  @Put('tenants/:id/addons/:code')
  @PlatformPermission('platform:subscriptions:manage')
  async setAddon(
    @Req() req: Request,
    @Param('id') rawId: string,
    @Param('code') rawCode: string,
    @Body() raw: unknown,
  ) {
    const tenantId = parseInput(idSchema, rawId);
    const code = parseInput(moduleCodeSchema, rawCode);
    const body = parseBody(platformAddonSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const [mod] = await tx.query<{ id: string }>(
        'select id from core.product_modules where code = $1',
        [code],
      );
      if (!mod) throw new ProblemException('notFound');
      const [tenant] = await tx.query('select 1 from core.tenants where id = $1', [tenantId]);
      if (!tenant) throw new ProblemException('notFound');
      const [before] = await tx.query<{
        source: string;
        enabled: boolean;
        valid_until: string | null;
      }>(
        `select source, enabled, valid_until::text from core.tenant_modules
         where tenant_id = $1 and product_module_id = $2 for update`,
        [tenantId, mod.id],
      );
      if (before && before.source !== 'addon') {
        throw new ProblemException(
          'invalidState',
          'Este módulo já vem do plano (ou de avaliação) e não é adicional.',
        );
      }
      if (body.validUntil && body.validUntil < today()) {
        throw new ProblemException('validation', 'A validade já passou.', {
          errors: [{ path: 'validUntil', message: 'validade no passado' }],
        });
      }
      await tx.query(
        `insert into core.tenant_modules (tenant_id, product_module_id, source, enabled, valid_until,
           created_by, updated_by)
         values ($1, $2, 'addon', $3, $4, $5, $5)
         on conflict (tenant_id, product_module_id)
         do update set enabled = excluded.enabled, valid_until = excluded.valid_until,
           updated_by = excluded.updated_by`,
        [tenantId, mod.id, body.enabled, body.validUntil ?? null, actor],
      );
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.addon.updated',
        entityType: 'tenant_modules',
        entityId: code,
        before: before ? { enabled: before.enabled, validUntil: before.valid_until } : null,
        after: { enabled: body.enabled, validUntil: body.validUntil ?? null },
        reason: body.reason,
      });
      return { code, enabled: body.enabled, validUntil: body.validUntil ?? null };
    });
  }

  /** Limite acima (ou abaixo) do plano. Valor nulo remove a exceção. */
  @Put('tenants/:id/limits/:code')
  @PlatformPermission('platform:subscriptions:manage')
  async setLimit(
    @Req() req: Request,
    @Param('id') rawId: string,
    @Param('code') rawCode: string,
    @Body() raw: unknown,
  ) {
    const tenantId = parseInput(idSchema, rawId);
    const code = parseInput(limitCodeSchema, rawCode);
    const body = parseBody(platformLimitSchema, raw);
    const actor = req.platformUser!.id;
    return this.db.transaction(async (tx) => {
      const [tenant] = await tx.query('select 1 from core.tenants where id = $1', [tenantId]);
      if (!tenant) throw new ProblemException('notFound');
      const [before] = await tx.query<{ limit_value: number }>(
        `select limit_value::float8 from core.tenant_limits
         where tenant_id = $1 and limit_code = $2 for update`,
        [tenantId, code],
      );
      if (body.value === null) {
        await tx.query('delete from core.tenant_limits where tenant_id = $1 and limit_code = $2', [
          tenantId,
          code,
        ]);
      } else {
        await tx.query(
          `insert into core.tenant_limits (tenant_id, limit_code, limit_value, created_by, updated_by)
           values ($1, $2, $3, $4, $4)
           on conflict (tenant_id, limit_code)
           do update set limit_value = excluded.limit_value, updated_by = excluded.updated_by`,
          [tenantId, code, body.value, actor],
        );
      }
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.limit.updated',
        entityType: 'tenant_limits',
        entityId: code,
        before: before ? { value: before.limit_value } : null,
        after: { value: body.value },
        reason: body.reason,
      });
      return { code, value: body.value };
    });
  }

  private async activePlan(tx: PlatformClient, code: string) {
    const [plan] = await tx.query<{ id: string; is_active: boolean }>(
      'select id, is_active from core.plans where code = $1',
      [code],
    );
    if (!plan?.is_active) {
      throw new ProblemException('validation', 'Plano inexistente ou inativo.', {
        errors: [{ path: 'planCode', message: 'plano inexistente ou inativo' }],
      });
    }
    return plan;
  }

  private assertCurrent(sub: SubscriptionRow) {
    if (!CURRENT.includes(sub.status)) {
      throw new ProblemException('invalidState', 'A assinatura não está em vigor.');
    }
  }

  private async lock(tx: PlatformClient, id: string): Promise<SubscriptionRow> {
    await tx.query('select 1 from core.subscriptions where id = $1 for update', [id]);
    const [row] = await tx.query<SubscriptionRow>(`${SUBSCRIPTION_SELECT} where s.id = $1`, [id]);
    if (!row) throw new ProblemException('notFound');
    return row;
  }

  private async load(tx: PlatformClient, id: string, prices: boolean) {
    const [row] = await tx.query<SubscriptionRow>(`${SUBSCRIPTION_SELECT} where s.id = $1`, [id]);
    return toSubscription(row!, prices);
  }

  /**
   * Módulos do plano no cliente: tira os que saíram do plano e inclui os novos. Um adicional que
   * passa a fazer parte do plano vira módulo do plano; um módulo do plano desligado continua
   * desligado.
   */
  private async syncPlanModules(
    tx: PlatformClient,
    tenantId: string,
    planId: string,
    actor: string,
  ) {
    await tx.query(
      `delete from core.tenant_modules
       where tenant_id = $1 and source = 'plan'
         and product_module_id not in (select product_module_id from core.plan_modules where plan_id = $2)`,
      [tenantId, planId],
    );
    await tx.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source, created_by, updated_by)
       select $1, product_module_id, 'plan', $3, $3 from core.plan_modules where plan_id = $2
       on conflict (tenant_id, product_module_id)
       do update set source = 'plan', valid_until = null, enabled = true, updated_by = excluded.updated_by
       where core.tenant_modules.source <> 'plan'`,
      [tenantId, planId, actor],
    );
  }

  private async event(
    tx: PlatformClient,
    tenantId: string,
    subscriptionId: string,
    actor: string,
    e: {
      kind: string;
      amendmentKind?: string | null;
      termNumber?: string | null;
      effectiveOn?: string | null;
      endsOn?: string | null;
      contractValueCents?: number | null;
      monthlyValueCents?: number | null;
      details?: Record<string, unknown>;
      reason?: string | null;
    },
  ) {
    await tx.query(
      `insert into core.subscription_events (tenant_id, subscription_id, kind, amendment_kind,
         term_number, effective_on, ends_on, contract_value_cents, monthly_value_cents, details,
         reason, platform_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
      [
        tenantId,
        subscriptionId,
        e.kind,
        e.amendmentKind ?? null,
        e.termNumber ?? null,
        e.effectiveOn ?? null,
        e.endsOn ?? null,
        e.contractValueCents ?? null,
        e.monthlyValueCents ?? null,
        JSON.stringify(e.details ?? {}),
        e.reason ?? null,
        actor,
      ],
    );
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function stripMoney(details: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(details).filter(([k]) => !/Cents$/.test(k)));
}

function toSubscription(r: SubscriptionRow, prices: boolean) {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    status: r.status,
    statusReason: r.status_reason,
    plan: { code: r.plan_code, name: r.plan_name },
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    daysLeft: r.days_left,
    milestone: CURRENT.includes(r.status) ? vigenciaMilestone(r.days_left) : null,
    procurementModality: r.procurement_modality,
    processNumber: r.process_number,
    contractNumber: r.contract_number,
    pncpUrl: r.pncp_url,
    signedOn: r.signed_on,
    contractValueCents: prices ? r.contract_value_cents : null,
    monthlyValueCents: prices ? r.monthly_value_cents : null,
    paymentTermDays: r.payment_term_days,
    notes: r.notes,
    terms: prices ? r.terms : stripMoney(r.terms),
  };
}
