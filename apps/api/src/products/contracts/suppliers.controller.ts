import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  type SupplierDetail,
  type SupplierList,
  type SupplierSummary,
  supplierInputSchema,
  supplierListQuerySchema,
  supplierUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { formatCnpj, isValidCnpj, isValidCpf, maskCpf, formatCpf } from '@nexmind/shared';
import { RequireModule, RequirePermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../../core/audit/audit.service';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';
import {
  CONTRACT_JOINS,
  CONTRACT_SUMMARY_COLUMNS,
  type ContractRow,
  isUniqueViolation,
  likePattern,
  toContractSummary,
} from './shared';

interface SupplierRow extends Record<string, unknown> {
  id: string;
  person_type: 'pj' | 'pf';
  document: string;
  name: string;
  trade_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  uf: string | null;
  status: 'active' | 'inactive';
  notes: string | null;
  created_at: Date;
  updated_at: Date;
  active_contracts: number;
  total: number;
}

const SUPPLIER_COLUMNS = sql`
  sp.id, sp.person_type, sp.document, sp.name, sp.trade_name, sp.email, sp.phone, sp.city, sp.uf,
  sp.status, sp.notes, sp.created_at, sp.updated_at,
  (select count(*)::int from contracts.contracts c
    where c.supplier_id = sp.id and c.status in ('active', 'suspended') and c.deleted_at is null
  ) as active_contracts`;

/** CPF só aparece inteiro para quem edita fornecedores (LGPD: necessidade). */
function showDocument(r: SupplierRow, fullCpf: boolean): string {
  if (r.person_type === 'pj') return formatCnpj(r.document);
  return fullCpf ? formatCpf(r.document) : maskCpf(r.document);
}

const toSummary = (r: SupplierRow, fullCpf: boolean): SupplierSummary => ({
  id: r.id,
  personType: r.person_type,
  document: showDocument(r, fullCpf),
  name: r.name,
  tradeName: r.trade_name,
  city: r.city,
  uf: r.uf,
  status: r.status,
  activeContracts: r.active_contracts,
});

/** Fornecedores do órgão (módulo contracts.registry). */
@ApiTags('Fornecedores')
@Controller({ path: 'suppliers', version: '1' })
@RequireModule('contracts.registry')
export class SuppliersController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly contractAccess: ContractAccess,
  ) {}

  @Get()
  @RequirePermission('contracts:supplier:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<SupplierList> {
    const q = parseQuery(supplierListQuerySchema, raw);
    const term = likePattern(q.busca);
    const digits = q.busca?.replace(/[.\-/\s]/g, '').toUpperCase() ?? '';
    return this.tenantDb.run(tenant, async (tx) => {
      const fullCpf = await this.canEdit(tx, tenant);
      const { rows } = await tx.execute<SupplierRow>(sql`
        select ${SUPPLIER_COLUMNS}, count(*) over ()::int as total
        from contracts.suppliers sp
        where sp.deleted_at is null
          and (${q.situacao ?? null}::text is null or sp.status = ${q.situacao ?? null})
          and (${term}::text is null
               or sp.name ilike ${term} escape '\\' or sp.trade_name ilike ${term} escape '\\'
               or (${digits.length >= 4} and sp.document like ${`%${digits}%`}))
        order by sp.name
        limit ${q.limit} offset ${q.offset}
      `);
      return { items: rows.map((r) => toSummary(r, fullCpf)), total: rows[0]?.total ?? 0 };
    });
  }

  @Get(':id')
  @RequirePermission('contracts:supplier:read')
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupplierDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.load(tx, id);
      const fullCpf = await this.canEdit(tx, tenant);
      // Contratos do fornecedor que o perfil pode ver.
      const perms = await this.contractAccess.permissions(tx, tenant);
      let contracts: ContractRow[] = [];
      if (perms.has('contracts:contract:read') || perms.has('contracts:contract:read_assigned')) {
        const v = await this.contractAccess.visibility(tx, tenant);
        ({ rows: contracts } = await tx.execute<ContractRow>(sql`
          select ${CONTRACT_SUMMARY_COLUMNS} ${CONTRACT_JOINS}
          where c.supplier_id = ${id} and c.deleted_at is null and ${v.where}
          order by c.starts_on desc limit 50`));
      }
      return {
        ...toSummary(row, fullCpf),
        email: row.email,
        phone: row.phone,
        notes: row.notes,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        contracts: contracts.map(toContractSummary),
      };
    });
  }

  @Post()
  @RequirePermission('contracts:supplier:create')
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(supplierInputSchema, raw);
    const validDoc =
      body.personType === 'pj' ? isValidCnpj(body.document) : isValidCpf(body.document);
    if (!validDoc) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [
          {
            field: 'document',
            message: body.personType === 'pj' ? 'CNPJ inválido' : 'CPF inválido',
          },
        ],
      });
    }
    return this.tenantDb
      .run(tenant, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.suppliers
            (tenant_id, person_type, document, name, trade_name, email, phone, city, uf, notes,
             created_by, updated_by)
          values (${tenant.tenantId}, ${body.personType}, ${body.document}, ${body.name},
            ${body.tradeName ?? null}, ${body.email ?? null}, ${body.phone ?? null},
            ${body.city ?? null}, ${body.uf ?? null}, ${body.notes ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id`);
        const id = rows[0]!.id;
        await this.audit.record(tx, tenant, {
          action: 'supplier.created',
          entityType: 'supplier',
          entityId: id,
          // CPF não vai inteiro para a trilha.
          after: {
            ...body,
            document: body.personType === 'pf' ? maskCpf(body.document) : body.document,
          },
        });
        return { id };
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'suppliers_tenant_document_key')) {
          throw new ProblemException('conflict', 'Já existe fornecedor com este documento.');
        }
        throw error;
      });
  }

  @Patch(':id')
  @RequirePermission('contracts:supplier:update')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(supplierUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.load(tx, id);
      const set = (col: string, value: unknown) =>
        value === undefined ? sql`` : sql`${sql.raw(col)} = ${value},`;
      await tx.execute(sql`
        update contracts.suppliers set
          ${set('name', body.name)} ${set('trade_name', body.tradeName)}
          ${set('email', body.email)} ${set('phone', body.phone)} ${set('city', body.city)}
          ${set('uf', body.uf)} ${set('notes', body.notes)} ${set('status', body.status)}
          updated_by = ${tenant.userId}
        where id = ${id}`);
      const changed = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
      await this.audit.record(tx, tenant, {
        action: 'supplier.updated',
        entityType: 'supplier',
        entityId: id,
        before: Object.fromEntries(
          Object.keys(changed).map((k) => [k, before[toSnake(k)] ?? null]),
        ),
        after: changed,
      });
      return { id };
    });
  }

  private async load(tx: Transaction, id: string): Promise<SupplierRow> {
    const { rows } = await tx.execute<SupplierRow>(sql`
      select ${SUPPLIER_COLUMNS}, 1 as total from contracts.suppliers sp
      where sp.id = ${id} and sp.deleted_at is null`);
    if (!rows[0]) throw new ProblemException('notFound', 'Fornecedor não encontrado.');
    return rows[0];
  }

  private async canEdit(tx: Transaction, tenant: TenantRequestContext): Promise<boolean> {
    return (await this.contractAccess.permissions(tx, tenant)).has('contracts:supplier:update');
  }
}

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
