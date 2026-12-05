import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  cancellationCreateSchema,
  contractPriceRegistrationSchema,
  priceRevisionCreateSchema,
  reallocationCreateSchema,
  type ContractPriceRegistrationLink,
  type ContractPriceRegistrationResult,
  type PrDerivedContract,
  type PrStatus,
  type PrWriteResult,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess, uuidList } from '../contract-access.service';
import { todayLocal } from '../inspection/record-history';
import {
  PR_READ,
  PR_REQUEST_CREATE,
  PR_VALUE_READ,
  PriceRegistrationAccess,
  type LockedRegistration,
  prGuard,
} from './shared';
import { brDate, createRequest, fmt, requestImpediments, units } from './request-shared';

const CONTRACT_UPDATE = 'contracts:contract:update';

/**
 * Procedimentos da ata além da adesão (fase 08, entrega 4) e a contratação decorrente:
 * remanejamento de quantidades (Decreto 11.462/2023, art. 30), revisão de preço (arts. 25 a 27),
 * cancelamento do registro do fornecedor (arts. 28 e 29) e o vínculo do contrato com a ata. A
 * instrução e a decisão seguem as ações comuns dos procedimentos (`/pr-requests/:id/actions`).
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationProceduresController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: PriceRegistrationAccess,
    private readonly contracts: ContractAccess,
  ) {}

  /** Remanejamento: só o gerenciador conduz; quem cede é gerenciador ou participante. */
  @Post('price-registrations/:id/reallocations')
  @RequirePermission(PR_REQUEST_CREATE)
  createReallocation(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(reallocationCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_REQUEST_CREATE);
      this.assertManager(pr, 'O remanejamento é autorizado pelo órgão gerenciador (art. 30).');
      const keys = body.lines.map((l) => `${l.itemId}:${l.fromPartyId}:${l.partyId}`);
      if (new Set(keys).size !== keys.length) {
        fieldError('lines', 'item repetido com o mesmo órgão que cede e que recebe');
      }
      await this.assertItems(
        tx,
        id,
        body.lines.map((l) => l.itemId),
      );
      const partyIds = [...new Set(body.lines.flatMap((l) => [l.fromPartyId, l.partyId]))];
      const { rows: parties } = await tx.execute<{ id: string; kind: string; active: boolean }>(
        sql`
          select id, kind, active from contracts.price_registration_parties
          where price_registration_id = ${id} and id = any(${uuidList(partyIds)})`,
      );
      const byId = new Map(parties.map((p) => [p.id, p]));
      const { rows: meta } = await tx.execute<{ allows_accession: boolean }>(sql`
        select allows_accession from contracts.price_registrations where id = ${id}`);
      for (const l of body.lines) {
        const from = byId.get(l.fromPartyId);
        const to = byId.get(l.partyId);
        if (!from || !to) fieldError('lines', 'órgão que não é parte desta ata');
        if (!from.active || !to.active) fieldError('lines', 'órgão inativo na ata');
        if (from.kind === 'nao_participante') {
          fieldError(
            'lines',
            'só gerenciador ou participante cede quantidade (Decreto 11.462/2023, art. 30, § 1º)',
          );
        }
        if (to.kind === 'nao_participante' && !meta[0]!.allows_accession) {
          fieldError('lines', 'a ata não admite não participantes: remaneje entre participantes');
        }
      }
      const req = await createRequest(tx, tenant, {
        registrationId: id,
        track: 'remanejamento',
        description: body.description,
        justification: body.justification,
        legalBasis: body.legalBasis ?? 'Decreto 11.462/2023, art. 30',
        requestedOn: body.requestedOn,
        label: 'Remanejamento',
      });
      for (const [i, l] of body.lines.entries()) {
        await prGuard(
          tx.execute(sql`
            insert into contracts.price_registration_request_lines
              (tenant_id, price_registration_id, request_id, position, item_id, party_id,
               from_party_id, requested_quantity, notes, created_by, updated_by)
            values (${tenant.tenantId}, ${id}, ${req.id}, ${i + 1}, ${l.itemId}, ${l.partyId},
              ${l.fromPartyId}, ${l.requestedQuantity}, ${l.notes ?? null}, ${tenant.userId},
              ${tenant.userId})`),
        );
      }
      const warnings = await this.availabilityWarnings(tx, req.id);
      const impediments = await requestImpediments(tx, tenant.tenantId, req.id);
      await tx.execute(sql`
        update contracts.price_registration_requests
        set impediments = ${JSON.stringify(impediments)}::jsonb where id = ${req.id}`);
      await this.audit.record(tx, tenant, {
        action: 'pr_request.created',
        entityType: 'pr_request',
        entityId: req.id,
        after: { priceRegistrationId: id, track: 'remanejamento', ...body },
      });
      return { id: req.id, warnings: [...warnings, ...impediments.map((i) => i.message)] };
    });
  }

  /** Revisão de preço dos itens de um fornecedor registrado. */
  @Post('price-registrations/:id/price-revisions')
  @RequirePermission(PR_REQUEST_CREATE)
  createPriceRevision(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(priceRevisionCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_REQUEST_CREATE);
      this.assertManager(pr, 'A revisão de preço é conduzida pelo órgão gerenciador (art. 25).');
      if (!['vigente', 'suspensa'].includes(pr.status)) {
        throw new ProblemException('invalidState', 'Só ata vigente ou suspensa tem preço revisto.');
      }
      await this.assertSupplier(tx, id, body.registrationSupplierId);
      const items = await this.assertItems(
        tx,
        id,
        body.lines.map((l) => l.itemId),
        body.registrationSupplierId,
        true,
      );
      const today = await todayLocal(tx);
      const { rows: prices } = await tx.execute<{ id: string; number: number; price: string }>(
        sql`
          select i.id, i.number,
            contracts.pr_item_price_on(i.tenant_id, i.id, ${today}::date)::text as price
          from contracts.price_registration_items i where i.id = any(${uuidList(items)})`,
      );
      const current = new Map(prices.map((p) => [p.id, p]));
      const warnings: string[] = [];
      for (const l of body.lines) {
        const c = current.get(l.itemId)!;
        if (units(l.requestedUnitPrice) === units(c.price)) {
          fieldError('lines', `item ${c.number}: o preço pedido é igual ao vigente`);
        }
        if (units(l.requestedUnitPrice) > units(c.price) && !l.marketUnitPrice) {
          warnings.push(
            `Item ${c.number}: aumento pedido sem preço de mercado; ele será exigido na decisão.`,
          );
        }
      }
      const req = await createRequest(tx, tenant, {
        registrationId: id,
        track: 'revisao_preco',
        description: body.description,
        justification: body.justification,
        legalBasis: body.legalBasis ?? 'Decreto 11.462/2023, arts. 25 a 27',
        requestedOn: body.requestedOn,
        registrationSupplierId: body.registrationSupplierId,
        label: 'Revisão de preço',
      });
      for (const [i, l] of body.lines.entries()) {
        await prGuard(
          tx.execute(sql`
            insert into contracts.price_registration_request_lines
              (tenant_id, price_registration_id, request_id, position, item_id,
               requested_unit_price, market_unit_price, notes, created_by, updated_by)
            values (${tenant.tenantId}, ${id}, ${req.id}, ${i + 1}, ${l.itemId},
              ${l.requestedUnitPrice}, ${l.marketUnitPrice ?? null}, ${l.notes ?? null},
              ${tenant.userId}, ${tenant.userId})`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'pr_request.created',
        entityType: 'pr_request',
        entityId: req.id,
        after: { priceRegistrationId: id, track: 'revisao_preco', ...body },
      });
      return { id: req.id, warnings };
    });
  }

  /** Cancelamento do registro do fornecedor; sem itens, alcança todos os itens ativos dele. */
  @Post('price-registrations/:id/cancellations')
  @RequirePermission(PR_REQUEST_CREATE)
  createCancellation(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(cancellationCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_REQUEST_CREATE);
      this.assertManager(pr, 'O cancelamento do registro é do órgão gerenciador (art. 28).');
      if (!['vigente', 'suspensa'].includes(pr.status)) {
        throw new ProblemException(
          'invalidState',
          'Só ata vigente ou suspensa tem registro cancelado.',
        );
      }
      await this.assertSupplier(tx, id, body.registrationSupplierId);
      let itemIds = body.itemIds;
      if (itemIds.length === 0) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          select id from contracts.price_registration_items
          where price_registration_id = ${id} and registration_supplier_id = ${body.registrationSupplierId}
            and status <> 'cancelado'
          order by number`);
        itemIds = rows.map((r) => r.id);
        if (itemIds.length === 0) fieldError('itemIds', 'o fornecedor não tem item a cancelar');
      } else {
        if (new Set(itemIds).size !== itemIds.length) fieldError('itemIds', 'item repetido');
        await this.assertItems(tx, id, itemIds, body.registrationSupplierId, false);
      }
      const { rows: open } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.price_registration_requests
        where price_registration_id = ${id} and track = 'cancelamento'
          and registration_supplier_id = ${body.registrationSupplierId}
          and status in ('em_instrucao', 'aguardando_gerenciador', 'aguardando_fornecedor', 'aguardando_decisao')`);
      if (open[0]!.n > 0) {
        throw new ProblemException(
          'invalidState',
          'Já há cancelamento em andamento para este fornecedor.',
        );
      }
      const req = await createRequest(tx, tenant, {
        registrationId: id,
        track: 'cancelamento',
        description: body.description,
        justification: body.justification,
        legalBasis: body.legalBasis ?? 'Decreto 11.462/2023, arts. 28 e 29',
        requestedOn: body.requestedOn,
        registrationSupplierId: body.registrationSupplierId,
        cancellationReason: body.cancellationReason,
        keepWithoutNewContracts: body.keepWithoutNewContracts,
        label: 'Cancelamento do registro',
      });
      for (const [i, itemId] of itemIds.entries()) {
        await prGuard(
          tx.execute(sql`
            insert into contracts.price_registration_request_lines
              (tenant_id, price_registration_id, request_id, position, item_id, created_by, updated_by)
            values (${tenant.tenantId}, ${id}, ${req.id}, ${i + 1}, ${itemId}, ${tenant.userId},
              ${tenant.userId})`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'pr_request.created',
        entityType: 'pr_request',
        entityId: req.id,
        after: { priceRegistrationId: id, track: 'cancelamento', ...body, itemIds },
      });
      return {
        id: req.id,
        warnings:
          body.cancellationReason === 'pedido_fornecedor'
            ? []
            : ['Notifique o fornecedor e registre a defesa antes de enviar para decisão.'],
      };
    });
  }

  /** Contratos decorrentes da ata, com a execução financeira de cada um. */
  @Get('price-registrations/:id/contracts')
  @RequirePermission(PR_READ)
  derivedContracts(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: PrDerivedContract[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.findVisible(tx, tenant, id);
      const visible = await this.contractVisibility(tx, tenant);
      const perms = await this.access.permissions(tx, tenant);
      const values = perms.has(PR_VALUE_READ);
      const { rows } = await tx.execute<{
        id: string;
        number: string;
        status: string;
        organization_name: string;
        supplier_name: string;
        signed_on: string | null;
        starts_on: string;
        request_id: string | null;
        party_name: string | null;
        global_value: string;
        committed_amount: string | null;
        liquidated_amount: string | null;
        paid_amount: string | null;
        over_price: number[] | null;
      }>(sql`
        select c.id, c.number, c.status, o.name as organization_name, s.name as supplier_name,
          c.signed_on::text as signed_on, c.starts_on::text as starts_on,
          c.price_registration_request_id as request_id,
          coalesce(po.name, pea.name) as party_name, c.global_value::text as global_value,
          fb.committed_amount::text, fb.liquidated_amount::text, fb.paid_amount::text,
          (select array_agg(i.number order by i.number)
           from contracts.contract_items ci
           join contracts.price_registration_items i on i.tenant_id = ci.tenant_id and i.id = ci.price_registration_item_id
           where ci.contract_id = c.id
             and ci.unit_price > contracts.pr_item_price_on(i.tenant_id, i.id, coalesce(c.signed_on, c.starts_on))
          ) as over_price
        from contracts.contracts c
        join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        left join contracts.price_registration_requests r
          on r.tenant_id = c.tenant_id and r.id = c.price_registration_request_id
        left join contracts.price_registration_parties p
          on p.tenant_id = c.tenant_id and p.price_registration_id = c.price_registration_id
          and (p.id = r.party_id or (r.id is null and p.organization_id = c.organization_id))
        left join core.organizations po on po.tenant_id = p.tenant_id and po.id = p.organization_id
        left join contracts.external_agencies pea on pea.tenant_id = p.tenant_id and pea.id = p.external_agency_id
        left join contracts.contract_financial_balances fb on fb.tenant_id = c.tenant_id and fb.contract_id = c.id
        where c.price_registration_id = ${id} and c.deleted_at is null and ${visible}
        order by coalesce(c.signed_on, c.starts_on) desc, c.number`);
      return {
        items: rows.map((r) => {
          const warnings: string[] = [];
          const signed = r.signed_on ?? r.starts_on;
          if (signed > pr.ends_on) {
            warnings.push(
              `Assinado depois do fim da vigência da ata (${brDate(pr.ends_on)}): confira a validade da contratação.`,
            );
          }
          if (r.over_price?.length) {
            warnings.push(
              `Item ${r.over_price.join(', ')} da ata com preço acima do registrado na data da assinatura.`,
            );
          }
          if (!r.party_name) {
            warnings.push('A entidade do contrato não é parte da ata nem tem adesão informada.');
          }
          return {
            id: r.id,
            number: r.number,
            status: r.status,
            organizationName: r.organization_name,
            supplierName: r.supplier_name,
            signedOn: r.signed_on,
            startsOn: r.starts_on,
            requestId: r.request_id,
            partyName: r.party_name,
            contractedValue: values ? r.global_value : null,
            committedValue: values ? (r.committed_amount ?? '0.00') : null,
            liquidatedValue: values ? (r.liquidated_amount ?? '0.00') : null,
            paidValue: values ? (r.paid_amount ?? '0.00') : null,
            warnings,
          };
        }),
      };
    });
  }

  /**
   * Liga o contrato em rascunho à ata e aos itens dela (ou desfaz o vínculo com
   * `priceRegistrationId: null`). O consumo do saldo acontece na aprovação do contrato.
   */
  /** Vínculo atual do contrato com a ata e os itens ligados. */
  @Get('contracts/:id/price-registration')
  @RequirePermission(PR_READ)
  contractLink(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractPriceRegistrationLink> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.contracts.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<{
        pr_id: string | null;
        number: string | null;
        year: number | null;
        status: string | null;
        request_id: string | null;
      }>(sql`
        select pr.id as pr_id, pr.number, pr.year, pr.status,
          c.price_registration_request_id as request_id
        from contracts.contracts c
        left join contracts.price_registrations pr
          on pr.tenant_id = c.tenant_id and pr.id = c.price_registration_id
        where c.id = ${id}`);
      const r = rows[0]!;
      const { rows: items } = await tx.execute<{
        contract_item_id: string;
        pr_item_id: string;
      }>(sql`
        select id as contract_item_id, price_registration_item_id as pr_item_id
        from contracts.contract_items
        where contract_id = ${id} and price_registration_item_id is not null
        order by position`);
      return {
        priceRegistration: r.pr_id
          ? {
              id: r.pr_id,
              number: r.number!,
              year: r.year!,
              status: r.status as PrStatus,
            }
          : null,
        requestId: r.request_id,
        items: items.map((i) => ({
          contractItemId: i.contract_item_id,
          priceRegistrationItemId: i.pr_item_id,
        })),
      };
    });
  }

  @Put('contracts/:id/price-registration')
  @RequirePermission(CONTRACT_UPDATE)
  linkContract(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ContractPriceRegistrationResult> {
    const body = parseBody(contractPriceRegistrationSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.contracts.lockForWrite(tx, tenant, id, CONTRACT_UPDATE);
      const { rows: cs } = await tx.execute<{
        status: string;
        organization_id: string;
        supplier_id: string;
        signed_on: string | null;
        starts_on: string;
        price_registration_id: string | null;
      }>(sql`
        select status, organization_id, supplier_id, signed_on::text as signed_on,
          starts_on::text as starts_on, price_registration_id
        from contracts.contracts where id = ${id}`);
      const c = cs[0]!;
      if (c.status !== 'draft') {
        throw new ProblemException(
          'invalidState',
          'O vínculo com a ata só muda enquanto o contrato está em rascunho.',
        );
      }
      await tx.execute(sql`
        update contracts.contract_items set price_registration_item_id = null,
          updated_by = ${tenant.userId}
        where contract_id = ${id} and price_registration_item_id is not null`);
      if (body.priceRegistrationId === null) {
        if (body.requestId || body.items.length) {
          fieldError('priceRegistrationId', 'informe a ata para ligar adesão e itens');
        }
        await tx.execute(sql`
          update contracts.contracts set price_registration_id = null,
            price_registration_request_id = null, updated_by = ${tenant.userId}
          where id = ${id}`);
        await this.audit.record(tx, tenant, {
          action: 'contract.price_registration_unlinked',
          entityType: 'contract',
          entityId: id,
          before: { priceRegistrationId: c.price_registration_id },
        });
        return { contractId: id, warnings: [] };
      }
      const prId = body.priceRegistrationId;
      const pr = await this.access.findVisible(tx, tenant, prId);
      if (pr.status !== 'vigente') {
        throw new ProblemException(
          'invalidState',
          pr.status === 'suspensa'
            ? 'A ata está suspensa: não recebe novas contratações.'
            : 'Só ata vigente dá origem a contrato.',
        );
      }
      const { rows: sup } = await tx.execute<{ id: string; status: string }>(sql`
        select id, status from contracts.price_registration_suppliers
        where price_registration_id = ${prId} and supplier_id = ${c.supplier_id}`);
      if (!sup[0]) fieldError('priceRegistrationId', 'o fornecedor do contrato não está na ata');
      if (sup[0].status !== 'ativo') {
        fieldError('priceRegistrationId', 'o registro do fornecedor na ata não está ativo');
      }
      const { rows: own } = await tx.execute<{ id: string; kind: string }>(sql`
        select id, kind from contracts.price_registration_parties
        where price_registration_id = ${prId} and organization_id = ${c.organization_id} and active`);
      let partyId: string;
      const warnings: string[] = [];
      if (body.requestId) {
        const { rows: reqs } = await tx.execute<{
          track: string;
          status: string;
          party_id: string;
          expires_on: string | null;
          party_org: string | null;
        }>(sql`
          select r.track, r.status, r.party_id, r.expires_on::text as expires_on,
            p.organization_id as party_org
          from contracts.price_registration_requests r
          join contracts.price_registration_parties p on p.tenant_id = r.tenant_id and p.id = r.party_id
          where r.id = ${body.requestId} and r.price_registration_id = ${prId}`);
        const r = reqs[0];
        if (!r || !['adesao_recebida', 'adesao_solicitada'].includes(r.track)) {
          fieldError('requestId', 'a adesão informada não é desta ata');
        }
        if (!['autorizada', 'contratada'].includes(r.status)) {
          fieldError('requestId', 'a adesão não está autorizada');
        }
        if (r.party_org !== c.organization_id) {
          fieldError('requestId', 'a adesão é de outro órgão');
        }
        const today = await todayLocal(tx);
        if (r.expires_on && r.expires_on < today) {
          fieldError('requestId', 'o prazo para contratar pela adesão terminou');
        }
        partyId = r.party_id;
      } else {
        if (!own[0]) {
          fieldError(
            'requestId',
            'a entidade do contrato não é parte da ata: informe a adesão autorizada',
          );
        }
        if (own[0].kind === 'nao_participante') {
          fieldError('requestId', 'órgão não participante contrata pela adesão: informe-a');
        }
        partyId = own[0].id;
      }
      await tx.execute(sql`
        update contracts.contracts set price_registration_id = ${prId},
          price_registration_request_id = ${body.requestId ?? null}, updated_by = ${tenant.userId}
        where id = ${id}`);
      const contractItems = [...new Set(body.items.map((i) => i.contractItemId))];
      if (contractItems.length !== body.items.length) {
        fieldError('items', 'item do contrato repetido');
      }
      const prItems = [...new Set(body.items.map((i) => i.priceRegistrationItemId))];
      if (prItems.length !== body.items.length) {
        fieldError('items', 'cada item da ata liga um só item do contrato');
      }
      if (body.items.length > 0) {
        const { rows: cis } = await tx.execute<{
          id: string;
          position: number;
          unit: string;
          quantity: string;
          unit_price: string;
        }>(sql`
          select id, position, unit, quantity::text, unit_price::text from contracts.contract_items
          where contract_id = ${id} and id = any(${uuidList(contractItems)})`);
        if (cis.length !== contractItems.length) fieldError('items', 'item que não é do contrato');
        await this.assertItems(tx, prId, prItems, sup[0].id, false);
        const signedOn = c.signed_on ?? c.starts_on;
        const { rows: pis } = await tx.execute<{
          id: string;
          number: number;
          unit: string;
          price: string;
          available: string;
        }>(sql`
          select i.id, i.number, i.unit,
            contracts.pr_item_price_on(i.tenant_id, i.id, ${signedOn}::date)::text as price,
            coalesce(pb.available, 0)::text as available
          from contracts.price_registration_items i
          left join contracts.price_registration_party_balances pb
            on pb.tenant_id = i.tenant_id and pb.item_id = i.id and pb.party_id = ${partyId}
          where i.id = any(${uuidList(prItems)})`);
        const ci = new Map(cis.map((x) => [x.id, x]));
        const pi = new Map(pis.map((x) => [x.id, x]));
        for (const link of body.items) {
          const a = ci.get(link.contractItemId)!;
          const b = pi.get(link.priceRegistrationItemId)!;
          await prGuard(
            tx.execute(sql`
              update contracts.contract_items
              set price_registration_item_id = ${b.id}, updated_by = ${tenant.userId}
              where id = ${a.id}`),
          );
          if (a.unit.trim().toLowerCase() !== b.unit.trim().toLowerCase()) {
            warnings.push(
              `Item ${a.position} do contrato em "${a.unit}", item ${b.number} da ata em "${b.unit}".`,
            );
          }
          if (units(a.unit_price) > units(b.price)) {
            warnings.push(
              `Item ${a.position} do contrato: preço ${fmt(a.unit_price)} acima do registrado na ata (${fmt(b.price)}) na data da assinatura.`,
            );
          }
          if (units(a.quantity) > units(b.available)) {
            warnings.push(
              `Item ${a.position} do contrato: quantidade ${fmt(a.quantity)} acima do saldo disponível do órgão no item ${b.number} da ata (${fmt(b.available)}); a aprovação será recusada.`,
            );
          }
        }
      } else {
        warnings.push('Nenhum item ligado: o contrato não consome saldo da ata na aprovação.');
      }
      if ((c.signed_on ?? c.starts_on) > pr.ends_on) {
        warnings.push(
          `A data de assinatura passa do fim da vigência da ata (${brDate(pr.ends_on)}).`,
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'contract.price_registration_linked',
        entityType: 'contract',
        entityId: id,
        before: { priceRegistrationId: c.price_registration_id },
        after: body as unknown as Record<string, unknown>,
      });
      return { contractId: id, warnings };
    });
  }

  // -----------------------------------------------------------------------------------------

  private assertManager(pr: LockedRegistration, message: string) {
    if (pr.role !== 'gerenciador') throw new ProblemException('invalidState', message);
    if (pr.status === 'rascunho') {
      throw new ProblemException('invalidState', 'A ata ainda está em rascunho.');
    }
    if (!['vigente', 'suspensa'].includes(pr.status)) {
      throw new ProblemException('invalidState', 'A ata não está mais vigente.');
    }
  }

  private async assertSupplier(tx: Transaction, registrationId: string, id: string) {
    const { rows } = await tx.execute<{ status: string }>(sql`
      select status from contracts.price_registration_suppliers
      where id = ${id} and price_registration_id = ${registrationId}`);
    if (!rows[0]) fieldError('registrationSupplierId', 'fornecedor que não é desta ata');
    if (rows[0].status === 'cancelado') {
      fieldError('registrationSupplierId', 'o registro do fornecedor já está cancelado');
    }
  }

  /**
   * Itens da ata (do fornecedor, se informado). `activeOnly` recusa item suspenso ou cancelado;
   * sem ele, recusa só o cancelado.
   */
  private async assertItems(
    tx: Transaction,
    registrationId: string,
    itemIds: string[],
    registrationSupplierId?: string,
    activeOnly = true,
  ): Promise<string[]> {
    const ids = [...new Set(itemIds)];
    const { rows } = await tx.execute<{
      id: string;
      number: number;
      status: string;
      registration_supplier_id: string;
    }>(sql`
      select id, number, status, registration_supplier_id from contracts.price_registration_items
      where price_registration_id = ${registrationId} and id = any(${uuidList(ids)})`);
    if (rows.length !== ids.length) fieldError('lines', 'item que não é desta ata');
    for (const r of rows) {
      if (registrationSupplierId && r.registration_supplier_id !== registrationSupplierId) {
        fieldError('lines', `o item ${r.number} é de outro fornecedor`);
      }
      if (r.status === 'cancelado' || (activeOnly && r.status !== 'ativo')) {
        fieldError('lines', `o item ${r.number} está ${r.status}`);
      }
    }
    return ids;
  }

  /** Aviso quando quem cede não tem saldo bastante hoje (o livro recusa na autorização). */
  private async availabilityWarnings(tx: Transaction, requestId: string): Promise<string[]> {
    const { rows } = await tx.execute<{ number: number; requested: string; available: string }>(
      sql`
        select i.number, l.requested_quantity::text as requested,
          coalesce(pb.available, 0)::text as available
        from contracts.price_registration_request_lines l
        join contracts.price_registration_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
        left join contracts.price_registration_party_balances pb
          on pb.tenant_id = l.tenant_id and pb.item_id = l.item_id and pb.party_id = l.from_party_id
        where l.request_id = ${requestId} and l.requested_quantity > coalesce(pb.available, 0)
        order by l.position`,
    );
    return rows.map(
      (r) =>
        `Item ${r.number}: o órgão que cede tem ${fmt(r.available)} disponível, menos que os ${fmt(r.requested)} pedidos.`,
    );
  }

  /** Contratos que o usuário enxerga; sem permissão de leitura de contratos, nenhum. */
  private async contractVisibility(tx: Transaction, tenant: TenantRequestContext): Promise<SQL> {
    try {
      return (await this.contracts.visibility(tx, tenant)).where;
    } catch (e) {
      if (e instanceof ProblemException) return sql`false`;
      throw e;
    }
  }
}
