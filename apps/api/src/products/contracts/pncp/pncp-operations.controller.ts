import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  INSTRUMENT_KINDS,
  type InstrumentKind,
  PNCP_RECORD_TYPE_LABELS,
  type PncpContractPublication,
  type PncpEnvironmentName,
  type PncpIssueView,
  type PncpOperation,
  type PncpRecordView,
  pncpAuthorizeSchema,
  pncpCancelSchema,
  pncpOperationInputSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { PNCP_READ, PNCP_EVENTS, pncpEnvironment } from './pncp-settings.controller';
import { PncpPreparer, type Prepared, type PrepareInput } from './pncp-preparer.service';

export const PNCP_PREPARE = 'contracts:pncp:prepare';
export const PNCP_AUTHORIZE = 'contracts:pncp:authorize';
export const PNCP_DELETE = 'contracts:pncp:delete';

const iso = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

const OPEN_EDITABLE = ['pendencias', 'pronta', 'aguardando_autorizacao', 'autorizada', 'falha'];

/**
 * Central de publicações no PNCP (fase 11, entrega 4): preparar, conferir pendências e
 * autorizar. Quem prepara monta o conteúdo; quem autoriza confere exatamente esse conteúdo (hash)
 * e libera o envio, que o worker faz. Em produção, com segregação ligada, são pessoas diferentes.
 * Exclusão exige a permissão própria (`contracts:pncp:delete`) para preparar e autorizar.
 */
@ApiTags('Integração PNCP')
@Controller({ path: 'pncp', version: '1' })
@RequireModule('contracts.pncp')
export class PncpOperationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly preparer: PncpPreparer,
    private readonly contracts: ContractAccess,
    private readonly sod: SegregationOfDutiesService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  @Post('operations')
  @RequirePermission(PNCP_PREPARE)
  prepare(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpOperation> {
    const body = parseBody(pncpOperationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const permission = body.kind === 'excluir' ? PNCP_DELETE : PNCP_PREPARE;
      const env = await pncpEnvironment(tx);
      const p = await this.preparer.prepare(tx, tenant, env, body, permission);
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.pncp_operations
            (tenant_id, environment, kind, record_type, entity_key, organization_id, contract_id,
             instrument_id, contract_document_id, invoice_id, price_registration_id, record_id,
             status, payload, payload_hash, file_id, validation, source_stamp, justification,
             prepared_by, created_by, updated_by)
          values (${tenant.tenantId}, ${env}, ${body.kind}, ${body.recordType}, ${p.entityKey},
            ${p.organizationId}, ${p.contractId}, ${p.instrumentId}, ${p.contractDocumentId},
            ${p.invoiceId}, ${p.priceRegistrationId}, ${p.recordId},
            ${p.hash ? 'aguardando_autorizacao' : 'pendencias'},
            ${p.plan ? JSON.stringify(p.plan) : null}::jsonb, ${p.hash}, ${p.fileId},
            ${JSON.stringify(p.issues)}::jsonb, ${p.hash ?? 'pendente'},
            ${body.kind === 'incluir' ? null : (body.justification ?? null)},
            ${tenant.userId}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        if (isUniqueViolation(error, 'pncp_operations_open_key')) {
          throw new ProblemException(
            'conflict',
            'Já existe uma operação em andamento para este registro. Conclua ou cancele a atual.',
          );
        }
        throw error;
      }
      await this.audit.record(tx, tenant, {
        action: 'pncp.operation.prepared',
        entityType: 'pncp_operation',
        entityId: id,
        after: { ...body, environment: env, blocking: p.issues.filter((i) => i.blocking).length },
      });
      return this.load(tx, id, true);
    });
  }

  /** Remonta o conteúdo com os dados atuais (depois de corrigir as pendências). */
  @Post('operations/:id/revalidate')
  @RequirePermission(PNCP_PREPARE)
  revalidate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PncpOperation> {
    return this.tenantDb.run(tenant, async (tx) => {
      const op = await this.lock(tx, id);
      if (!['pendencias', 'aguardando_autorizacao', 'falha'].includes(op.status)) {
        throw new ProblemException('invalidState', 'Esta operação não pode mais ser revalidada.');
      }
      const p = await this.preparer.prepare(
        tx,
        tenant,
        op.environment,
        this.inputOf(op),
        op.kind === 'excluir' ? PNCP_DELETE : PNCP_PREPARE,
      );
      await this.store(tx, tenant, id, p, true);
      return this.load(tx, id, true);
    });
  }

  @Post('operations/:id/authorize')
  @RequirePermission(PNCP_AUTHORIZE)
  async authorize(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PncpOperation> {
    const body = parseBody(pncpAuthorizeSchema, raw);
    const out = await this.tenantDb.run(tenant, async (tx): Promise<PncpOperation | string> => {
      const op = await this.lock(tx, id);
      if (op.status !== 'aguardando_autorizacao') {
        throw new ProblemException('invalidState', 'A operação não está aguardando autorização.');
      }
      const permission = op.kind === 'excluir' ? PNCP_DELETE : PNCP_AUTHORIZE;
      // Remonta agora: se o registro mudou desde a preparação, o conteúdo conferido não vale mais.
      const p = await this.preparer.prepare(
        tx,
        tenant,
        op.environment,
        this.inputOf(op),
        permission,
      );
      if (!p.hash || p.hash !== op.payload_hash) {
        // Grava o conteúdo novo (a transação precisa terminar) e só depois recusa.
        await this.store(tx, tenant, id, p, false);
        return p.hash
          ? 'O registro mudou depois da preparação. Confira o conteúdo atualizado e autorize de novo.'
          : 'Há pendências novas. Corrija e revalide antes de autorizar.';
      }
      if (body.payloadHash !== op.payload_hash) {
        throw new ProblemException(
          'invalidState',
          'O conteúdo conferido não é o atual. Recarregue a operação e confira de novo.',
        );
      }
      const { rows: conn } = await tx.execute<{
        segregate_production: boolean;
        environment: string;
      }>(
        sql`select segregate_production, environment from core.integration_connections
            where connector = 'pncp'`,
      );
      if (conn[0]?.environment !== op.environment) {
        throw new ProblemException(
          'invalidState',
          'O ambiente do PNCP mudou desde a preparação. Prepare de novo.',
        );
      }
      if (op.environment === 'producao') {
        const { rows: verified } = await tx.execute<{ ok: boolean }>(sql`
          select verified_producao_at is not null as ok from contracts.pncp_authorizations
          where organization_id = ${op.organization_id} and revoked_at is null`);
        if (!verified[0]?.ok) {
          throw new ProblemException(
            'invalidState',
            'O CNPJ desta entidade ainda não foi confirmado entre os entes autorizados no PNCP de produção. Rode o teste de conexão.',
          );
        }
        if (conn[0]?.segregate_production) {
          await this.sod.assertDifferentUsers(
            tx,
            'pncp_prepare_vs_authorize',
            tenant.userId,
            op.prepared_by,
          );
        }
      }
      await tx.execute(sql`
        update contracts.pncp_operations set status = 'autorizada', authorized_by = ${tenant.userId},
          authorized_at = now(), requested_by = coalesce(requested_by, prepared_by),
          requested_at = coalesce(requested_at, prepared_at), updated_by = ${tenant.userId},
          version = version + 1
        where id = ${id}`);
      await this.outbox.publish(tx, tenant, PNCP_EVENTS.operationAuthorized, { operationId: id });
      await this.audit.record(tx, tenant, {
        action: 'pncp.operation.authorized',
        entityType: 'pncp_operation',
        entityId: id,
        after: { payloadHash: op.payload_hash, environment: op.environment, kind: op.kind },
        reason: body.reason ?? undefined,
      });
      return this.load(tx, id, true);
    });
    if (typeof out === 'string') throw new ProblemException('invalidState', out);
    return out;
  }

  @Post('operations/:id/cancel')
  @RequirePermission(PNCP_PREPARE)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PncpOperation> {
    const body = parseBody(pncpCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const op = await this.lock(tx, id);
      // Incerta sem forma de conferência automática (documento, nota): a pessoa confere no
      // portal e encerra com o motivo. Com conferência automática, só o worker decide.
      const manualCheck = op.status === 'incerta' && !op.payload?.reconcile;
      if (!OPEN_EDITABLE.includes(op.status) && !manualCheck) {
        throw new ProblemException(
          'invalidState',
          op.status === 'incerta' || op.status === 'enviando'
            ? 'O envio está em andamento ou sendo conferido no PNCP; aguarde o resultado.'
            : 'Esta operação já terminou.',
        );
      }
      await tx.execute(sql`
        update contracts.pncp_operations set status = 'cancelada', finished_at = now(),
          result_message = ${`Cancelada: ${body.reason}`}, updated_by = ${tenant.userId},
          version = version + 1
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'pncp.operation.cancelled',
        entityType: 'pncp_operation',
        entityId: id,
        reason: body.reason,
      });
      return this.load(tx, id, true);
    });
  }

  @Get('operations')
  @RequirePermission(PNCP_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query('status') status?: string,
    @Query('recordType') recordType?: string,
    @Query('contractId') contractId?: string,
  ): Promise<{ items: PncpOperation[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const vis = await this.contracts.visibility(tx, tenant);
      const statuses = status?.split(',').filter((s) => /^[a-z_]+$/.test(s)) ?? [];
      const { rows } = await tx.execute<{ id: string }>(sql`
        select o.id from contracts.pncp_operations o
        left join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
        where (o.contract_id is null or ${vis.where})
          ${statuses.length ? sql`and o.status = any(string_to_array(${statuses.join(',')}, ','))` : sql``}
          ${recordType && recordType in PNCP_RECORD_TYPE_LABELS ? sql`and o.record_type = ${recordType}` : sql``}
          ${contractId && /^[0-9a-f-]{36}$/.test(contractId) ? sql`and o.contract_id = ${contractId}` : sql``}
        order by o.updated_at desc
        limit 200`);
      const items: PncpOperation[] = [];
      for (const r of rows) items.push(await this.load(tx, r.id, false));
      return { items };
    });
  }

  @Get('operations/:id')
  @RequirePermission(PNCP_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PncpOperation> {
    return this.tenantDb.run(tenant, async (tx) => {
      const op = await this.load(tx, id, true);
      if (op.contractId) await this.contracts.findVisible(tx, tenant, op.contractId);
      return op;
    });
  }

  /** Aba PNCP do contrato: o que está publicado e as operações. */
  @Get('contracts/:contractId')
  @RequirePermission(PNCP_READ)
  contractPublication(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ): Promise<PncpContractPublication> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.contracts.findVisible(tx, tenant, contractId);
      const env = await pncpEnvironment(tx);
      const { rows } = await tx.execute<Record<string, unknown>>(sql`
        select id, environment, record_type, control_number, sequence, child_sequence, url, status,
          published_at, imported, divergent, instrument_id, contract_document_id, invoice_id
        from contracts.pncp_records where contract_id = ${contractId}
        order by published_at`);
      const records: PncpRecordView[] = rows.map((r) => ({
        id: r.id as string,
        environment: r.environment as PncpEnvironmentName,
        recordType: r.record_type as PncpRecordView['recordType'],
        controlNumber: (r.control_number as string | null) ?? null,
        sequence: r.sequence as number,
        childSequence: (r.child_sequence as number | null) ?? null,
        url: (r.url as string | null) ?? null,
        status: r.status as PncpRecordView['status'],
        publishedAt: iso(r.published_at)!,
        imported: r.imported as boolean,
        divergent: r.divergent as boolean,
        instrumentId: (r.instrument_id as string | null) ?? null,
        contractDocumentId: (r.contract_document_id as string | null) ?? null,
        invoiceId: (r.invoice_id as string | null) ?? null,
      }));
      const { rows: ops } = await tx.execute<{ id: string }>(sql`
        select id from contracts.pncp_operations where contract_id = ${contractId}
        order by created_at desc limit 50`);
      const operations: PncpOperation[] = [];
      for (const o of ops) operations.push(await this.load(tx, o.id, false));
      const { rows: inst } = await tx.execute<{ id: string; kind: string; number: number }>(sql`
        select id, kind, number from contracts.contract_instruments
        where contract_id = ${contractId} and kind <> 'registro' and status <> 'cancelado'
        order by kind, number`);
      const { rows: docs } = await tx.execute<{
        id: string;
        title: string;
        instrument_id: string | null;
      }>(sql`
        select d.id, d.title,
          (select ch.instrument_id from contracts.contract_changes ch where ch.id = d.change_id)
            as instrument_id
        from contracts.contract_documents d
        where d.contract_id = ${contractId} and d.deleted_at is null and d.status = 'current'
        order by d.created_at`);
      const { rows: invs } = await tx.execute<{ id: string; number: string; series: string }>(sql`
        select id, number, series from contracts.invoices
        where contract_id = ${contractId} and status not in ('rejeitada', 'cancelada')
        order by issued_on desc, created_at desc limit 100`);
      return {
        environment: env,
        records,
        operations,
        publishable: {
          instruments: inst.map((i) => ({
            id: i.id,
            label: `${INSTRUMENT_KINDS[i.kind as InstrumentKind] ?? i.kind} nº ${i.number}`,
          })),
          documents: docs.map((d) => ({ id: d.id, label: d.title, instrumentId: d.instrument_id })),
          invoices: invs.map((v) => ({ id: v.id, label: `Nota ${v.number}/${v.series}` })),
        },
      };
    });
  }

  // ---------------------------------------------------------------------------- internos

  private async lock(tx: Transaction, id: string) {
    const { rows } = await tx.execute<{
      id: string;
      environment: PncpEnvironmentName;
      kind: PrepareInput['kind'];
      record_type: PrepareInput['recordType'];
      status: string;
      organization_id: string;
      contract_id: string | null;
      instrument_id: string | null;
      contract_document_id: string | null;
      invoice_id: string | null;
      price_registration_id: string | null;
      justification: string | null;
      payload_hash: string | null;
      payload: { reconcile?: unknown } | null;
      prepared_by: string;
    }>(sql`select * from contracts.pncp_operations where id = ${id} for update`);
    if (!rows[0]) throw new ProblemException('notFound', 'Operação não encontrada.');
    return rows[0];
  }

  private inputOf(op: Awaited<ReturnType<PncpOperationsController['lock']>>): PrepareInput {
    return {
      recordType: op.record_type,
      kind: op.kind,
      contractId: op.contract_id,
      instrumentId: op.instrument_id,
      contractDocumentId: op.contract_document_id,
      invoiceId: op.invoice_id,
      priceRegistrationId: op.price_registration_id,
      justification: op.justification,
    };
  }

  private async store(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    p: Prepared,
    audit: boolean,
  ): Promise<void> {
    await tx.execute(sql`
      update contracts.pncp_operations set
        status = ${p.hash ? 'aguardando_autorizacao' : 'pendencias'},
        payload = ${p.plan ? JSON.stringify(p.plan) : null}::jsonb, payload_hash = ${p.hash},
        file_id = ${p.fileId}, validation = ${JSON.stringify(p.issues)}::jsonb,
        source_stamp = ${p.hash ?? 'pendente'}, record_id = ${p.recordId},
        prepared_by = ${tenant.userId}, prepared_at = now(), authorized_by = null,
        authorized_at = null, updated_by = ${tenant.userId}, version = version + 1
      where id = ${id}`);
    if (audit) {
      await this.audit.record(tx, tenant, {
        action: 'pncp.operation.revalidated',
        entityType: 'pncp_operation',
        entityId: id,
        after: { blocking: p.issues.filter((i) => i.blocking).length },
      });
    }
  }

  private async load(tx: Transaction, id: string, withAttempts: boolean): Promise<PncpOperation> {
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select o.*, c.number as contract_number, pu.full_name as prepared_by_name,
        au.full_name as authorized_by_name, r.control_number as record_control_number,
        r.url as record_url,
        coalesce(i.number::text, d.title, inv.number, pr.number) as entity_label
      from contracts.pncp_operations o
      left join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
      left join core.users pu on pu.id = o.prepared_by
      left join core.users au on au.id = o.authorized_by
      left join contracts.pncp_records r on r.tenant_id = o.tenant_id and r.id = o.record_id
      left join contracts.contract_instruments i on i.tenant_id = o.tenant_id and i.id = o.instrument_id
      left join contracts.contract_documents d on d.tenant_id = o.tenant_id and d.id = o.contract_document_id
      left join contracts.invoices inv on inv.tenant_id = o.tenant_id and inv.id = o.invoice_id
      left join contracts.price_registrations pr
        on pr.tenant_id = o.tenant_id and pr.id = o.price_registration_id
      where o.id = ${id}`);
    const r = rows[0];
    if (!r) throw new ProblemException('notFound', 'Operação não encontrada.');
    const type = r.record_type as PncpOperation['recordType'];
    const label = [
      PNCP_RECORD_TYPE_LABELS[type],
      r.contract_number ? `contrato ${r.contract_number as string}` : null,
      type !== 'contrato' && r.entity_label ? String(r.entity_label) : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const op: PncpOperation = {
      id: r.id as string,
      environment: r.environment as PncpEnvironmentName,
      recordType: type,
      kind: r.kind as PncpOperation['kind'],
      status: r.status as PncpOperation['status'],
      organizationId: r.organization_id as string,
      contractId: (r.contract_id as string | null) ?? null,
      contractNumber: (r.contract_number as string | null) ?? null,
      instrumentId: (r.instrument_id as string | null) ?? null,
      contractDocumentId: (r.contract_document_id as string | null) ?? null,
      invoiceId: (r.invoice_id as string | null) ?? null,
      priceRegistrationId: (r.price_registration_id as string | null) ?? null,
      label,
      payload: (r.payload as Record<string, unknown> | null) ?? null,
      payloadHash: (r.payload_hash as string | null) ?? null,
      issues: (r.validation as PncpIssueView[] | null) ?? [],
      justification: (r.justification as string | null) ?? null,
      preparedBy: r.prepared_by as string,
      preparedByName: (r.prepared_by_name as string | null) ?? null,
      preparedAt: iso(r.prepared_at)!,
      authorizedBy: (r.authorized_by as string | null) ?? null,
      authorizedByName: (r.authorized_by_name as string | null) ?? null,
      authorizedAt: iso(r.authorized_at),
      sentAt: iso(r.sent_at),
      finishedAt: iso(r.finished_at),
      httpStatus: (r.http_status as number | null) ?? null,
      resultMessage: (r.result_message as string | null) ?? null,
      attempts: r.attempts as number,
      controlNumber: (r.record_control_number as string | null) ?? null,
      portalUrl: (r.record_url as string | null) ?? null,
    };
    if (withAttempts) {
      const { rows: attempts } = await tx.execute<Record<string, unknown>>(sql`
        select id, step, outcome, http_status, duration_ms, error, started_at
        from contracts.pncp_operation_attempts where operation_id = ${id}
        order by started_at`);
      op.attemptsLog = attempts.map((a) => ({
        id: a.id as string,
        step: a.step as string,
        outcome: a.outcome as string,
        httpStatus: (a.http_status as number | null) ?? null,
        durationMs: (a.duration_ms as number | null) ?? null,
        error: (a.error as string | null) ?? null,
        startedAt: iso(a.started_at)!,
      }));
    }
    return op;
  }
}
