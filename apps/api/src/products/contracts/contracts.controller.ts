import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  BIDDING_MODALITIES,
  CONTRACT_STATUS,
  type ContractDetail,
  type ContractEventList,
  type ContractEventType,
  type ContractItem,
  type ContractList,
  type ContractStatus,
  type ContractValueLedger,
  type ContractValues,
  type Designation,
  PROCUREMENT_ORIGINS,
  contractCancelSchema,
  contractEventsQuerySchema,
  contractInputSchema,
  contractListQuerySchema,
  contractStatusActionSchema,
  contractUpdateSchema,
  pncpPurchaseControlNumber,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Response } from 'express';
import type { z } from 'zod';
import {
  AnyMember,
  RequireModule,
  RequirePermission,
} from '../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { SegregationOfDutiesService } from '../../core/access/sod.service';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { OutboxService } from '../../core/outbox/outbox.service';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import { contractFilters, contractOrder } from './contract-query';
import { ContractTimeline } from './contract-timeline.service';
import {
  DESIGNATION_COLUMNS,
  DESIGNATION_JOINS,
  type DesignationRow,
  toDesignation,
} from './designations.controller';
import {
  CONTRACT_JOINS,
  CONTRACT_SUMMARY_COLUMNS,
  type ContractRow,
  toContractSummary,
} from './shared';
import { prGuard } from './price-registrations/shared';

type ContractInput = z.output<typeof contractInputSchema>;
type ContractUpdate = z.output<typeof contractUpdateSchema>;
type ItemInput = ContractInput['items'][number];

interface DetailRow extends ContractRow {
  version: number;
  supplier_representative_id: string | null;
  representative_name: string | null;
  representative_email: string | null;
  representative_phone: string | null;
  supplier_email: string | null;
  supplier_phone: string | null;
  procurement_number: string | null;
  instrument_type: ContractDetail['instrumentType'];
  instrument_number: string | null;
  object_details: string | null;
  bidding_number: string | null;
  bidding_year: number | null;
  legal_regime: ContractDetail['legalRegime'];
  legal_basis: string | null;
  legal_article: string | null;
  legal_item: string | null;
  pncp_control_number: string | null;
  pncp_url: string | null;
  pncp_purchase_cnpj: string | null;
  pncp_purchase_year: number | null;
  pncp_purchase_sequence: number | null;
  pncp_ata_sequence: number | null;
  estimated_value: string | null;
  currency: string;
  base_date: string | null;
  financial_notes: string | null;
  signed_on: string | null;
  published_on: string | null;
  execution_starts_on: string | null;
  expected_end_on: string | null;
  term_quantity: number | null;
  term_unit: ContractDetail['termUnit'];
  validity_regime: ContractDetail['validityRegime'];
  term_notes: string | null;
  extension_possibility: ContractDetail['extensionPossibility'];
  notes: string | null;
  status_reason: string | null;
  approved_at: Date | null;
  approved_by_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ItemRow extends Record<string, unknown> {
  id: string;
  position: number;
  code: string | null;
  description: string;
  specification: string | null;
  brand_model: string | null;
  unit: string;
  quantity: string;
  executed_quantity: string;
  remaining_quantity: string;
  unit_price: string;
  total: string;
  notes: string | null;
}

/** Situações em que o contrato ainda pode mudar. */
const OPEN: ContractStatus[] = ['draft', 'active', 'suspended'];

/** Campos que, depois da aprovação, só mudam por termo aditivo ou apostilamento. */
const LOCKED_AFTER_APPROVAL = [
  'organizationId',
  'supplierId',
  'number',
  'year',
  'object',
  'startsOn',
  'endsOn',
  'globalValue',
  'currency',
  'items',
] as const;

/** Campo do formulário → coluna e rótulo (para a linha do tempo). */
const FIELDS = {
  organizationId: ['organization_id', 'entidade contratante'],
  managingUnitId: ['managing_unit_id', 'unidade responsável'],
  supplierId: ['supplier_id', 'fornecedor'],
  supplierRepresentativeId: ['supplier_representative_id', 'representante legal'],
  number: ['number', 'número'],
  year: ['year', 'exercício'],
  processNumber: ['process_number', 'processo administrativo'],
  procurementNumber: ['procurement_number', 'procedimento de contratação'],
  instrumentType: ['instrument_type', 'tipo de instrumento'],
  instrumentNumber: ['instrument_number', 'número do instrumento'],
  object: ['object', 'objeto'],
  objectDetails: ['object_details', 'objeto detalhado'],
  categoryId: ['category_id', 'categoria'],
  notes: ['notes', 'observações'],
  procurementOrigin: ['procurement_origin', 'origem da contratação'],
  biddingModality: ['bidding_modality', 'modalidade'],
  biddingNumber: ['bidding_number', 'número da licitação'],
  biddingYear: ['bidding_year', 'ano da licitação'],
  legalRegime: ['legal_regime', 'regime jurídico'],
  legalBasis: ['legal_basis', 'fundamento legal'],
  legalArticle: ['legal_article', 'artigo'],
  legalItem: ['legal_item', 'inciso'],
  pncpControlNumber: ['pncp_control_number', 'identificação no PNCP'],
  pncpUrl: ['pncp_url', 'link do PNCP'],
  pncpPurchaseCnpj: ['pncp_purchase_cnpj', 'CNPJ da contratação no PNCP'],
  pncpPurchaseYear: ['pncp_purchase_year', 'ano da contratação no PNCP'],
  pncpPurchaseSequence: ['pncp_purchase_sequence', 'sequencial da contratação no PNCP'],
  pncpAtaSequence: ['pncp_ata_sequence', 'sequencial da ata no PNCP'],
  globalValue: ['global_value', 'valor global'],
  estimatedValue: ['estimated_value', 'valor estimado'],
  currency: ['currency', 'moeda'],
  baseDate: ['base_date', 'data-base'],
  financialNotes: ['financial_notes', 'observações financeiras'],
  signedOn: ['signed_on', 'data de assinatura'],
  publishedOn: ['published_on', 'data de publicação'],
  startsOn: ['starts_on', 'início da vigência'],
  endsOn: ['ends_on', 'fim da vigência'],
  executionStartsOn: ['execution_starts_on', 'início da execução'],
  expectedEndOn: ['expected_end_on', 'encerramento previsto'],
  termQuantity: ['term_quantity', 'prazo'],
  termUnit: ['term_unit', 'unidade do prazo'],
  validityRegime: ['validity_regime', 'regime de vigência'],
  termNotes: ['term_notes', 'observação sobre o prazo'],
  extensionPossibility: ['extension_possibility', 'possibilidade de prorrogação'],
} as const;
type FieldKey = keyof typeof FIELDS;
const FIELD_KEYS = Object.keys(FIELDS) as FieldKey[];
/** Campos de valor: não entram nos dados da linha do tempo nem da auditoria de quem não vê valores. */
const VALUE_FIELDS: FieldKey[] = ['globalValue', 'estimatedValue'];

const STATUS_ACTIONS = {
  suspend: {
    from: ['active'],
    to: 'suspended',
    audit: 'contract.suspended',
    event: 'suspended',
    label: 'suspenso',
    text: 'Execução suspensa',
  },
  resume: {
    from: ['suspended'],
    to: 'active',
    audit: 'contract.resumed',
    event: 'resumed',
    label: 'retomado',
    text: 'Execução retomada',
  },
  close: {
    from: ['active', 'suspended'],
    to: 'closed',
    audit: 'contract.closed',
    event: 'closed',
    label: 'encerrado',
    text: 'Contrato encerrado',
  },
} as const;

/** Restrições do banco → erro de campo (422) ou conflito (409). */
const CONSTRAINTS = {
  contracts_tenant_org_number_key: {
    message: 'Já existe contrato com este número nesta entidade.',
    conflict: true,
  },
  contracts_term_check: { field: 'termQuantity', message: 'informe o prazo e a unidade juntos' },
  contracts_pncp_purchase_check: {
    field: 'pncpPurchaseCnpj',
    message: 'informe CNPJ, ano e sequencial da contratação no PNCP juntos',
  },
  contracts_expected_end_check: {
    field: 'expectedEndOn',
    message: 'o encerramento previsto deve ser posterior ao início da vigência',
  },
  contracts_period_check: {
    field: 'endsOn',
    message: 'o fim da vigência deve ser igual ou posterior ao início',
  },
  contracts_value_locked: {
    field: 'globalValue',
    message: 'depois da aprovação o valor só muda por aditivo ou apostilamento',
  },
  contracts_term_locked: {
    field: 'endsOn',
    message: 'depois da aprovação a vigência só muda por termo aditivo ou registro formalizado',
  },
};

const EXPORT_LIMIT = 10_000;

/** Contratos (módulo contracts.core). */
@ApiTags('Contratos')
@Controller({ path: 'contracts', version: '1' })
@RequireModule('contracts.core')
export class ContractsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly access: ContractAccess,
    private readonly sod: SegregationOfDutiesService,
    private readonly timeline: ContractTimeline,
  ) {}

  /** Lista conforme o alcance do perfil, com filtros combinados, ordenação e paginação. */
  @Get()
  @AnyMember()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<ContractList> {
    const q = parseQuery(contractListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const showValues = (await this.access.permissions(tx, tenant)).has(
        'contracts:contract:value_read',
      );
      const { rows } = await tx.execute<ContractRow & { total: number }>(sql`
        select ${CONTRACT_SUMMARY_COLUMNS}, count(*) over ()::int as total
        ${CONTRACT_JOINS}
        where ${v.where} and ${contractFilters(q, showValues)}
        order by ${contractOrder(q, showValues)}
        limit ${q.limit} offset ${q.offset}`);
      return {
        items: rows.map((r) => toContractSummary(r, showValues)),
        total: rows[0]?.total ?? 0,
        scope: v.scope,
        showValues,
      };
    });
  }

  /** Exporta a listagem filtrada em CSV (separador ";", UTF-8 com BOM). Auditado. */
  @Get('export')
  @RequirePermission('contracts:contract:export')
  async export(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const q = parseQuery(contractListQuerySchema, raw);
    const csv = await this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const showValues = (await this.access.permissions(tx, tenant)).has(
        'contracts:contract:value_read',
      );
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_SUMMARY_COLUMNS}
        ${CONTRACT_JOINS}
        where ${v.where} and ${contractFilters(q, showValues)}
        order by ${contractOrder(q, showValues)}
        limit ${EXPORT_LIMIT + 1}`);
      if (rows.length > EXPORT_LIMIT) {
        throw new ProblemException(
          'validation',
          `A exportação é limitada a ${EXPORT_LIMIT} contratos. Refine os filtros.`,
        );
      }
      const { limit: _l, offset: _o, ...filters } = q;
      await this.audit.record(tx, tenant, {
        action: 'contract.exported',
        entityType: 'contract',
        after: { filters, rows: rows.length, values: showValues },
      });
      return toCsv(
        rows.map((r) => toContractSummary(r, showValues)),
        showValues,
      );
    });
    const name = `contratos-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'));
  }

  @Get(':id')
  @AnyMember()
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Livro de valores: valor original e cada movimento posterior, com o valor vigente. */
  @Get(':id/values')
  @RequirePermission('contracts:contract:value_read')
  values(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractValueLedger> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadRow(tx, tenant, id);
      const { rows } = await tx.execute<{
        id: string;
        kind: ContractValueLedger['entries'][number]['kind'];
        amount: string;
        effective_on: string;
        description: string;
        created_at: Date;
        created_by: string | null;
      }>(sql`
        select e.id, e.kind, e.amount::text as amount, e.effective_on::text as effective_on,
          e.description, e.created_at, us.full_name as created_by
        from contracts.contract_value_entries e
        left join core.users us on us.id = e.created_by
        where e.contract_id = ${id}
        order by e.effective_on, e.created_at`);
      return {
        values: await this.loadValues(tx, id),
        entries: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          amount: r.amount,
          effectiveOn: r.effective_on,
          description: r.description,
          createdAt: new Date(r.created_at).toISOString(),
          createdBy: r.created_by,
        })),
      };
    });
  }

  /** Linha do tempo completa, do mais recente ao mais antigo. */
  @Get(':id/events')
  @AnyMember()
  events(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() raw: unknown,
  ): Promise<ContractEventList> {
    const q = parseQuery(contractEventsQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.loadRow(tx, tenant, id);
      return this.timeline.list(tx, id, q.limit, q.offset);
    });
  }

  /** Registra o contrato como rascunho. A vigência começa com a aprovação. */
  @Post()
  @RequirePermission('contracts:contract:create')
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(contractInputSchema, raw);
    return this.tenantDb
      .run(tenant, async (tx) => {
        const unitId = body.managingUnitId ?? null;
        await this.access.assertWriteScope(
          tx,
          tenant,
          'contracts:contract:create',
          body.organizationId,
          unitId,
        );
        if (body.items.length > 0) {
          await this.access.assertWriteScope(
            tx,
            tenant,
            'contracts:item:manage',
            body.organizationId,
            unitId,
          );
        }
        await this.assertReferences(tx, {
          organizationId: body.organizationId,
          managingUnitId: unitId,
          supplierId: body.supplierId,
          supplierRepresentativeId: body.supplierRepresentativeId ?? null,
          categoryId: body.categoryId,
          characteristicIds: body.characteristicIds,
        });
        const values: Partial<Record<FieldKey, unknown>> = {
          ...pickFields(body),
          year: body.year ?? Number(body.startsOn.slice(0, 4)),
          biddingModality: body.procurementOrigin === 'licitacao' ? body.biddingModality : null,
        };
        const keys = FIELD_KEYS.filter((k) => values[k] !== undefined);
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.contracts
            (tenant_id, ${sql.raw(keys.map((k) => FIELDS[k][0]).join(', '))}, created_by, updated_by)
          values (${tenant.tenantId}, ${sql.join(
            keys.map((k) => sql`${values[k] ?? null}`),
            sql`, `,
          )}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        const id = rows[0]!.id;
        await this.replaceItems(tx, tenant, id, body.items);
        await this.setCharacteristics(tx, tenant, id, body.characteristicIds);
        await this.audit.record(tx, tenant, {
          action: 'contract.created',
          entityType: 'contract',
          entityId: id,
          after: body,
        });
        await this.timeline.record(tx, tenant, id, 'created', 'Contrato cadastrado como rascunho', {
          number: body.number,
          items: body.items.length,
        });
        await this.outbox.publish(tx, tenant, 'contracts.contract.created', { contractId: id });
        return { id };
      })
      .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
  }

  /**
   * Edita o rascunho livremente; depois da aprovação, só dados acessórios e com motivo. A versão
   * enviada precisa ser a atual: duas pessoas não sobrescrevem a alteração uma da outra.
   */
  @Patch(':id')
  @RequirePermission('contracts:contract:update')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractUpdateSchema, raw);
    return this.tenantDb
      .run(tenant, async (tx) => {
        const before = await this.loadForWrite(tx, tenant, id, 'contracts:contract:update');
        if (before.version !== body.version) {
          throw new ProblemException(
            'conflict',
            'O contrato foi alterado por outra pessoa depois que você o abriu. Recarregue a página e refaça a alteração.',
            { currentVersion: before.version },
          );
        }
        if (!OPEN.includes(before.status)) {
          throw new ProblemException(
            'invalidState',
            'Contrato encerrado, rescindido ou cancelado não pode ser alterado.',
          );
        }
        const isDraft = before.status === 'draft';
        if (!isDraft) {
          const locked = LOCKED_AFTER_APPROVAL.filter((k) => body[k] !== undefined);
          if (locked.length > 0) {
            throw new ProblemException(
              'invalidState',
              'Depois da aprovação, partes, objeto, vigência, valor e itens só mudam por termo aditivo ou apostilamento.',
              { fields: locked },
            );
          }
          if (!body.reason) {
            throw new ProblemException('validation', 'Verifique os campos informados.', {
              errors: [{ field: 'reason', message: 'informe o motivo da alteração' }],
            });
          }
        }
        const organizationId = body.organizationId ?? before.organization_id;
        const managingUnitId =
          body.managingUnitId === undefined ? before.managing_unit_id : body.managingUnitId;
        await this.access.assertWriteScope(
          tx,
          tenant,
          'contracts:contract:update',
          organizationId,
          managingUnitId,
        );
        if (body.items !== undefined) {
          await this.access.assertWriteScope(
            tx,
            tenant,
            'contracts:item:manage',
            organizationId,
            managingUnitId,
          );
        }
        const supplierId = body.supplierId ?? before.supplier_id;
        const representativeId =
          body.supplierRepresentativeId === undefined
            ? before.supplier_representative_id
            : body.supplierRepresentativeId;
        await this.assertReferences(tx, {
          organizationId,
          managingUnitId,
          supplierId,
          // Trocar o fornecedor exige revalidar o representante.
          supplierRepresentativeId: representativeId,
          categoryId: body.categoryId ?? before.category_id,
          characteristicIds: body.characteristicIds ?? [],
          // Categoria que já estava no contrato pode ter sido inativada depois: continua válida.
          keepCategory: body.categoryId === undefined,
        });

        // Origem e modalidade andam juntas: fora da licitação, a modalidade é limpa.
        const origin = body.procurementOrigin ?? before.procurement_origin;
        const modality =
          body.biddingModality === undefined ? before.bidding_modality : body.biddingModality;
        const changes: Partial<Record<FieldKey, unknown>> = pickFields(body);
        if (origin !== 'licitacao' && modality !== null) changes.biddingModality = null;
        if (origin === 'licitacao' && !modality) {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [{ field: 'biddingModality', message: 'informe a modalidade' }],
          });
        }
        const startsOn = body.startsOn ?? before.starts_on;
        const endsOn = body.endsOn ?? before.ends_on;
        if (endsOn < startsOn) {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [
              {
                field: 'endsOn',
                message: 'o fim da vigência deve ser igual ou posterior ao início',
              },
            ],
          });
        }

        const changed = FIELD_KEYS.filter(
          (k) => changes[k] !== undefined && !sameValue(changes[k], before[FIELDS[k][0]]),
        );
        if (changed.length > 0) {
          await tx.execute(sql`
            update contracts.contracts set
              ${sql.join(
                changed.map((k) => sql`${sql.raw(FIELDS[k][0])} = ${changes[k] ?? null}`),
                sql`, `,
              )},
              updated_by = ${tenant.userId}
            where id = ${id}`);
        }
        let itemsChanged = false;
        if (body.items !== undefined && isDraft) {
          await this.replaceItems(tx, tenant, id, body.items);
          itemsChanged = true;
        }
        let characteristicsChanged = false;
        if (body.characteristicIds !== undefined) {
          characteristicsChanged = await this.setCharacteristics(
            tx,
            tenant,
            id,
            body.characteristicIds,
          );
        }
        if (changed.length === 0 && !itemsChanged && !characteristicsChanged) {
          return { id, version: before.version };
        }

        const after = Object.fromEntries(changed.map((k) => [k, changes[k] ?? null]));
        await this.audit.record(tx, tenant, {
          action: 'contract.updated',
          entityType: 'contract',
          entityId: id,
          before: Object.fromEntries(changed.map((k) => [k, before[FIELDS[k][0]] ?? null])),
          after: {
            ...after,
            ...(itemsChanged ? { items: body.items } : {}),
            ...(characteristicsChanged ? { characteristicIds: body.characteristicIds } : {}),
          },
          reason: body.reason,
        });
        const labels = [
          ...changed.map((k) => FIELDS[k][1]),
          ...(itemsChanged ? ['itens'] : []),
          ...(characteristicsChanged ? ['características'] : []),
        ];
        await this.timeline.record(
          tx,
          tenant,
          id,
          'updated',
          `Dados alterados: ${labels.join(', ')}${body.reason ? `. Motivo: ${body.reason}` : ''}`,
          {
            fields: [...changed, ...(itemsChanged ? ['items'] : [])],
            // Valores não entram na linha do tempo (quem não consulta valores também a vê).
            changes: Object.fromEntries(
              changed.filter((k) => !VALUE_FIELDS.includes(k)).map((k) => [k, after[k]]),
            ),
          },
        );
        const { rows } = await tx.execute<{ version: number }>(
          sql`select version from contracts.contracts where id = ${id}`,
        );
        return { id, version: rows[0]!.version };
      })
      .catch((e: unknown) => mapConstraint(e, CONSTRAINTS));
  }

  /** Aprova o rascunho: o contrato passa a vigente. Quem registrou não aprova (SoD). */
  @Post(':id/approve')
  @RequirePermission('contracts:contract:approve')
  approve(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:approve');
      if (c.status !== 'draft') {
        throw new ProblemException('invalidState', 'Só um rascunho pode ser aprovado.');
      }
      if (c.created_by) {
        await this.sod.assertDifferentUsers(tx, 'request_vs_approve', tenant.userId, c.created_by);
      }
      // O gatilho track_contract_status grava o histórico e o valor original no livro; o
      // track_contract_registration consome o saldo da ata (recusa sem saldo vira 409/422).
      await prGuard(
        tx.execute(sql`
          update contracts.contracts set status = 'active', approved_by = ${tenant.userId},
            approved_at = now(), signed_on = coalesce(signed_on, current_date),
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'contract.approved',
        entityType: 'contract',
        entityId: id,
        before: { status: 'draft' },
        after: { status: 'active' },
      });
      await this.timeline.record(
        tx,
        tenant,
        id,
        'approved',
        'Contrato aprovado; valor original registrado e vigência iniciada',
      );
      await this.outbox.publish(tx, tenant, 'contracts.contract.approved', { contractId: id });
      return { id, status: 'active' as const };
    });
  }

  /** Suspende, retoma ou encerra, sempre com motivo. */
  @Post(':id/status')
  @RequirePermission('contracts:contract:update')
  changeStatus(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractStatusActionSchema, raw);
    const rule = STATUS_ACTIONS[body.action];
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:update');
      if (!(rule.from as readonly string[]).includes(c.status)) {
        throw new ProblemException(
          'invalidState',
          `Um contrato na situação atual não pode ser ${rule.label}.`,
        );
      }
      await this.setStatus(tx, tenant, id, c.status, rule.to, rule.audit, body.reason);
      await this.timeline.record(tx, tenant, id, rule.event, `${rule.text}: ${body.reason}`, {
        from: c.status,
        to: rule.to,
      });
      return { id, status: rule.to };
    });
  }

  /** Rascunho é cancelado; contrato vigente ou suspenso é rescindido. Motivo obrigatório. */
  @Post(':id/cancel')
  @RequirePermission('contracts:contract:cancel')
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(contractCancelSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const c = await this.loadForWrite(tx, tenant, id, 'contracts:contract:cancel');
      if (!OPEN.includes(c.status)) {
        throw new ProblemException('invalidState', 'O contrato já está encerrado.');
      }
      const to = c.status === 'draft' ? 'cancelled' : 'terminated';
      await this.setStatus(
        tx,
        tenant,
        id,
        c.status,
        to,
        to === 'cancelled' ? 'contract.cancelled' : 'contract.terminated',
        body.reason,
      );
      const event: ContractEventType = to;
      await this.timeline.record(
        tx,
        tenant,
        id,
        event,
        `${to === 'cancelled' ? 'Rascunho cancelado' : 'Contrato rescindido'}: ${body.reason}`,
        { from: c.status, to },
      );
      return { id, status: to };
    });
  }

  // -------------------------------------------------------------------------

  private async setStatus(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    from: string,
    to: string,
    action: string,
    reason: string,
  ) {
    await tx.execute(sql`
      update contracts.contracts set status = ${to}, status_reason = ${reason},
        updated_by = ${tenant.userId}
      where id = ${id}`);
    await this.audit.record(tx, tenant, {
      action,
      entityType: 'contract',
      entityId: id,
      before: { status: from },
      after: { status: to },
      reason,
    });
    await this.outbox.publish(tx, tenant, `contracts.contract.${to}`, { contractId: id });
  }

  /** Carrega o contrato que o usuário enxerga; 404 também quando está fora do alcance. */
  async loadRow(tx: Transaction, tenant: TenantRequestContext, id: string): Promise<DetailRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<DetailRow>(sql`
      select ${CONTRACT_SUMMARY_COLUMNS},
        c.version, c.supplier_representative_id, rep.name as representative_name,
        rep.email as representative_email, rep.phone as representative_phone,
        s.email as supplier_email, s.phone as supplier_phone,
        c.procurement_number, c.instrument_type, c.instrument_number, c.object_details,
        c.bidding_number, c.bidding_year, c.legal_regime, c.legal_basis, c.legal_article,
        c.legal_item, c.pncp_control_number, c.pncp_url, c.pncp_purchase_cnpj,
        c.pncp_purchase_year, c.pncp_purchase_sequence, c.pncp_ata_sequence, c.estimated_value::text as estimated_value,
        c.currency, c.base_date::text as base_date, c.financial_notes,
        c.signed_on::text as signed_on, c.published_on::text as published_on,
        c.execution_starts_on::text as execution_starts_on,
        c.expected_end_on::text as expected_end_on, c.term_quantity, c.term_unit,
        c.validity_regime, c.term_notes, c.extension_possibility, c.notes, c.status_reason,
        c.approved_at, ap.full_name as approved_by_name, c.created_by,
        cb.full_name as created_by_name, c.created_at, c.updated_at
      ${CONTRACT_JOINS}
      left join contracts.supplier_contacts rep
        on rep.tenant_id = c.tenant_id and rep.id = c.supplier_representative_id
      left join core.users ap on ap.id = c.approved_by
      left join core.users cb on cb.id = c.created_by
      where c.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
    return rows[0];
  }

  /** Trava a linha, confere a visibilidade e o alcance da permissão de escrita. */
  async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ): Promise<DetailRow> {
    // Trava antes de ler: duas aprovações ou edições simultâneas não passam.
    await tx.execute(sql`select 1 from contracts.contracts where id = ${id} for update`);
    const row = await this.loadRow(tx, tenant, id);
    await this.access.assertWriteScope(
      tx,
      tenant,
      permission,
      row.organization_id,
      row.managing_unit_id,
    );
    return row;
  }

  private async loadValues(tx: Transaction, id: string): Promise<ContractValues> {
    const { rows } = await tx.execute<Record<string, string>>(sql`
      select original_value::text as original, additions::text as additions,
        suppressions::text as suppressions, readjustments::text as readjustments,
        repactuations::text as repactuations, revisions::text as revisions,
        current_value::text as current
      from contracts.contract_values where contract_id = ${id}`);
    const r = rows[0]!;
    return {
      original: r.original!,
      additions: r.additions!,
      suppressions: r.suppressions!,
      readjustments: r.readjustments!,
      repactuations: r.repactuations!,
      revisions: r.revisions!,
      current: r.current!,
    };
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ContractDetail> {
    const r = await this.loadRow(tx, tenant, id);
    const perms = await this.access.permissions(tx, tenant);
    const showValues = perms.has('contracts:contract:value_read');
    const { rows: items } = await tx.execute<ItemRow>(sql`
      select i.id, i.position, i.code, i.description, i.specification, i.brand_model, i.unit,
        i.quantity::text as quantity, x.executed_quantity::text as executed_quantity,
        x.remaining_quantity::text as remaining_quantity, i.unit_price::text as unit_price,
        i.total::text as total, i.notes
      from contracts.contract_items i
      -- Executado: aceito nas medições atestadas e nas notas atestadas sem medição (fase 06).
      join contracts.contract_item_execution x on x.contract_item_id = i.id
      where i.contract_id = ${id} order by i.position`);
    const { rows: sum } = await tx.execute<{ total: string }>(sql`
      select coalesce(sum(total), 0)::numeric(18,2)::text as total
      from contracts.contract_items where contract_id = ${id}`);
    const { rows: characteristics } = await tx.execute<{ id: string; name: string }>(sql`
      select ch.id, ch.name
      from contracts.contract_characteristic_links l
      join contracts.contract_characteristics ch
        on ch.tenant_id = l.tenant_id and ch.id = l.characteristic_id
      where l.contract_id = ${id}
      order by ch.name`);

    let designations: Designation[] | null = null;
    if (perms.has('contracts:designation:read')) {
      const { rows } = await tx.execute<DesignationRow>(sql`
        select ${DESIGNATION_COLUMNS}
        from contracts.contract_designations d
        ${DESIGNATION_JOINS}
        where d.contract_id = ${id}
        order by d.revoked_at nulls first, d.role, d.is_substitute, pu.full_name`);
      designations = rows.map(toDesignation);
    }
    const latest = await this.timeline.list(tx, id, 5, 0);

    const open = OPEN.includes(r.status);
    return {
      ...toContractSummary(r, showValues),
      version: r.version,
      procurementNumber: r.procurement_number,
      instrumentType: r.instrument_type,
      instrumentNumber: r.instrument_number,
      objectDetails: r.object_details,
      characteristics,
      supplierRepresentative: r.supplier_representative_id
        ? {
            id: r.supplier_representative_id,
            name: r.representative_name ?? '',
            email: r.representative_email,
            phone: r.representative_phone,
          }
        : null,
      supplierContact: { email: r.supplier_email, phone: r.supplier_phone },
      biddingNumber: r.bidding_number,
      biddingYear: r.bidding_year,
      legalRegime: r.legal_regime,
      legalBasis: r.legal_basis,
      legalArticle: r.legal_article,
      legalItem: r.legal_item,
      pncpControlNumber: r.pncp_control_number,
      pncpUrl: r.pncp_url,
      pncpPurchaseCnpj: r.pncp_purchase_cnpj,
      pncpPurchaseYear: r.pncp_purchase_year,
      pncpPurchaseSequence: r.pncp_purchase_sequence,
      pncpAtaSequence: r.pncp_ata_sequence,
      pncpPurchaseControlNumber: pncpPurchaseControlNumber(
        r.pncp_purchase_cnpj,
        r.pncp_purchase_year,
        r.pncp_purchase_sequence,
      ),
      estimatedValue: showValues ? r.estimated_value : null,
      currency: r.currency,
      baseDate: r.base_date,
      financialNotes: showValues ? r.financial_notes : null,
      signedOn: r.signed_on,
      publishedOn: r.published_on,
      executionStartsOn: r.execution_starts_on,
      expectedEndOn: r.expected_end_on,
      termQuantity: r.term_quantity,
      termUnit: r.term_unit,
      validityRegime: r.validity_regime,
      termNotes: r.term_notes,
      extensionPossibility: r.extension_possibility,
      notes: r.notes,
      statusReason: r.status_reason,
      approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
      approvedBy: r.approved_by_name,
      createdBy: r.created_by_name,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
      items: items.map((i): ContractItem => ({
        id: i.id,
        position: i.position,
        code: i.code,
        description: i.description,
        specification: i.specification,
        brandModel: i.brand_model,
        unit: i.unit,
        quantity: i.quantity,
        executedQuantity: i.executed_quantity,
        remainingQuantity: i.remaining_quantity,
        unitPrice: showValues ? i.unit_price : null,
        total: showValues ? i.total : null,
        notes: i.notes,
      })),
      itemsTotal: showValues ? (sum[0]?.total ?? '0.00') : null,
      values: showValues ? await this.loadValues(tx, id) : null,
      designations,
      latestEvents: latest.items,
      can: {
        edit: open && perms.has('contracts:contract:update'),
        approve: r.status === 'draft' && perms.has('contracts:contract:approve'),
        changeStatus:
          (r.status === 'active' || r.status === 'suspended') &&
          perms.has('contracts:contract:update'),
        cancel: open && perms.has('contracts:contract:cancel'),
        designate: open && perms.has('contracts:designation:manage'),
        manageItems: open && perms.has('contracts:item:manage'),
        viewValues: showValues,
        viewDocuments: perms.has('contracts:document:read'),
        manageDocuments: open && perms.has('contracts:document:manage'),
      },
    };
  }

  private async replaceItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    items: ItemInput[],
  ) {
    await tx.execute(sql`delete from contracts.contract_items where contract_id = ${contractId}`);
    let position = 0;
    for (const item of items) {
      position += 1;
      await insertItem(tx, tenant, contractId, position, item);
    }
  }

  /** Substitui as características do contrato; devolve se o conjunto mudou. */
  private async setCharacteristics(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    ids: string[],
  ): Promise<boolean> {
    const wanted = [...new Set(ids)].sort();
    const { rows } = await tx.execute<{ id: string }>(sql`
      select characteristic_id as id from contracts.contract_characteristic_links
      where contract_id = ${contractId} order by characteristic_id`);
    const current = rows.map((r) => r.id);
    if (current.join(',') === wanted.join(',')) return false;
    await tx.execute(
      sql`delete from contracts.contract_characteristic_links where contract_id = ${contractId}`,
    );
    for (const characteristicId of wanted) {
      await tx.execute(sql`
        insert into contracts.contract_characteristic_links
          (tenant_id, contract_id, characteristic_id, created_by)
        values (${tenant.tenantId}, ${contractId}, ${characteristicId}, ${tenant.userId})`);
    }
    return true;
  }

  /**
   * Entidade, unidade, fornecedor, representante, categoria e características precisam existir
   * no órgão (o RLS já esconde os de fora) e estar ativos.
   */
  private async assertReferences(
    tx: Transaction,
    refs: {
      organizationId: string;
      managingUnitId: string | null;
      supplierId: string;
      supplierRepresentativeId: string | null;
      categoryId: string;
      characteristicIds: string[];
      keepCategory?: boolean;
    },
  ) {
    const { rows } = await tx.execute<{
      org: boolean;
      unit: boolean;
      supplier: string | null;
      representative: boolean;
      category: boolean | null;
      characteristics: number;
    }>(sql`
      select
        exists (select 1 from core.organizations
          where id = ${refs.organizationId} and deleted_at is null) as org,
        (${refs.managingUnitId}::uuid is null or exists (
          select 1 from core.organizational_units
          where id = ${refs.managingUnitId} and organization_id = ${refs.organizationId}
            and deleted_at is null
        )) as unit,
        (select status from contracts.suppliers
          where id = ${refs.supplierId} and deleted_at is null) as supplier,
        (${refs.supplierRepresentativeId}::uuid is null or exists (
          select 1 from contracts.supplier_contacts
          where id = ${refs.supplierRepresentativeId} and supplier_id = ${refs.supplierId}
            and deleted_at is null
        )) as representative,
        (select active from contracts.contract_categories where id = ${refs.categoryId}) as category,
        (select count(*)::int from contracts.contract_characteristics
          where active and id = any(string_to_array(${refs.characteristicIds.join(',')}, ',')::uuid[])
        ) as characteristics`);
    const r = rows[0]!;
    const errors: { field: string; message: string }[] = [];
    if (!r.org) errors.push({ field: 'organizationId', message: 'entidade não encontrada' });
    if (!r.unit) {
      errors.push({ field: 'managingUnitId', message: 'unidade não pertence à entidade' });
    }
    if (!r.supplier) errors.push({ field: 'supplierId', message: 'fornecedor não encontrado' });
    else if (r.supplier !== 'active') {
      errors.push({ field: 'supplierId', message: 'fornecedor inativo' });
    }
    if (!r.representative) {
      errors.push({
        field: 'supplierRepresentativeId',
        message: 'o representante precisa ser um contato deste fornecedor',
      });
    }
    if (r.category === null) {
      errors.push({ field: 'categoryId', message: 'categoria não encontrada' });
    } else if (!r.category && !refs.keepCategory) {
      errors.push({ field: 'categoryId', message: 'categoria inativa' });
    }
    if (r.characteristics !== new Set(refs.characteristicIds).size) {
      errors.push({
        field: 'characteristicIds',
        message: 'característica não encontrada ou inativa',
      });
    }
    if (errors.length) {
      throw new ProblemException('validation', 'Verifique os campos informados.', { errors });
    }
  }
}

/** Grava um item; total e saldo são calculados pelo banco (colunas geradas). */
export async function insertItem(
  tx: Transaction,
  tenant: TenantRequestContext,
  contractId: string,
  position: number,
  item: ItemInput,
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into contracts.contract_items
      (tenant_id, contract_id, position, code, description, specification, brand_model, unit,
       quantity, unit_price, notes, created_by, updated_by)
    values (${tenant.tenantId}, ${contractId}, ${position}, ${item.code ?? null},
      ${item.description}, ${item.specification ?? null}, ${item.brandModel ?? null},
      ${item.unit}, ${item.quantity}, ${item.unitPrice}, ${item.notes ?? null},
      ${tenant.userId}, ${tenant.userId})
    returning id`);
  return rows[0]!.id;
}

/** Só os campos de contrato presentes no corpo (sem itens, características, versão e motivo). */
function pickFields(
  body: Partial<ContractInput> | ContractUpdate,
): Partial<Record<FieldKey, unknown>> {
  const src = body as Record<string, unknown>;
  return Object.fromEntries(
    FIELD_KEYS.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]),
  ) as Partial<Record<FieldKey, unknown>>;
}

/** Compara o valor enviado com o gravado (datas e decimais chegam do banco como texto). */
function sameValue(next: unknown, current: unknown): boolean {
  if (next === null || next === undefined) return current === null || current === undefined;
  if (current === null || current === undefined) return false;
  if (typeof next === 'number' || typeof current === 'number') {
    return Number(next) === Number(current);
  }
  const n = String(next);
  const c = String(current);
  if (/^\d+(\.\d+)?$/.test(n) && /^\d+(\.\d+)?$/.test(c)) return Number(n) === Number(c);
  return n === c;
}

const CSV_HEADER = [
  'Número',
  'Ano',
  'Processo',
  'Fornecedor',
  'CNPJ/CPF',
  'Objeto',
  'Entidade',
  'Secretaria',
  'Unidade',
  'Categoria',
  'Origem',
  'Modalidade',
  'Situação',
  'Início',
  'Término',
];

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let s = String(value);
  // Evita fórmula ao abrir no Excel (injeção CSV).
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Decimal com vírgula, como o Excel em português espera. */
const ptDecimal = (v: string | null) => (v === null ? null : v.replace('.', ','));

function toCsv(rows: ReturnType<typeof toContractSummary>[], showValues: boolean): string {
  const header = showValues ? [...CSV_HEADER, 'Valor global', 'Valor vigente'] : CSV_HEADER;
  const lines = rows.map((c) => {
    const cells: (string | number | null)[] = [
      c.number,
      c.year,
      c.processNumber,
      c.supplier.name,
      c.supplier.document,
      c.object,
      c.organization.name,
      c.secretariat?.name ?? null,
      c.managingUnit?.name ?? null,
      c.category.name,
      PROCUREMENT_ORIGINS[c.procurementOrigin],
      c.biddingModality ? BIDDING_MODALITIES[c.biddingModality] : null,
      c.isExpired ? 'Vencido' : CONTRACT_STATUS[c.status],
      c.startsOn,
      c.endsOn,
    ];
    if (showValues) cells.push(ptDecimal(c.globalValue), ptDecimal(c.currentValue));
    return cells.map(csvCell).join(';');
  });
  return [header.join(';'), ...lines].join('\r\n') + '\r\n';
}
