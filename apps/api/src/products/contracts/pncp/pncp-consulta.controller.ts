import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  type PncpEnvironmentName,
  type PncpImportCandidate,
  type PncpImportResult,
  type PncpPublishedContractView,
  type PncpPublishedList,
  type PncpPurchaseLookup,
  pncpImportSchema,
  pncpPublishedQuerySchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import {
  type PncpPublishedContract,
  parsePncpContract,
  parsePncpControlNumber,
  parsePncpPurchase,
  pncpPortalUrl,
  procurementFromModality,
} from '@nexmind/shared/pncp';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess, uuidList } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { PncpPublicClient } from './pncp-public.client';
import { pncpEnvironment } from './pncp-settings.controller';

export const PNCP_CONSULT = 'contracts:pncp:consult';
export const PNCP_IMPORT = 'contracts:pncp:import';

const purchaseParams = z.object({
  cnpj: z
    .string()
    .transform((v) => v.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())
    .pipe(z.string().regex(/^[0-9A-Z]{12}\d{2}$/, 'CNPJ inválido')),
  year: z.coerce.number().int().min(1990).max(2200),
  sequence: z.coerce.number().int().min(1).max(999999),
});

/** Lista de texto sem vírgulas (CNPJ, número de controle, documento) como parâmetro único. */
const textList = (values: string[]) => sql`string_to_array(${values.join(',')}, ',')::text[]`;
const ymd = (iso: string) => iso.replaceAll('-', '');
const normNumber = (v: string) =>
  v
    .replace(/[^0-9A-Za-z]/g, '')
    .replace(/^0+/, '')
    .toUpperCase();

/**
 * Consulta ao PNCP e importação de contratos publicados por outro sistema (fase 11, entrega 3).
 * Só leitura pública: contratação, contratos de uma contratação e API de Consultas (produção).
 * A importação cria o contrato como rascunho ou vincula a um contrato existente; nada é enviado
 * ao PNCP.
 */
@ApiTags('Integração PNCP')
@Controller({ path: 'pncp', version: '1' })
@RequireModule('contracts.pncp')
export class PncpConsultaController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly pncp: PncpPublicClient,
    private readonly access: AccessService,
    private readonly contracts: ContractAccess,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly timeline: ContractTimeline,
  ) {}

  /** Contratação no PNCP e os contratos já publicados nela (vínculo e importação). */
  @Get('purchases/:cnpj/:year/:sequence')
  @RequirePermission(PNCP_CONSULT)
  async purchase(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param() raw: Record<string, string>,
  ): Promise<PncpPurchaseLookup> {
    const p = parseInput(purchaseParams, raw);
    const env = await this.tenantDb.run(tenant, (tx) => pncpEnvironment(tx));
    const base = `/v1/orgaos/${p.cnpj}`;
    const purchase = parsePncpPurchase(
      await this.pncp.get(env, `${base}/compras/${p.year}/${p.sequence}`),
    );
    if (!purchase) {
      throw new ProblemException(
        'notFound',
        `Contratação ${p.cnpj}-1-${String(p.sequence).padStart(6, '0')}/${p.year} não encontrada no PNCP (${env}).`,
      );
    }
    const list = await this.pncp.get(env, `${base}/contratos/contratacao/${p.year}/${p.sequence}`);
    const contracts = (Array.isArray(list) ? list : [])
      .map(parsePncpContract)
      .filter((c): c is PncpPublishedContract => !!c);
    const candidates = await this.tenantDb.run(tenant, (tx) => this.match(tx, env, contracts));
    return {
      environment: env,
      purchase: {
        ...purchase,
        portalUrl: pncpPortalUrl(env, 'editais', purchase.cnpj, purchase.year, purchase.sequence),
      },
      contracts: candidates,
    };
  }

  /** Contratos publicados por uma entidade do cliente num período (API de Consultas, produção). */
  @Get('published-contracts')
  @RequirePermission(PNCP_CONSULT)
  async published(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: Record<string, string>,
  ): Promise<PncpPublishedList> {
    const q = parseInput(pncpPublishedQuerySchema, raw);
    const cnpj = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ cnpj: string }>(
        sql`select cnpj from core.organizations where id = ${q.organizationId}`,
      );
      return rows[0]?.cnpj;
    });
    if (!cnpj) throw new ProblemException('notFound', 'Entidade não encontrada.');
    const out = (await this.pncp.consulta('/v1/contratos', {
      dataInicial: ymd(q.from),
      dataFinal: ymd(q.to),
      cnpjOrgao: cnpj,
      pagina: q.page,
      tamanhoPagina: 50,
    })) as { data?: unknown[]; totalRegistros?: number; totalPaginas?: number } | null;
    const contracts = (out?.data ?? [])
      .map(parsePncpContract)
      .filter((c): c is PncpPublishedContract => !!c);
    const items = await this.tenantDb.run(tenant, (tx) => this.match(tx, 'producao', contracts));
    return {
      environment: 'producao',
      page: q.page,
      totalPages: out?.totalPaginas ?? (items.length ? 1 : 0),
      total: out?.totalRegistros ?? items.length,
      items,
    };
  }

  /**
   * Importa contratos publicados: vincula a um contrato local ou cria um rascunho. Cada item é
   * relido no PNCP na hora (nada vem do navegador além do número de controle) e tratado numa
   * transação própria: um item com problema não desfaz os outros.
   */
  @Post('import/contracts')
  @RequirePermission(PNCP_IMPORT)
  async importContracts(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpImportResult> {
    const body = parseBody(pncpImportSchema, raw);
    const env = body.environment;
    const results: PncpImportResult['items'] = [];
    for (const item of body.items) {
      const ref = parsePncpControlNumber(item.controlNumber)!;
      try {
        const remote = parsePncpContract(
          await this.pncp.get(env, `/v1/orgaos/${ref.cnpj}/contratos/${ref.year}/${ref.sequence}`),
        );
        if (!remote) throw new ProblemException('notFound', 'contrato não encontrado no PNCP');
        let modalityId: number | null = null;
        if (remote.purchase && item.action === 'create') {
          const purchase = parsePncpPurchase(
            await this.pncp.get(
              env,
              `/v1/orgaos/${remote.purchase.cnpj}/compras/${remote.purchase.year}/${remote.purchase.sequence}`,
            ),
          );
          modalityId = purchase?.modalityId ?? null;
        }
        const out = await this.tenantDb.run(tenant, (tx) =>
          item.action === 'link'
            ? this.link(tx, tenant, env, remote, item.contractId)
            : this.create(tx, tenant, env, remote, item.categoryId, modalityId),
        );
        results.push({ controlNumber: item.controlNumber, ok: true, action: item.action, ...out });
      } catch (err) {
        results.push({
          controlNumber: item.controlNumber,
          ok: false,
          action: item.action,
          contractId: null,
          supplierCreated: false,
          message:
            err instanceof ProblemException
              ? (err.detail ?? err.message)
              : 'não foi possível importar este contrato',
        });
      }
    }
    return { items: results };
  }

  // ---------------------------------------------------------------------------- internos

  private view(env: PncpEnvironmentName, c: PncpPublishedContract): PncpPublishedContractView {
    return {
      controlNumber: c.controlNumber,
      cnpj: c.cnpj,
      year: c.year,
      sequence: c.sequence,
      purchaseControlNumber: c.purchaseControlNumber,
      purchase: c.purchase,
      number: c.number,
      process: c.process,
      typeId: c.typeId,
      typeName: c.typeName,
      supplierDocument: c.supplierDocument,
      supplierPersonType: c.supplierPersonType,
      supplierName: c.supplierName,
      object: c.object,
      globalValue: c.globalValue,
      signedOn: c.signedOn,
      startsOn: c.startsOn,
      endsOn: c.endsOn,
      publishedAt: c.publishedAt,
      portalUrl: pncpPortalUrl(env, 'contratos', c.cnpj, c.year, c.sequence),
    };
  }

  /** Situação de cada contrato publicado em relação ao que já existe no NexContratos. */
  private async match(
    tx: Transaction,
    env: PncpEnvironmentName,
    list: PncpPublishedContract[],
  ): Promise<PncpImportCandidate[]> {
    if (list.length === 0) return [];
    const cnpjs = [...new Set(list.map((c) => c.cnpj))];
    const { rows: orgs } = await tx.execute<{ id: string; cnpj: string }>(
      sql`select id, cnpj from core.organizations where cnpj = any(${textList(cnpjs)})`,
    );
    const orgByCnpj = new Map(orgs.map((o) => [o.cnpj, o.id]));
    const controls = list.map((c) => c.controlNumber);
    const { rows: linked } = await tx.execute<{ control: string; id: string; number: string }>(sql`
      select coalesce(r.control_number, c.pncp_control_number) as control, c.id, c.number
      from contracts.contracts c
      left join contracts.pncp_records r
        on r.tenant_id = c.tenant_id and r.contract_id = c.id and r.record_type = 'contrato'
          and r.status = 'ativo' and r.environment = ${env}
      where c.deleted_at is null
        and (r.control_number = any(${textList(controls)})
          or c.pncp_control_number = any(${textList(controls)}))`);
    const linkedBy = new Map(linked.map((l) => [l.control, l]));
    const orgIds = orgs.map((o) => o.id);
    const { rows: locals } = orgIds.length
      ? await tx.execute<{
          id: string;
          number: string;
          year: number;
          organization_id: string;
          supplier_document: string;
        }>(sql`
          select c.id, c.number, c.year, c.organization_id, s.document as supplier_document
          from contracts.contracts c join contracts.suppliers s
            on s.tenant_id = c.tenant_id and s.id = c.supplier_id
          where c.deleted_at is null and c.organization_id = any(${uuidList(orgIds)})
            and c.pncp_control_number is null`)
      : { rows: [] };
    const docs = [...new Set(list.map((c) => c.supplierDocument).filter((d): d is string => !!d))];
    const { rows: suppliers } = docs.length
      ? await tx.execute<{ id: string; document: string }>(sql`
          select id, document from contracts.suppliers
          where deleted_at is null and document = any(${textList(docs)})`)
      : { rows: [] };
    const supplierBy = new Map(suppliers.map((s) => [s.document, s.id]));

    return list.map((c) => {
      const organizationId = orgByCnpj.get(c.cnpj) ?? null;
      const base = {
        contract: this.view(env, c),
        organizationId,
        supplierId: (c.supplierDocument && supplierBy.get(c.supplierDocument)) || null,
      };
      const already = linkedBy.get(c.controlNumber);
      if (already) {
        return {
          ...base,
          status: 'vinculado' as const,
          localContractId: already.id,
          localContractNumber: already.number,
        };
      }
      if (!organizationId) {
        return {
          ...base,
          status: 'fora_do_cliente' as const,
          localContractId: null,
          localContractNumber: null,
        };
      }
      const local = locals.find(
        (l) =>
          l.organization_id === organizationId &&
          l.year === c.year &&
          normNumber(l.number) === normNumber(c.number) &&
          (!c.supplierDocument || l.supplier_document === c.supplierDocument),
      );
      return local
        ? {
            ...base,
            status: 'correspondente' as const,
            localContractId: local.id,
            localContractNumber: local.number,
          }
        : { ...base, status: 'novo' as const, localContractId: null, localContractNumber: null };
    });
  }

  private async assertNotLinked(tx: Transaction, env: string, control: string): Promise<void> {
    const { rows } = await tx.execute<{ number: string }>(sql`
      select c.number from contracts.contracts c
      where c.deleted_at is null and (c.pncp_control_number = ${control} or exists (
        select 1 from contracts.pncp_records r where r.contract_id = c.id
          and r.record_type = 'contrato' and r.status = 'ativo' and r.environment = ${env}
          and r.control_number = ${control}))
      limit 1`);
    if (rows[0]) {
      throw new ProblemException(
        'conflict',
        `já vinculado ao contrato ${rows[0].number}; não foi importado de novo`,
      );
    }
  }

  private async organizationOf(tx: Transaction, cnpj: string): Promise<string> {
    const { rows } = await tx.execute<{ id: string }>(
      sql`select id from core.organizations where cnpj = ${cnpj}`,
    );
    if (!rows[0]) {
      throw new ProblemException(
        'validation',
        'o órgão deste contrato não é uma entidade do cliente',
      );
    }
    return rows[0].id;
  }

  /** Grava o vínculo: número de controle, link e referência da contratação, e o registro. */
  private async record(
    tx: Transaction,
    tenant: TenantRequestContext,
    env: PncpEnvironmentName,
    contractId: string,
    organizationId: string,
    c: PncpPublishedContract,
  ): Promise<void> {
    const url = pncpPortalUrl(env, 'contratos', c.cnpj, c.year, c.sequence);
    await tx.execute(sql`
      update contracts.contracts set
        pncp_control_number = ${c.controlNumber},
        pncp_url = ${url},
        pncp_purchase_cnpj = coalesce(pncp_purchase_cnpj, ${c.purchase?.cnpj ?? null}),
        pncp_purchase_year = coalesce(pncp_purchase_year, ${c.purchase?.year ?? null}::int),
        pncp_purchase_sequence = coalesce(pncp_purchase_sequence, ${c.purchase?.sequence ?? null}::int),
        updated_by = ${tenant.userId}
      where id = ${contractId}`);
    await tx.execute(sql`
      insert into contracts.pncp_records
        (tenant_id, environment, record_type, entity_key, organization_id, contract_id, cnpj, year,
         sequence, control_number, url, published_at, imported, last_checked_at, created_by,
         updated_by)
      values (${tenant.tenantId}, ${env}, 'contrato', ${`contrato:${contractId}`},
        ${organizationId}, ${contractId}, ${c.cnpj}, ${c.year}, ${c.sequence}, ${c.controlNumber},
        ${url}, ${c.publishedAt ? new Date(c.publishedAt) : new Date()}, true, now(),
        ${tenant.userId}, ${tenant.userId})`);
    await this.timeline.record(
      tx,
      tenant,
      contractId,
      'published',
      `Publicação no PNCP vinculada (${c.controlNumber})`,
      { controlNumber: c.controlNumber, environment: env, imported: true },
    );
  }

  private async link(
    tx: Transaction,
    tenant: TenantRequestContext,
    env: PncpEnvironmentName,
    c: PncpPublishedContract,
    contractId: string,
  ): Promise<{ contractId: string; supplierCreated: boolean; message: string }> {
    await this.assertNotLinked(tx, env, c.controlNumber);
    const organizationId = await this.organizationOf(tx, c.cnpj);
    const { rows } = await tx.execute<{
      organization_id: string;
      managing_unit_id: string | null;
      pncp_control_number: string | null;
    }>(sql`
      select organization_id, managing_unit_id, pncp_control_number from contracts.contracts
      where id = ${contractId} and deleted_at is null for update`);
    const local = rows[0];
    if (!local) throw new ProblemException('notFound', 'contrato local não encontrado');
    if (local.organization_id !== organizationId) {
      throw new ProblemException('validation', 'o contrato local é de outra entidade');
    }
    if (local.pncp_control_number) {
      throw new ProblemException('conflict', 'o contrato local já tem número de controle do PNCP');
    }
    await this.contracts.assertWriteScope(
      tx,
      tenant,
      'contracts:contract:update',
      local.organization_id,
      local.managing_unit_id,
    );
    await this.record(tx, tenant, env, contractId, organizationId, c);
    await this.audit.record(tx, tenant, {
      action: 'pncp.contract.linked',
      entityType: 'contract',
      entityId: contractId,
      after: { controlNumber: c.controlNumber, environment: env },
    });
    return { contractId, supplierCreated: false, message: 'vinculado ao contrato existente' };
  }

  private async create(
    tx: Transaction,
    tenant: TenantRequestContext,
    env: PncpEnvironmentName,
    c: PncpPublishedContract,
    categoryId: string,
    modalityId: number | null,
  ): Promise<{ contractId: string; supplierCreated: boolean; message: string }> {
    await this.assertNotLinked(tx, env, c.controlNumber);
    const organizationId = await this.organizationOf(tx, c.cnpj);
    const missing = [
      !c.startsOn && 'início da vigência',
      !c.endsOn && 'fim da vigência',
      !c.globalValue && 'valor global',
      c.object.length < 10 && 'objeto',
      !c.supplierDocument && 'fornecedor',
    ].filter(Boolean);
    if (missing.length) {
      throw new ProblemException(
        'validation',
        `dados ausentes no PNCP (${missing.join(', ')}); cadastre este contrato manualmente`,
      );
    }
    if (c.supplierPersonType === 'PE') {
      throw new ProblemException(
        'validation',
        'fornecedor estrangeiro: cadastre o fornecedor e o contrato manualmente',
      );
    }
    const { rows: unit } = await tx.execute<{ id: string }>(sql`
      select id from core.organizational_units
      where organization_id = ${organizationId} and pncp_unit_code = ${c.unitCode ?? ''}
      limit 1`);
    const managingUnitId = unit[0]?.id ?? null;
    await this.contracts.assertWriteScope(
      tx,
      tenant,
      'contracts:contract:create',
      organizationId,
      managingUnitId,
    );
    const { rows: category } = await tx.execute<{ id: string }>(
      sql`select id from contracts.contract_categories where id = ${categoryId} and active`,
    );
    if (!category[0]) throw new ProblemException('validation', 'categoria inválida');

    const document = c.supplierDocument!;
    const { rows: found } = await tx.execute<{ id: string }>(sql`
      select id from contracts.suppliers where document = ${document} and deleted_at is null
      limit 1`);
    let supplierId = found[0]?.id;
    let supplierCreated = false;
    if (!supplierId) {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      if (!perms.has('contracts:supplier:create')) {
        throw new ProblemException(
          'permissionDenied',
          'fornecedor não cadastrado e você não tem permissão para cadastrá-lo',
        );
      }
      const personType = c.supplierPersonType === 'PF' || document.length === 11 ? 'pf' : 'pj';
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.suppliers (tenant_id, person_type, document, name, notes,
          created_by, updated_by)
        values (${tenant.tenantId}, ${personType}, ${document},
          ${(c.supplierName ?? document).slice(0, 300)},
          ${'Cadastrado na importação do PNCP; complete os dados.'},
          ${tenant.userId}, ${tenant.userId})
        returning id`);
      supplierId = rows[0]!.id;
      supplierCreated = true;
      await this.audit.record(tx, tenant, {
        action: 'supplier.created',
        entityType: 'supplier',
        entityId: supplierId,
        after: { document, name: c.supplierName, source: 'pncp' },
      });
    }

    const { rows: mapped } = await tx.execute<{ local_value: string }>(sql`
      select local_value from contracts.pncp_domain_mappings
      where domain = 'tipo_contrato' and pncp_code = ${c.typeId ?? ''}
      order by local_value limit 1`);
    const procurement = procurementFromModality(modalityId);
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.contracts
        (tenant_id, organization_id, managing_unit_id, supplier_id, number, year, process_number,
         instrument_type, object, category_id, procurement_origin, bidding_modality, global_value,
         signed_on, starts_on, ends_on, notes, created_by, updated_by)
      values (${tenant.tenantId}, ${organizationId}, ${managingUnitId}, ${supplierId},
        ${c.number.slice(0, 30)}, ${c.year}, ${c.process?.slice(0, 60) ?? null},
        ${mapped[0]?.local_value ?? 'contrato'}, ${c.object.slice(0, 2000)}, ${categoryId},
        ${procurement.origin}, ${procurement.modality}, ${c.globalValue}, ${c.signedOn},
        ${c.startsOn}, ${c.endsOn},
        ${`Importado do PNCP (${c.controlNumber}). Revise os dados antes de ativar.`},
        ${tenant.userId}, ${tenant.userId})
      returning id`);
    const contractId = rows[0]!.id;
    await this.audit.record(tx, tenant, {
      action: 'contract.created',
      entityType: 'contract',
      entityId: contractId,
      after: { source: 'pncp', controlNumber: c.controlNumber, environment: env },
    });
    await this.timeline.record(
      tx,
      tenant,
      contractId,
      'created',
      'Contrato importado do PNCP como rascunho',
      { number: c.number, controlNumber: c.controlNumber },
    );
    await this.outbox.publish(tx, tenant, 'contracts.contract.created', { contractId });
    await this.record(tx, tenant, env, contractId, organizationId, c);
    return {
      contractId,
      supplierCreated,
      message: supplierCreated
        ? 'rascunho criado e fornecedor cadastrado com os dados do PNCP'
        : 'rascunho criado',
    };
  }
}
