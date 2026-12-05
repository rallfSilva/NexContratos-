import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  PR_IMPORT_COLUMNS,
  prItemImportSchema,
  prItemInputSchema,
  prItemUpdateSchema,
  prPartyInputSchema,
  prPartyUpdateSchema,
  prSupplierInputSchema,
  prSupplierUpdateSchema,
  type PrItemImportResult,
  type PrItemImportRow,
  type PrItemInput,
  type PrWriteResult,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { XlsxReadError, readCsv, readXlsxFirstSheet } from '../../../common/xlsx-read';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import {
  PR_MANAGE_ITEMS,
  PR_MANAGE_PARTIES,
  PriceRegistrationAccess,
  type LockedRegistration,
  prGuard,
} from './shared';

const ITEM_COLUMNS: Record<string, string> = {
  number: 'number',
  lot: 'lot',
  catalogCode: 'catalog_code',
  description: 'description',
  unit: 'unit',
  brand: 'brand',
  model: 'model',
  specification: 'specification',
  registrationSupplierId: 'registration_supplier_id',
  region: 'region',
  registeredQuantity: 'registered_quantity',
  unitPrice: 'unit_price',
  notes: 'notes',
  status: 'status',
  statusReason: 'status_reason',
};

/** Depois da entrada em vigor, o item só muda nestes campos (o banco confere quantidade e preço). */
const ITEM_EDITABLE_AFTER_DRAFT = new Set([
  'description',
  'brand',
  'model',
  'specification',
  'notes',
  'catalogCode',
  'region',
  'status',
  'statusReason',
]);

const norm = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Decimal da planilha: aceita "1.234,56", "1234.56" e números do XLSX com casas demais. */
export function importDecimal(raw: string): string | null {
  let v = raw
    .trim()
    .replace(/^R\$\s*/i, '')
    .replace(/\s/g, '');
  if (v === '') return null;
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  if (/^\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v)) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    v = n.toFixed(4).replace(/\.?0+$/, '');
  }
  return /^\d{1,14}(\.\d{1,4})?$/.test(v) ? v : null;
}

/**
 * Estrutura da ata (fase 08, entrega 2): partes, fornecedores registrados e cadastro de reserva,
 * itens com a distribuição entre gerenciador e participantes, e importação de itens por CSV ou
 * XLSX com prévia e gravação tudo ou nada.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationStructureController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: PriceRegistrationAccess,
  ) {}

  // ---------------------------------------------------------------------------- partes

  @Post('price-registrations/:id/parties')
  @RequirePermission(PR_MANAGE_PARTIES)
  addParty(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prPartyInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_PARTIES);
      this.assertDraft(
        pr,
        'Participantes entram na ata até a entrada em vigor; depois, só por adesão.',
      );
      if (body.kind === 'nao_participante') {
        fieldError('kind', 'o órgão não participante entra na ata pelo pedido de adesão');
      }
      if (body.externalAgencyId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.external_agencies where id = ${body.externalAgencyId} and active`);
        if (rows.length === 0)
          fieldError('externalAgencyId', 'órgão externo inexistente ou inativo');
      }
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.price_registration_parties
            (tenant_id, price_registration_id, kind, organization_id, managing_unit_id,
             external_agency_id, joined_on, notes, created_by, updated_by)
          values (${tenant.tenantId}, ${id}, ${body.kind}, ${body.organizationId ?? null},
            ${body.managingUnitId ?? null}, ${body.externalAgencyId ?? null},
            ${body.joinedOn ?? null}, ${body.notes ?? null}, ${tenant.userId}, ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.party_added',
        entityType: 'price_registration',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return { id: rows[0]!.id, warnings: [] };
    });
  }

  @Patch('price-registrations/:id/parties/:partyId')
  @RequirePermission(PR_MANAGE_PARTIES)
  updateParty(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('partyId', ParseUUIDPipe) partyId: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prPartyUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_PARTIES);
      await this.child(tx, 'price_registration_parties', id, partyId, 'Parte');
      const cols: Record<string, string> = {
        managingUnitId: 'managing_unit_id',
        joinedOn: 'joined_on',
        notes: 'notes',
        active: 'active',
      };
      const fields = Object.keys(cols).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_parties set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(cols[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )}, updated_by = ${tenant.userId}
            where id = ${partyId}`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration.party_updated',
        entityType: 'price_registration',
        entityId: id,
        after: { partyId, ...body },
      });
      return { id: partyId, warnings: [] };
    });
  }

  @Delete('price-registrations/:id/parties/:partyId')
  @RequirePermission(PR_MANAGE_PARTIES)
  @HttpCode(204)
  async removeParty(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('partyId', ParseUUIDPipe) partyId: string,
  ): Promise<void> {
    await this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_PARTIES);
      this.assertDraft(
        pr,
        'Depois da entrada em vigor, a parte sai por situação, não por exclusão.',
      );
      const party = await this.child<{ kind: string; organization_id: string | null }>(
        tx,
        'price_registration_parties',
        id,
        partyId,
        'Parte',
      );
      if (party.kind === 'gerenciador' || party.organization_id === pr.organization_id) {
        throw new ProblemException(
          'invalidState',
          'O gerenciador e a própria entidade não saem da ata; corrija os dados gerais da ata.',
        );
      }
      await tx.execute(sql`
        delete from contracts.price_registration_item_allocations where party_id = ${partyId}`);
      await prGuard(
        tx.execute(sql`delete from contracts.price_registration_parties where id = ${partyId}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.party_removed',
        entityType: 'price_registration',
        entityId: id,
        before: { partyId },
      });
    });
  }

  // ---------------------------------------------------------------------------- fornecedores

  @Post('price-registrations/:id/suppliers')
  @RequirePermission(PR_MANAGE_ITEMS)
  addSupplier(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prSupplierInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      if (body.position === 'titular') {
        this.assertDraft(pr, 'O fornecedor titular entra na ata até a entrada em vigor.');
      } else if (!['rascunho', 'vigente', 'suspensa'].includes(pr.status)) {
        throw new ProblemException('invalidState', 'A ata não recebe cadastro de reserva.');
      }
      await this.assertSupplier(tx, body.supplierId);
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.price_registration_suppliers
            (tenant_id, price_registration_id, supplier_id, position, classification,
             reserve_kind, signed_on, notes, created_by, updated_by)
          values (${tenant.tenantId}, ${id}, ${body.supplierId}, ${body.position},
            ${body.classification}, ${body.reserveKind ?? null}, ${body.signedOn ?? null},
            ${body.notes ?? null}, ${tenant.userId}, ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.supplier_added',
        entityType: 'price_registration',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return { id: rows[0]!.id, warnings: [] };
    });
  }

  @Patch('price-registrations/:id/suppliers/:supplierRowId')
  @RequirePermission(PR_MANAGE_ITEMS)
  updateSupplier(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('supplierRowId', ParseUUIDPipe) rowId: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prSupplierUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      await this.child(tx, 'price_registration_suppliers', id, rowId, 'Fornecedor registrado');
      const cols: Record<string, string> = {
        classification: 'classification',
        signedOn: 'signed_on',
        notes: 'notes',
        status: 'status',
        statusReason: 'status_reason',
      };
      const fields = Object.keys(cols).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_suppliers set
              ${sql.join(
                fields.map(
                  (k) =>
                    sql`${sql.raw(cols[k]!)} = ${(body as Record<string, unknown>)[k] ?? null}`,
                ),
                sql`, `,
              )}, updated_by = ${tenant.userId}
            where id = ${rowId}`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration.supplier_updated',
        entityType: 'price_registration',
        entityId: id,
        after: { supplierRowId: rowId, ...body },
        reason: body.statusReason ?? undefined,
      });
      return { id: rowId, warnings: [] };
    });
  }

  @Delete('price-registrations/:id/suppliers/:supplierRowId')
  @RequirePermission(PR_MANAGE_ITEMS)
  @HttpCode(204)
  async removeSupplier(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('supplierRowId', ParseUUIDPipe) rowId: string,
  ): Promise<void> {
    await this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      this.assertDraft(pr, 'Depois da entrada em vigor, o fornecedor sai por situação.');
      await this.child(tx, 'price_registration_suppliers', id, rowId, 'Fornecedor registrado');
      const { rows } = await tx.execute(sql`
        select 1 from contracts.price_registration_items where registration_supplier_id = ${rowId} limit 1`);
      if (rows.length > 0) {
        throw new ProblemException(
          'invalidState',
          'O fornecedor é o titular de itens da ata: troque o fornecedor dos itens antes de excluí-lo.',
        );
      }
      await prGuard(
        tx.execute(sql`delete from contracts.price_registration_suppliers where id = ${rowId}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.supplier_removed',
        entityType: 'price_registration',
        entityId: id,
        before: { supplierRowId: rowId },
      });
    });
  }

  // ---------------------------------------------------------------------------- itens

  @Post('price-registrations/:id/items')
  @RequirePermission(PR_MANAGE_ITEMS)
  addItem(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prItemInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      this.assertDraft(
        pr,
        'Depois da entrada em vigor, a ata não recebe itens novos (Decreto 11.462/2023, art. 23).',
      );
      await this.assertTitular(tx, id, body.registrationSupplierId);
      const itemId = await this.insertItem(tx, tenant, id, body, 'digitado');
      const allocations = body.allocations ?? (await this.defaultAllocation(tx, pr, body));
      await this.replaceAllocations(tx, tenant, id, itemId, allocations);
      await this.audit.record(tx, tenant, {
        action: 'price_registration.item_added',
        entityType: 'price_registration',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return {
        id: itemId,
        warnings: this.allocationWarnings(pr, body.registeredQuantity, allocations),
      };
    });
  }

  @Patch('price-registrations/:id/items/:itemId')
  @RequirePermission(PR_MANAGE_ITEMS)
  updateItem(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(prItemUpdateSchema, raw) as Record<string, unknown>;
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      const item = await this.child<{ registered_quantity: string }>(
        tx,
        'price_registration_items',
        id,
        itemId,
        'Item',
      );
      const fields = Object.keys(ITEM_COLUMNS).filter((k) => body[k] !== undefined);
      if (pr.status !== 'rascunho') {
        const blocked = fields.filter((k) => !ITEM_EDITABLE_AFTER_DRAFT.has(k));
        if (blocked.length > 0 || body.allocations !== undefined) {
          throw new ProblemException(
            'invalidState',
            'Depois da entrada em vigor, número, fornecedor, quantidade, preço e distribuição do item não mudam por edição: use revisão de preço, remanejamento ou cancelamento.',
          );
        }
      }
      if (body.registrationSupplierId) {
        await this.assertTitular(tx, id, body.registrationSupplierId as string);
      }
      if (fields.length > 0) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_items set
              ${sql.join(
                fields.map((k) => sql`${sql.raw(ITEM_COLUMNS[k]!)} = ${body[k] ?? null}`),
                sql`, `,
              )}, updated_by = ${tenant.userId}
            where id = ${itemId}`),
        );
      }
      const allocations = body.allocations as PrItemInput['allocations'];
      if (allocations) await this.replaceAllocations(tx, tenant, id, itemId, allocations);
      await this.audit.record(tx, tenant, {
        action: 'price_registration.item_updated',
        entityType: 'price_registration',
        entityId: id,
        after: { itemId, ...body },
        reason: (body.statusReason as string | undefined) ?? undefined,
      });
      const quantity = (body.registeredQuantity as string | undefined) ?? item.registered_quantity;
      return {
        id: itemId,
        warnings:
          pr.status === 'rascunho' && (allocations || body.registeredQuantity)
            ? this.allocationWarnings(
                pr,
                quantity,
                allocations ?? (await this.allocationsOf(tx, itemId)),
              )
            : [],
      };
    });
  }

  @Delete('price-registrations/:id/items/:itemId')
  @RequirePermission(PR_MANAGE_ITEMS)
  @HttpCode(204)
  async removeItem(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<void> {
    await this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      this.assertDraft(pr, 'Depois da entrada em vigor, o item sai por cancelamento.');
      await this.child(tx, 'price_registration_items', id, itemId, 'Item');
      await tx.execute(sql`
        delete from contracts.price_registration_item_allocations where item_id = ${itemId}`);
      await prGuard(
        tx.execute(sql`delete from contracts.price_registration_items where id = ${itemId}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.item_removed',
        entityType: 'price_registration',
        entityId: id,
        before: { itemId },
      });
    });
  }

  /**
   * Importação de itens (CSV ou XLSX). A prévia valida cada linha; a gravação só acontece sem
   * nenhum erro e grava tudo ou nada. Fornecedor pelo CNPJ: precisa estar no cadastro de
   * fornecedores e entra na ata como titular quando ainda não está.
   */
  @Post('price-registrations/:id/items/import')
  @RequirePermission(PR_MANAGE_ITEMS)
  importItems(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrItemImportResult> {
    const body = parseBody(prItemImportSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_MANAGE_ITEMS);
      this.assertDraft(pr, 'Itens são importados só no rascunho da ata.');
      let table: string[][];
      try {
        table =
          body.format === 'csv'
            ? readCsv(body.content)
            : readXlsxFirstSheet(Buffer.from(body.content, 'base64'));
      } catch (error) {
        if (error instanceof XlsxReadError) fieldError('content', error.message);
        throw error;
      }
      if (table.length < 2) fieldError('content', 'o arquivo não tem linhas de itens');
      const header = table[0]!.map(norm);
      const col = Object.fromEntries(PR_IMPORT_COLUMNS.map((c) => [c, header.indexOf(c)]));
      const missing = [
        'numero',
        'descricao',
        'unidade',
        'cnpj_fornecedor',
        'quantidade',
        'preco_unitario',
      ].filter((c) => col[c] === -1);
      if (missing.length > 0) {
        fieldError('content', `faltam colunas no cabeçalho: ${missing.join(', ')}`);
      }
      const { rows: existing } = await tx.execute<{ number: number }>(sql`
        select number from contracts.price_registration_items where price_registration_id = ${id}`);
      const usedNumbers = new Set(existing.map((r) => r.number));
      const docs = [
        ...new Set(
          table
            .slice(1)
            .map((r) => (r[col.cnpj_fornecedor!] ?? '').replace(/\D/g, ''))
            .filter((d) => d.length > 0),
        ),
      ];
      const { rows: suppliers } = docs.length
        ? await tx.execute<{ id: string; document: string; active: boolean }>(sql`
            select id, document, status = 'active' as active from contracts.suppliers
            where document = any(string_to_array(${docs.join(',')}, ',')) and deleted_at is null`)
        : { rows: [] as { id: string; document: string; active: boolean }[] };
      const supplierByDoc = new Map(suppliers.map((s) => [s.document, s]));

      const parsed: { row: PrItemImportRow; input?: PrItemInput & { supplierId: string } }[] = [];
      table.slice(1).forEach((cells, i) => {
        if (cells.every((c) => c === '')) return;
        const cell = (c: string) => (col[c]! >= 0 ? (cells[col[c]!] ?? '').trim() : '');
        const errors: string[] = [];
        const numberText = cell('numero');
        const number = /^\d{1,5}$/.test(numberText) ? Number(numberText) : null;
        if (number === null || number < 1) errors.push('número do item inválido');
        else if (usedNumbers.has(number))
          errors.push(`o item ${number} já existe na ata ou no arquivo`);
        else usedNumbers.add(number);
        const description = cell('descricao');
        if (description.length < 3) errors.push('descrição obrigatória');
        const unit = cell('unidade');
        if (!unit) errors.push('unidade obrigatória');
        const doc = cell('cnpj_fornecedor').replace(/\D/g, '');
        const supplier = supplierByDoc.get(doc);
        if (!doc) errors.push('CNPJ do fornecedor obrigatório');
        else if (!supplier) errors.push('fornecedor não encontrado no cadastro de fornecedores');
        else if (!supplier.active) errors.push('fornecedor inativo no cadastro');
        const quantity = importDecimal(cell('quantidade'));
        if (!quantity || Number(quantity) <= 0) errors.push('quantidade inválida');
        const price = importDecimal(cell('preco_unitario'));
        if (price === null) errors.push('preço unitário inválido');
        const row: PrItemImportRow = {
          line: i + 2,
          number,
          description: description || null,
          unit: unit || null,
          supplierDocument: doc || null,
          registeredQuantity: quantity,
          unitPrice: price,
          errors,
        };
        parsed.push({
          row,
          input:
            errors.length === 0
              ? {
                  number: number!,
                  lot: cell('lote') || null,
                  catalogCode: cell('codigo_catalogo') || null,
                  description: description.slice(0, 4000),
                  unit: unit.slice(0, 40),
                  brand: cell('marca') || null,
                  model: cell('modelo') || null,
                  specification: cell('especificacao') || null,
                  registrationSupplierId: '',
                  region: cell('regiao') || null,
                  registeredQuantity: quantity!,
                  unitPrice: price!,
                  notes: null,
                  supplierId: supplier!.id,
                }
              : undefined,
        });
      });
      if (parsed.length === 0) fieldError('content', 'o arquivo não tem linhas de itens');
      const invalid = parsed.filter((p) => p.row.errors.length > 0).length;
      const result: PrItemImportResult = {
        dryRun: body.dryRun,
        total: parsed.length,
        valid: parsed.length - invalid,
        invalid,
        rows: parsed.map((p) => p.row),
        imported: 0,
      };
      if (body.dryRun || invalid > 0) return result;

      const registration = new Map<string, string>();
      for (const p of parsed) {
        const input = p.input!;
        let rowId = registration.get(input.supplierId);
        if (!rowId) {
          rowId = await this.ensureTitular(tx, tenant, id, input.supplierId);
          registration.set(input.supplierId, rowId);
        }
        const itemId = await this.insertItem(
          tx,
          tenant,
          id,
          { ...input, registrationSupplierId: rowId },
          'importado',
        );
        await this.replaceAllocations(
          tx,
          tenant,
          id,
          itemId,
          await this.defaultAllocation(tx, pr, input),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration.items_imported',
        entityType: 'price_registration',
        entityId: id,
        after: { format: body.format, items: parsed.length },
      });
      return { ...result, imported: parsed.length };
    });
  }

  // -----------------------------------------------------------------------------------------

  private assertDraft(pr: LockedRegistration, message: string) {
    if (pr.status !== 'rascunho') throw new ProblemException('invalidState', message);
  }

  private async child<T extends Record<string, unknown> = Record<string, unknown>>(
    tx: Transaction,
    table: string,
    registrationId: string,
    id: string,
    label: string,
  ): Promise<T> {
    const { rows } = await tx.execute<T>(sql`
      select * from contracts.${sql.raw(table)}
      where id = ${id} and price_registration_id = ${registrationId} for update`);
    if (!rows[0]) throw new ProblemException('notFound', `${label} não encontrado na ata.`);
    return rows[0] as T;
  }

  private async assertSupplier(tx: Transaction, supplierId: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.suppliers where id = ${supplierId} and status = 'active' and deleted_at is null`);
    if (rows.length === 0) fieldError('supplierId', 'fornecedor inexistente ou inativo');
  }

  private async assertTitular(tx: Transaction, registrationId: string, rowId: string) {
    const { rows } = await tx.execute<{ position: string }>(sql`
      select position from contracts.price_registration_suppliers
      where id = ${rowId} and price_registration_id = ${registrationId}`);
    if (!rows[0]) fieldError('registrationSupplierId', 'fornecedor não registrado nesta ata');
    if (rows[0].position !== 'titular') {
      fieldError(
        'registrationSupplierId',
        'o item aponta o fornecedor titular; o cadastro de reserva é chamado por procedimento',
      );
    }
  }

  private async ensureTitular(
    tx: Transaction,
    tenant: TenantRequestContext,
    registrationId: string,
    supplierId: string,
  ): Promise<string> {
    const { rows } = await tx.execute<{ id: string; position: string }>(sql`
      select id, position from contracts.price_registration_suppliers
      where price_registration_id = ${registrationId} and supplier_id = ${supplierId}`);
    if (rows[0]) {
      if (rows[0].position !== 'titular') {
        throw new ProblemException(
          'invalidState',
          'Um fornecedor do arquivo está no cadastro de reserva da ata; o item aponta o titular.',
        );
      }
      return rows[0].id;
    }
    const { rows: created } = await prGuard(
      tx.execute<{ id: string }>(sql`
        insert into contracts.price_registration_suppliers
          (tenant_id, price_registration_id, supplier_id, position, classification, created_by, updated_by)
        values (${tenant.tenantId}, ${registrationId}, ${supplierId}, 'titular', 1,
          ${tenant.userId}, ${tenant.userId})
        returning id`),
    );
    return created[0]!.id;
  }

  private async insertItem(
    tx: Transaction,
    tenant: TenantRequestContext,
    registrationId: string,
    body: Omit<PrItemInput, 'allocations'>,
    origin: 'digitado' | 'importado',
  ): Promise<string> {
    const { rows } = await prGuard(
      tx.execute<{ id: string }>(sql`
        insert into contracts.price_registration_items
          (tenant_id, price_registration_id, number, lot, catalog_code, description, unit, brand,
           model, specification, registration_supplier_id, region, registered_quantity,
           unit_price, notes, data_origin, created_by, updated_by)
        values (${tenant.tenantId}, ${registrationId}, ${body.number}, ${body.lot ?? null},
          ${body.catalogCode ?? null}, ${body.description}, ${body.unit}, ${body.brand ?? null},
          ${body.model ?? null}, ${body.specification ?? null}, ${body.registrationSupplierId},
          ${body.region ?? null}, ${body.registeredQuantity}, ${body.unitPrice},
          ${body.notes ?? null}, ${origin}, ${tenant.userId}, ${tenant.userId})
        returning id`),
    );
    return rows[0]!.id;
  }

  /**
   * Distribuição padrão: ata do próprio órgão sem participantes fica toda com o gerenciador.
   * Com participantes, a distribuição é informada item a item.
   */
  private async defaultAllocation(
    tx: Transaction,
    pr: LockedRegistration,
    body: { registeredQuantity: string },
  ): Promise<{ partyId: string; quantity: string }[]> {
    if (pr.role !== 'gerenciador') return [];
    const { rows } = await tx.execute<{ id: string; kind: string }>(sql`
      select id, kind from contracts.price_registration_parties
      where price_registration_id = ${pr.id} and kind in ('gerenciador', 'participante')`);
    if (rows.length !== 1 || rows[0]!.kind !== 'gerenciador') return [];
    return [{ partyId: rows[0]!.id, quantity: body.registeredQuantity }];
  }

  private async allocationsOf(tx: Transaction, itemId: string) {
    const { rows } = await tx.execute<{ partyId: string; quantity: string }>(sql`
      select party_id as "partyId", quantity::text as quantity
      from contracts.price_registration_item_allocations where item_id = ${itemId}`);
    return rows;
  }

  private async replaceAllocations(
    tx: Transaction,
    tenant: TenantRequestContext,
    registrationId: string,
    itemId: string,
    allocations: { partyId: string; quantity: string }[],
  ) {
    await prGuard(
      tx.execute(sql`
        delete from contracts.price_registration_item_allocations where item_id = ${itemId}`),
    );
    for (const a of allocations) {
      await prGuard(
        tx.execute(sql`
          insert into contracts.price_registration_item_allocations
            (tenant_id, price_registration_id, item_id, party_id, quantity, created_by, updated_by)
          values (${tenant.tenantId}, ${registrationId}, ${itemId}, ${a.partyId}, ${a.quantity},
            ${tenant.userId}, ${tenant.userId})`),
      );
    }
  }

  private allocationWarnings(
    pr: LockedRegistration,
    registered: string,
    allocations: { quantity: string }[],
  ): string[] {
    if (pr.role !== 'gerenciador') return [];
    // soma em décimos de milésimo, sem erro de ponto flutuante
    const units = (v: string) => Math.round(Number(v) * 10_000);
    const total = allocations.reduce((s, a) => s + units(a.quantity), 0);
    if (total === units(registered)) return [];
    return [
      `A distribuição soma ${total / 10_000} e o item registra ${Number(registered)}: ajuste antes de colocar a ata em vigor.`,
    ];
  }
}
