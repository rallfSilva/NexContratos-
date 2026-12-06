import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  CADASTRAL_FIELDS,
  INSTRUMENT_KINDS,
  contractAsOfQuerySchema,
  instrumentCancelSchema,
  instrumentCreateSchema,
  instrumentFormalizeSchema,
  instrumentPublicationSchema,
  instrumentUpdateSchema,
  termCorrectionSchema,
  valueReversalSchema,
  type CadastralField,
  type ChangeTrack,
  type ContractAsOf,
  type ContractChangeLimits,
  type ContractTermHistory,
  type InstrumentDetail,
  type InstrumentKind,
  type InstrumentPreview,
  type InstrumentStatus,
  type InstrumentSummary,
  type LimitState,
  type TermEntry,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { br, brl } from '../finance/shared';
import { dbConstraint } from '../inspection/shared';
import { iso, recordHistory } from '../inspection/record-history';
import { CHANGE_SELECT, type ChangeRow, toChangeSummary } from './changes.controller';
import {
  CHANGE_FORMALIZE,
  CHANGE_LIMIT_OVERRIDE,
  CHANGE_READ,
  TRACK_PERMISSION,
  changeGuard,
} from './shared';

/** Permissão de quem prepara cada tipo de instrumento. */
export const KIND_PERMISSION: Record<InstrumentKind, string> = {
  termo_aditivo: TRACK_PERMISSION.aditivo,
  registro: TRACK_PERMISSION.registro,
  apostila: TRACK_PERMISSION.apostilamento,
};

export const instrumentLabel = (kind: InstrumentKind, number: number) =>
  kind === 'termo_aditivo'
    ? `${number}º termo aditivo`
    : kind === 'apostila'
      ? `${number}ª apostila`
      : `registro ${number}`;

interface InstrumentRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  supplier_id: string;
  kind: InstrumentKind;
  number: number;
  status: InstrumentStatus;
  summary: string | null;
  legal_basis: string | null;
  effects_start_on: string;
  signed_on: string | null;
  publication_required: boolean;
  published_on: string | null;
  publication_reference: string | null;
  signed_document_id: string | null;
  publication_document_id: string | null;
  status_reason: string | null;
  formalized_at: Date | null;
  formalized_by_name: string | null;
  change_count: number;
}

const INSTRUMENT_SELECT = sql`
  select i.id, i.contract_id, c.number as contract_number, c.supplier_id, i.kind, i.number, i.status, i.summary,
    i.legal_basis, i.effects_start_on::text as effects_start_on, i.signed_on::text as signed_on,
    i.publication_required, i.published_on::text as published_on, i.publication_reference,
    i.signed_document_id, i.publication_document_id, i.status_reason, i.formalized_at,
    uf.full_name as formalized_by_name,
    (select count(*)::int from contracts.contract_changes ch
     where ch.tenant_id = i.tenant_id and ch.instrument_id = i.id) as change_count
  from contracts.contract_instruments i
  join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
  left join core.users uf on uf.id = i.formalized_by`;

const toInstrument = (r: InstrumentRow): InstrumentSummary => ({
  id: r.id,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  kind: r.kind,
  number: r.number,
  label: instrumentLabel(r.kind, r.number),
  status: r.status,
  summary: r.summary,
  effectsStartOn: r.effects_start_on,
  signedOn: r.signed_on,
  publicationRequired: r.publication_required,
  publishedOn: r.published_on,
  publicationReference: r.publication_reference,
  awaitingPublication:
    r.status === 'formalizado' && r.publication_required && r.published_on === null,
  formalizedAt: iso(r.formalized_at),
  changeCount: r.change_count,
});

interface LimitsRow extends Record<string, unknown> {
  legal_regime: string;
  initial_updated_value: string;
  additions: string;
  suppressions: string;
  additions_pct: string | null;
  suppressions_pct: string | null;
  standard_additions_limit: string | null;
  standard_suppressions_limit: string | null;
  renovation_additions_limit: string | null;
  renovation_suppressions_limit: string | null;
}

const toLimitState = (l: LimitsRow): LimitState => ({
  initialUpdatedValue: l.initial_updated_value,
  additions: l.additions,
  suppressions: l.suppressions,
  additionsPct: l.additions_pct,
  suppressionsPct: l.suppressions_pct,
});

const pct = (v: string | null) => (v === null ? '-' : `${Number(v).toFixed(2).replace('.', ',')}%`);

/**
 * Instrumentos que formalizam os pedidos deferidos (fase 07, entrega 3): termo aditivo, apostila
 * e registro sem instrumento (prorrogação automática por escopo, art. 111). A formalização grava,
 * numa única transação do banco, vigência, itens, valores e diferenças retroativas. Antes dela, a
 * simulação mostra o efeito e os limites (art. 125): passar do limite exige análise fundamentada
 * e permissão própria, nunca é aprovado sozinho.
 */
@ApiTags('Alterações contratuais')
@Controller({ version: '1' })
@RequireModule('contracts.amendments')
export class ContractInstrumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('contracts/:id/instruments')
  @RequirePermission(CHANGE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<{ items: InstrumentSummary[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<InstrumentRow>(sql`
        ${INSTRUMENT_SELECT}
        where i.contract_id = ${contractId}
        order by i.kind, i.number`);
      return { items: rows.map(toInstrument) };
    });
  }

  @Get('instruments/:id')
  @RequirePermission(CHANGE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InstrumentDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  @Post('contracts/:id/instruments')
  @RequirePermission(CHANGE_READ)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(instrumentCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const permission = KIND_PERMISSION[body.kind];
      await this.require(tx, tenant, permission);
      const contract = await this.access.lockForWrite(tx, tenant, contractId, permission);
      if (!['active', 'suspended'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Só contrato vigente ou suspenso recebe instrumento de alteração.',
        );
      }
      const { rows } = await changeGuard(
        tx.execute<{ id: string; number: number }>(sql`
          insert into contracts.contract_instruments
            (tenant_id, contract_id, kind, summary, legal_basis, effects_start_on,
             publication_required, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.kind}, ${body.summary ?? null},
            ${body.legalBasis ?? null}, ${body.effectsStartOn},
            ${body.kind === 'registro' ? false : body.publicationRequired},
            ${tenant.userId}, ${tenant.userId})
          returning id, number`),
      );
      const inst = rows[0]!;
      await this.linkChanges(tx, tenant, contractId, inst.id, body.kind, body.changeIds);
      await this.audit.record(tx, tenant, {
        action: 'contract_instrument.created',
        entityType: 'contract_instrument',
        entityId: inst.id,
        after: { contractId, ...body },
      });
      return { id: inst.id, warnings: [] };
    });
  }

  @Patch('instruments/:id')
  @RequirePermission(CHANGE_READ)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(instrumentUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const inst = await this.lockInstrument(tx, tenant, id, (k) => KIND_PERMISSION[k]);
      if (inst.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'O instrumento já foi formalizado ou cancelado.',
        );
      }
      if (body.signedDocumentId) {
        await this.assertDocument(tx, inst.contract_id, body.signedDocumentId, 'signedDocumentId');
      }
      const sets = [
        body.summary !== undefined ? sql`summary = ${body.summary}` : null,
        body.legalBasis !== undefined ? sql`legal_basis = ${body.legalBasis}` : null,
        body.signedOn !== undefined ? sql`signed_on = ${body.signedOn}` : null,
        body.effectsStartOn !== undefined ? sql`effects_start_on = ${body.effectsStartOn}` : null,
        body.publicationRequired !== undefined && inst.kind !== 'registro'
          ? sql`publication_required = ${body.publicationRequired}`
          : null,
        body.signedDocumentId !== undefined
          ? sql`signed_document_id = ${body.signedDocumentId}`
          : null,
      ].filter((x) => x !== null);
      if (sets.length > 0) {
        await changeGuard(
          tx.execute(sql`
            update contracts.contract_instruments
            set ${sql.join(sets, sql`, `)}, updated_by = ${tenant.userId}
            where id = ${id}`),
        );
      }
      if (body.changeIds) {
        await tx.execute(sql`
          update contracts.contract_changes set instrument_id = null, updated_by = ${tenant.userId}
          where instrument_id = ${id}`);
        await this.linkChanges(tx, tenant, inst.contract_id, id, inst.kind, body.changeIds);
      }
      await this.audit.record(tx, tenant, {
        action: 'contract_instrument.updated',
        entityType: 'contract_instrument',
        entityId: id,
        after: body,
      });
      return { id, warnings: [] };
    });
  }

  /**
   * Formaliza o instrumento assinado. Confere os limites pela simulação: acima do limite, só com
   * análise fundamentada e a permissão `contracts:change:limit_override`.
   */
  @Post('instruments/:id/formalize')
  @RequirePermission(CHANGE_FORMALIZE)
  formalize(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(instrumentFormalizeSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const inst = await this.lockInstrument(tx, tenant, id, () => CHANGE_FORMALIZE);
      if (inst.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'O instrumento já foi formalizado ou cancelado.',
        );
      }
      if (!inst.signed_on || (inst.kind !== 'registro' && !inst.signed_document_id)) {
        throw new ProblemException(
          'validation',
          'Informe a data de assinatura e anexe o documento assinado antes de formalizar.',
          {
            errors: [
              {
                field: inst.signed_on ? 'signedDocumentId' : 'signedOn',
                message: 'obrigatório para formalizar',
              },
            ],
          },
        );
      }
      const preview = await this.preview(tx, inst);
      if (!preview.ok) {
        throw new ProblemException('validation', preview.error ?? 'Formalização recusada.', {
          errors: [{ field: 'changeIds', message: preview.error ?? 'recusada pelo banco' }],
        });
      }
      const changes = await this.linkedChanges(tx, id);
      if (preview.limitExceeded) {
        if (!body.limitOverrideReason) {
          throw new ProblemException(
            'validation',
            `${preview.messages.join(' ')} Registre a análise fundamentada para formalizar.`,
            { errors: [{ field: 'limitOverrideReason', message: preview.messages.join(' ') }] },
          );
        }
        await this.require(tx, tenant, CHANGE_LIMIT_OVERRIDE);
        await changeGuard(
          tx.execute(sql`
            update contracts.contract_changes
            set limit_override_reason = ${body.limitOverrideReason},
              limit_override_by = ${tenant.userId}, updated_by = ${tenant.userId}
            where instrument_id = ${id}`),
        );
      }
      for (const ch of changes) {
        if (ch.decided_by) {
          await this.sod.assertDifferentUsers(
            tx,
            'change_decide_vs_formalize',
            tenant.userId,
            ch.decided_by,
          );
        }
      }
      const { rows } = await tx
        .execute<{ r: Record<string, unknown> }>(
          sql`select contracts.formalize_instrument(${id}::uuid) as r`,
        )
        .catch((error: unknown) => this.refusal(error));
      const result = rows[0]!.r;
      const label = instrumentLabel(inst.kind, inst.number);
      await this.audit.record(tx, tenant, {
        action: 'contract_instrument.formalized',
        entityType: 'contract_instrument',
        entityId: id,
        before: { status: 'rascunho' },
        after: { status: 'formalizado', ...result },
        reason: body.limitOverrideReason,
      });
      await this.timeline.record(
        tx,
        tenant,
        inst.contract_id,
        'instrument_formalized',
        `${label[0]!.toUpperCase()}${label.slice(1)} formalizado (efeitos a partir de ${br(inst.effects_start_on)})`,
        { instrumentId: id, ...result },
        inst.signed_document_id,
      );
      if (preview.termEntries.length > 0 && preview.after) {
        await this.timeline.record(
          tx,
          tenant,
          inst.contract_id,
          'term_changed',
          `Vigência alterada de ${br(preview.before.endsOn)} para ${br(preview.after.endsOn)} (${label})`,
          { instrumentId: id },
        );
      }
      for (const e of preview.cadastralEntries) {
        if (e.field !== 'razao_social' && e.field !== 'nome_fantasia') continue;
        await this.audit.record(tx, tenant, {
          action: 'supplier.renamed_by_instrument',
          entityType: 'supplier',
          entityId: inst.supplier_id,
          before: { [e.field]: e.before },
          after: { [e.field]: e.after, instrumentId: id },
        });
        await this.timeline.record(
          tx,
          tenant,
          inst.contract_id,
          'note',
          `${CADASTRAL_FIELDS[e.field]} alterada de "${e.before ?? '—'}" para "${e.after}" (${label})`,
          { instrumentId: id, field: e.field },
        );
      }
      if (preview.itemEntries.some((e) => e.kind === 'preco')) {
        await this.timeline.record(
          tx,
          tenant,
          inst.contract_id,
          'price_changed',
          `Preços unitários alterados (${label})`,
          { instrumentId: id },
        );
      }
      const warnings = [...preview.messages.filter((m) => !m.includes('limite'))];
      if (inst.publication_required) {
        warnings.push(
          'Registre a publicação: a eficácia do instrumento depende dela (art. 94 da Lei 14.133/2021).',
        );
      }
      return { id, warnings };
    });
  }

  @Post('instruments/:id/publication')
  @RequirePermission(CHANGE_FORMALIZE)
  publication(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(instrumentPublicationSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const inst = await this.lockInstrument(tx, tenant, id, () => CHANGE_FORMALIZE);
      if (inst.status !== 'formalizado') {
        throw new ProblemException('invalidState', 'Só instrumento formalizado é publicado.');
      }
      if (inst.signed_on && body.publishedOn < inst.signed_on) {
        fieldError('publishedOn', 'a publicação não pode ser anterior à assinatura');
      }
      if (body.publicationDocumentId) {
        await this.assertDocument(
          tx,
          inst.contract_id,
          body.publicationDocumentId,
          'publicationDocumentId',
        );
      }
      await changeGuard(
        tx.execute(sql`
          update contracts.contract_instruments
          set published_on = ${body.publishedOn},
            publication_reference = ${body.publicationReference},
            publication_document_id = ${body.publicationDocumentId ?? null},
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      const label = instrumentLabel(inst.kind, inst.number);
      await this.audit.record(tx, tenant, {
        action: 'contract_instrument.published',
        entityType: 'contract_instrument',
        entityId: id,
        after: body,
      });
      await this.timeline.record(
        tx,
        tenant,
        inst.contract_id,
        'instrument_published',
        `Publicação do ${label} registrada em ${br(body.publishedOn)}`,
        { instrumentId: id, reference: body.publicationReference },
        body.publicationDocumentId ?? null,
      );
      return { id, warnings: [] };
    });
  }

  @Post('instruments/:id/cancel')
  @RequirePermission(CHANGE_READ)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(instrumentCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const inst = await this.lockInstrument(tx, tenant, id, (k) => KIND_PERMISSION[k]);
      if (inst.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'Instrumento formalizado não é cancelado; registre a correção dos lançamentos.',
        );
      }
      await tx.execute(sql`
        update contracts.contract_changes set instrument_id = null, updated_by = ${tenant.userId}
        where instrument_id = ${id}`);
      await changeGuard(
        tx.execute(sql`
          update contracts.contract_instruments
          set status = 'cancelado', status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'contract_instrument.cancelled',
        entityType: 'contract_instrument',
        entityId: id,
        reason: body.reason,
      });
      return { id, warnings: [] };
    });
  }

  // ---------------------------------------------------------------------------------------
  // Vigência, limites, situação numa data e correções

  @Get('contracts/:id/terms')
  @RequirePermission(CHANGE_READ)
  terms(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<ContractTermHistory> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows: t } = await tx.execute<{
        original_starts_on: string;
        original_ends_on: string;
        current_ends_on: string;
        changes: number;
        validity_regime: string | null;
        legal_regime: string | null;
      }>(sql`
        select v.original_starts_on::text, v.original_ends_on::text, v.current_ends_on::text,
          v.changes, c.validity_regime, c.legal_regime
        from contracts.contract_terms v
        join contracts.contracts c on c.tenant_id = v.tenant_id and c.id = v.contract_id
        where v.contract_id = ${contractId}`);
      const { rows } = await tx.execute<{
        id: string;
        kind: TermEntry['kind'];
        starts_on: string | null;
        ends_on: string;
        effective_on: string;
        instrument_id: string | null;
        instrument_kind: InstrumentKind | null;
        instrument_number: number | null;
        reason: string | null;
        created_at: Date;
        created_by: string | null;
      }>(sql`
        select e.id, e.kind, e.starts_on::text, e.ends_on::text, e.effective_on::text,
          e.instrument_id, i.kind as instrument_kind, i.number as instrument_number, e.reason,
          e.created_at, u.full_name as created_by
        from contracts.contract_term_entries e
        left join contracts.contract_instruments i
          on i.tenant_id = e.tenant_id and i.id = e.instrument_id
        left join core.users u on u.id = e.created_by
        where e.contract_id = ${contractId}
        order by e.created_at, e.id`);
      const v = t[0]!;
      return {
        originalStartsOn: v.original_starts_on,
        originalEndsOn: v.original_ends_on,
        currentEndsOn: v.current_ends_on,
        changes: v.changes,
        entries: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          startsOn: r.starts_on,
          endsOn: r.ends_on,
          effectiveOn: r.effective_on,
          instrument:
            r.instrument_id && r.instrument_kind && r.instrument_number !== null
              ? {
                  id: r.instrument_id,
                  label: instrumentLabel(r.instrument_kind, r.instrument_number),
                }
              : null,
          reason: r.reason,
          createdAt: iso(r.created_at)!,
          createdBy: r.created_by,
        })),
        warnings: this.termWarnings(
          v.validity_regime,
          v.legal_regime,
          v.original_starts_on,
          v.current_ends_on,
        ),
      };
    });
  }

  @Get('contracts/:id/change-limits')
  @RequirePermission(CHANGE_READ)
  limits(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<ContractChangeLimits> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      await this.require(tx, tenant, 'contracts:contract:value_read');
      const l = await this.limitsOf(tx, contractId);
      return {
        ...toLimitState(l),
        legalRegime: l.legal_regime,
        standardAdditionsLimit: l.standard_additions_limit,
        standardSuppressionsLimit: l.standard_suppressions_limit,
        renovationAdditionsLimit: l.renovation_additions_limit,
        renovationSuppressionsLimit: l.renovation_suppressions_limit,
      };
    });
  }

  /** Vigência, valor e itens (quantidade e preço) do contrato numa data, pelos livros. */
  @Get('contracts/:id/as-of')
  @RequirePermission(CHANGE_READ)
  asOf(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Query() raw: unknown,
  ): Promise<ContractAsOf> {
    const q = parseQuery(contractAsOfQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      await this.require(tx, tenant, 'contracts:contract:value_read');
      const { rows: c } = await tx.execute<{ ends_on: string | null; current_value: string }>(sql`
        select
          (select e.ends_on::text from contracts.contract_term_entries e
           where e.contract_id = ${contractId} and e.effective_on <= ${q.date}::date
           order by e.effective_on desc, e.created_at desc, e.id desc limit 1) as ends_on,
          coalesce((select sum(e.amount) from contracts.contract_value_entries e
           where e.contract_id = ${contractId} and e.effective_on <= ${q.date}::date), 0)
            ::numeric(18, 2)::text as current_value`);
      const { rows: items } = await tx.execute<{
        id: string;
        description: string;
        unit: string;
        quantity: string;
        unit_price: string;
      }>(sql`
        select ci.id, ci.description, ci.unit,
          coalesce(sum(e.quantity_delta), 0)::numeric(18, 4)::text as quantity,
          contracts.item_price_on(ci.tenant_id, ci.id, ${q.date}::date)::numeric(18, 4)::text
            as unit_price
        from contracts.contract_items ci
        join contracts.contract_item_entries e
          on e.tenant_id = ci.tenant_id and e.contract_item_id = ci.id
          and e.effective_on <= ${q.date}::date
        where ci.contract_id = ${contractId}
        group by ci.tenant_id, ci.id, ci.position, ci.description, ci.unit
        order by ci.position`);
      return {
        date: q.date,
        endsOn: c[0]!.ends_on,
        currentValue: c[0]!.current_value,
        items: items.map((i) => ({
          id: i.id,
          description: i.description,
          unit: i.unit,
          quantity: i.quantity,
          unitPrice: i.unit_price,
        })),
      };
    });
  }

  /** Corrige o último lançamento de vigência registrado com erro (lançamento novo, com motivo). */
  @Post('contracts/:id/terms/corrections')
  @RequirePermission(CHANGE_FORMALIZE)
  correctTerm(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(termCorrectionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForWrite(tx, tenant, contractId, CHANGE_FORMALIZE);
      const { rows: last } = await tx.execute<{
        id: string;
        ends_on: string;
        kind: string;
        effective_on: string;
      }>(sql`
        select id, ends_on::text as ends_on, kind, effective_on::text as effective_on
        from contracts.contract_term_entries
        where contract_id = ${contractId} order by created_at desc, id desc limit 1`);
      const latest = last[0];
      if (!latest || latest.kind === 'original') {
        throw new ProblemException(
          'invalidState',
          'Não há lançamento de alteração de vigência a corrigir; a vigência original muda pelo cadastro do contrato.',
        );
      }
      if (latest.ends_on === body.endsOn) fieldError('endsOn', 'é a mesma data já registrada');
      const { rows } = await changeGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.contract_term_entries
            (tenant_id, contract_id, kind, ends_on, effective_on, corrects_entry_id, reason,
             created_by)
          values (${tenant.tenantId}, ${contractId}, 'correcao', ${body.endsOn},
            -- Nunca antes do lançamento corrigido (senão ele continuaria valendo nas consultas
            -- por data, por exemplo quando o termo produz efeitos no dia seguinte).
            greatest((now() at time zone 'America/Sao_Paulo')::date, ${latest.effective_on}::date),
            ${latest.id}, ${body.reason},
            ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'contract_term.corrected',
        entityType: 'contract',
        entityId: contractId,
        before: { endsOn: latest.ends_on },
        after: { endsOn: body.endsOn },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        'ledger_corrected',
        `Correção da vigência: de ${br(latest.ends_on)} para ${br(body.endsOn)}`,
        { termEntryId: rows[0]!.id },
      );
      return { id: rows[0]!.id, warnings: [] };
    });
  }

  /** Estorna um lançamento do livro de valores feito por engano (o original não é estornado). */
  @Post('contracts/:id/value-entries/reversals')
  @RequirePermission(CHANGE_FORMALIZE)
  reverseValue(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; warnings: string[] }> {
    const body = parseBody(valueReversalSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForWrite(tx, tenant, contractId, CHANGE_FORMALIZE);
      const { rows: e } = await tx.execute<{ amount: string; kind: string }>(sql`
        select amount::text as amount, kind from contracts.contract_value_entries
        where id = ${body.entryId} and contract_id = ${contractId}`);
      if (!e[0]) fieldError('entryId', 'lançamento deste contrato não encontrado');
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.contract_value_entries
            (tenant_id, contract_id, kind, amount, effective_on, description, reverses_entry_id,
             created_by)
          values (${tenant.tenantId}, ${contractId}, 'estorno', 0,
            (now() at time zone 'America/Sao_Paulo')::date, ${body.reason}, ${body.entryId},
            ${tenant.userId})
          returning id`,
        )
        .catch((error: unknown) => {
          const c = dbConstraint(error);
          if (c === 'contract_value_entries_reversal') {
            fieldError('entryId', 'o valor original e os estornos não são estornados');
          }
          if (c?.includes('reverses')) fieldError('entryId', 'este lançamento já foi estornado');
          throw error;
        });
      await this.audit.record(tx, tenant, {
        action: 'contract_value_entry.reversed',
        entityType: 'contract',
        entityId: contractId,
        after: { entryId: body.entryId, amount: e[0].amount },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        'ledger_corrected',
        `Estorno de lançamento de valor (${brl(e[0].amount)})`,
        { valueEntryId: rows[0]!.id },
      );
      return { id: rows[0]!.id, warnings: [] };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async require(tx: Transaction, tenant: TenantRequestContext, permission: string) {
    const perms = await this.access.permissions(tx, tenant);
    if (!perms.has(permission)) {
      throw new ProblemException('permissionDenied', undefined, { permission });
    }
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<InstrumentRow>(sql`
      ${INSTRUMENT_SELECT}
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Instrumento não encontrado.');
    return rows[0];
  }

  private async lockInstrument(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permissionFor: (kind: InstrumentKind) => string,
  ) {
    const before = await this.loadVisible(tx, tenant, id);
    const permission = permissionFor(before.kind);
    await this.require(tx, tenant, permission);
    await this.access.lockForWrite(tx, tenant, before.contract_id, permission);
    await tx.execute(sql`select 1 from contracts.contract_instruments where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async assertDocument(tx: Transaction, contractId: string, id: string, field: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.contract_documents
      where id = ${id} and contract_id = ${contractId} and status = 'current' and deleted_at is null`);
    if (!rows[0]) fieldError(field, 'documento vigente deste contrato não encontrado');
  }

  /** Liga os pedidos deferidos do mesmo contrato, com o instrumento previsto igual. */
  private async linkChanges(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    instrumentId: string,
    kind: InstrumentKind,
    changeIds: string[],
  ) {
    for (const changeId of new Set(changeIds)) {
      const { rows } = await tx.execute<{
        status: string;
        planned_instrument: string;
        instrument_id: string | null;
        number: number;
        year: number;
      }>(sql`
        select status, planned_instrument, instrument_id, number, year
        from contracts.contract_changes
        where id = ${changeId} and contract_id = ${contractId} for update`);
      const ch = rows[0];
      if (!ch) fieldError('changeIds', 'pedido de alteração deste contrato não encontrado');
      const ref = `${ch.number}/${ch.year}`;
      if (!['deferida', 'deferida_parcialmente'].includes(ch.status)) {
        fieldError('changeIds', `o pedido ${ref} não está deferido`);
      }
      if (ch.instrument_id && ch.instrument_id !== instrumentId) {
        fieldError('changeIds', `o pedido ${ref} já está em outro instrumento`);
      }
      if (ch.planned_instrument !== kind) {
        fieldError(
          'changeIds',
          `o pedido ${ref} prevê ${INSTRUMENT_KINDS[ch.planned_instrument as InstrumentKind].toLowerCase()}`,
        );
      }
      await changeGuard(
        tx.execute(sql`
          update contracts.contract_changes
          set instrument_id = ${instrumentId}, updated_by = ${tenant.userId}
          where id = ${changeId}`),
      );
    }
  }

  private async linkedChanges(tx: Transaction, instrumentId: string) {
    const { rows } = await tx.execute<{
      id: string;
      track: ChangeTrack;
      limit_scope: string;
      decided_by: string | null;
    }>(sql`
      select id, track, limit_scope, decided_by from contracts.contract_changes
      where instrument_id = ${instrumentId}`);
    return rows;
  }

  private async limitsOf(tx: Transaction, contractId: string): Promise<LimitsRow> {
    const { rows } = await tx.execute<LimitsRow>(sql`
      select legal_regime, initial_updated_value::text, additions::text, suppressions::text,
        additions_pct::text, suppressions_pct::text,
        standard_additions_limit::text, standard_suppressions_limit::text,
        renovation_additions_limit::text, renovation_suppressions_limit::text
      from contracts.contract_change_limits where contract_id = ${contractId}`);
    return rows[0]!;
  }

  private async contractState(tx: Transaction, contractId: string) {
    const { rows } = await tx.execute<{ ends_on: string; current_value: string }>(sql`
      select c.ends_on::text as ends_on, v.current_value::text as current_value
      from contracts.contracts c
      join contracts.contract_values v on v.tenant_id = c.tenant_id and v.contract_id = c.id
      where c.id = ${contractId}`);
    return { ...rows[0]!, limits: await this.limitsOf(tx, contractId) };
  }

  /**
   * Simula a formalização: grava os lançamentos num ponto de salvamento, lê o resultado e desfaz
   * tudo. A mesma função do banco faz a formalização real, então a simulação não diverge dela.
   */
  private async preview(tx: Transaction, inst: InstrumentRow): Promise<InstrumentPreview> {
    const before = await this.contractState(tx, inst.contract_id);
    const changes = await this.linkedChanges(tx, inst.id);
    const renovation = changes.some((c) => c.limit_scope === 'reforma_edificio_equipamento');
    const additionsLimit = renovation
      ? before.limits.renovation_additions_limit
      : before.limits.standard_additions_limit;
    const suppressionsLimit = renovation
      ? before.limits.renovation_suppressions_limit
      : before.limits.standard_suppressions_limit;
    const base = {
      before: {
        endsOn: before.ends_on,
        currentValue: before.current_value,
        limits: toLimitState(before.limits),
      },
      additionsLimit,
      suppressionsLimit,
    };

    await tx.execute(sql`savepoint instrument_preview`);
    try {
      await tx.execute(sql`select set_config('contracts.formalize_preview', 'on', true)`);
      const { rows } = await tx.execute<{ r: { retroactiveAmount: string } }>(
        sql`select contracts.formalize_instrument(${inst.id}::uuid) as r`,
      );
      const after = await this.contractState(tx, inst.contract_id);
      const { rows: terms } = await tx.execute<{
        kind: string;
        ends_on: string;
        effective_on: string;
      }>(sql`
        select kind, ends_on::text, effective_on::text from contracts.contract_term_entries
        where instrument_id = ${inst.id} order by created_at, id`);
      const { rows: items } = await tx.execute<{
        kind: string;
        description: string;
        quantity_delta: string;
        unit_price: string | null;
        effective_on: string;
      }>(sql`
        select e.kind, ci.description, e.quantity_delta::text, e.unit_price::text,
          e.effective_on::text
        from contracts.contract_item_entries e
        join contracts.contract_items ci on ci.tenant_id = e.tenant_id and ci.id = e.contract_item_id
        where e.instrument_id = ${inst.id} order by e.created_at, e.id`);
      const { rows: values } = await tx.execute<{
        kind: string;
        amount: string;
        effective_on: string;
        description: string;
      }>(sql`
        select kind, amount::text, effective_on::text, description
        from contracts.contract_value_entries
        where source_type = 'contract_instrument' and source_id = ${inst.id}
        order by created_at, id`);
      const cadastral = await this.cadastralEntries(tx, inst.id);
      await tx.execute(sql`rollback to savepoint instrument_preview`);

      const messages: string[] = [];
      let exceeded = false;
      const a = after.limits;
      const b = before.limits;
      if (
        additionsLimit !== null &&
        a.additions_pct !== null &&
        Number(a.additions) > Number(b.additions) &&
        Number(a.additions_pct) > Number(additionsLimit)
      ) {
        exceeded = true;
        messages.push(
          `Os acréscimos acumulados chegariam a ${pct(a.additions_pct)} do valor inicial atualizado, acima do limite de ${pct(additionsLimit)}.`,
        );
      }
      if (
        suppressionsLimit !== null &&
        a.suppressions_pct !== null &&
        Number(a.suppressions) > Number(b.suppressions) &&
        Number(a.suppressions_pct) > Number(suppressionsLimit)
      ) {
        exceeded = true;
        messages.push(
          `As supressões acumuladas chegariam a ${pct(a.suppressions_pct)} do valor inicial atualizado, acima do limite de ${pct(suppressionsLimit)}.`,
        );
      }
      const { rows: c } = await tx.execute<{
        validity_regime: string | null;
        legal_regime: string | null;
        starts_on: string;
      }>(sql`
        select validity_regime, legal_regime, starts_on::text from contracts.contracts
        where id = ${inst.contract_id}`);
      if (terms.length > 0) {
        messages.push(
          ...this.termWarnings(
            c[0]!.validity_regime,
            c[0]!.legal_regime,
            c[0]!.starts_on,
            after.ends_on,
          ),
        );
      }
      return {
        ...base,
        ok: true,
        error: null,
        after: {
          endsOn: after.ends_on,
          currentValue: after.current_value,
          limits: toLimitState(after.limits),
        },
        termEntries: terms.map((t) => ({
          kind: t.kind,
          endsOn: t.ends_on,
          effectiveOn: t.effective_on,
        })),
        itemEntries: items.map((i) => ({
          kind: i.kind,
          itemDescription: i.description,
          quantityDelta: i.quantity_delta,
          unitPrice: i.unit_price,
          effectiveOn: i.effective_on,
        })),
        valueEntries: values.map((v) => ({
          kind: v.kind,
          amount: v.amount,
          effectiveOn: v.effective_on,
          description: v.description,
        })),
        retroactiveAmount: rows[0]!.r.retroactiveAmount,
        cadastralEntries: cadastral,
        limitExceeded: exceeded,
        messages,
      };
    } catch (error) {
      await tx.execute(sql`rollback to savepoint instrument_preview`);
      const c = dbConstraint(error);
      if (!c) throw error;
      return {
        ...base,
        ok: false,
        error: this.messageOf(error),
        after: null,
        termEntries: [],
        itemEntries: [],
        valueEntries: [],
        retroactiveAmount: '0',
        cadastralEntries: [],
        limitExceeded: false,
        messages: [],
      };
    }
  }

  /** Nomes do fornecedor gravados pelo instrumento e empenhos que ele vincula ao contrato. */
  private async cadastralEntries(
    tx: Transaction,
    instrumentId: string,
  ): Promise<InstrumentPreview['cadastralEntries']> {
    const { rows } = await tx.execute<{
      field: CadastralField;
      before: string | null;
      after: string;
    }>(
      sql`
        select field, before, after from (
          select e.field, e.value_before as before, e.value_after as after, e.created_at as at,
            0 as position
          from contracts.supplier_name_entries e
          where e.instrument_id = ${instrumentId}
          union all
          select 'empenho', null, cm.number || '/' || cm.year, ch.created_at, l.position
          from contracts.contract_change_lines l
          join contracts.contract_changes ch on ch.tenant_id = l.tenant_id and ch.id = l.change_id
          join contracts.commitments cm on cm.tenant_id = l.tenant_id and cm.id = l.commitment_id
          where ch.instrument_id = ${instrumentId} and l.cadastral_field = 'empenho'
        ) x order by at, position`,
    );
    return rows.map((r) => ({ field: r.field, before: r.before, after: r.after }));
  }

  /** Art. 107 (Lei 14.133): até 10 anos; art. 57, II (Lei 8.666): até 60 meses. Só alerta. */
  private termWarnings(
    validityRegime: string | null,
    legalRegime: string | null,
    startsOn: string,
    endsOn: string,
  ): string[] {
    if (validityRegime !== 'servico_continuo') return [];
    const start = new Date(`${startsOn}T00:00:00Z`);
    const limit = new Date(start);
    if (legalRegime === 'lei_8666') limit.setUTCMonth(limit.getUTCMonth() + 60);
    else limit.setUTCFullYear(limit.getUTCFullYear() + 10);
    limit.setUTCDate(limit.getUTCDate() - 1);
    const max = limit.toISOString().slice(0, 10);
    if (endsOn <= max) return [];
    return [
      legalRegime === 'lei_8666'
        ? `A vigência passaria de 60 meses (art. 57, II, da Lei 8.666/1993): o limite seria ${br(max)}.`
        : `A vigência passaria de 10 anos (art. 107 da Lei 14.133/2021): o limite seria ${br(max)}.`,
    ];
  }

  private messageOf(error: unknown): string {
    let e: unknown = error;
    while (e && typeof e === 'object') {
      const pg = e as { constraint?: string; message?: string; cause?: unknown };
      if (pg.constraint && pg.message) return pg.message;
      e = pg.cause;
    }
    return 'Formalização recusada pelo banco.';
  }

  private refusal(error: unknown): never {
    const c = dbConstraint(error);
    if (c) {
      throw new ProblemException('validation', this.messageOf(error), {
        errors: [{ field: 'changeIds', message: this.messageOf(error) }],
      });
    }
    throw error;
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InstrumentDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const v = await this.access.visibility(tx, tenant);
    const { rows: changes } = await tx.execute<ChangeRow>(sql`
      ${CHANGE_SELECT}
      where ch.instrument_id = ${id} and ${v.where}
      order by ch.year, ch.number`);
    const perms = await this.access.permissions(tx, tenant);
    const canManage = perms.has(KIND_PERMISSION[r.kind]) && r.status === 'rascunho';
    const showValues = perms.has('contracts:contract:value_read');
    return {
      ...toInstrument(r),
      legalBasis: r.legal_basis,
      signedDocumentId: r.signed_document_id,
      publicationDocumentId: r.publication_document_id,
      statusReason: r.status_reason,
      formalizedBy: r.formalized_by_name,
      changes: changes.map(toChangeSummary),
      preview:
        r.status === 'rascunho' && changes.length > 0 && showValues
          ? await this.preview(tx, r)
          : null,
      canManage,
      canFormalize: perms.has(CHANGE_FORMALIZE) && r.status === 'rascunho',
      history: await recordHistory(tx, [id]),
    };
  }
}
