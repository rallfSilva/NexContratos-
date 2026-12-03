import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  CERTIFICATE_KINDS,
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
import { SupplierRegistryService, certificateAlertDays } from './supplier-registry.service';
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
  state_registration: string | null;
  municipal_registration: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  street_number: string | null;
  complement: string | null;
  district: string | null;
  postal_code: string | null;
  city: string | null;
  ibge_code: string | null;
  uf: string | null;
  status: 'active' | 'inactive';
  notes: string | null;
  created_at: Date;
  updated_at: Date;
  active_contracts: number;
  total: number;
}

const SUPPLIER_COLUMNS = sql`
  sp.id, sp.person_type, sp.document, sp.name, sp.trade_name, sp.state_registration,
  sp.municipal_registration, sp.email, sp.phone, sp.street, sp.street_number, sp.complement,
  sp.district, sp.postal_code, sp.city, sp.ibge_code, sp.uf, sp.status, sp.notes, sp.created_at,
  sp.updated_at,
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

const SORT = {
  nome: sql`sp.name`,
  documento: sql`sp.document`,
  situacao: sql`sp.status`,
  contratos: sql`active_contracts`,
  cidade: sql`sp.city`,
};

/** Campos editáveis → colunas. */
const FIELD_COLUMNS: Record<string, string> = {
  name: 'name',
  tradeName: 'trade_name',
  stateRegistration: 'state_registration',
  municipalRegistration: 'municipal_registration',
  email: 'email',
  phone: 'phone',
  street: 'street',
  streetNumber: 'street_number',
  complement: 'complement',
  district: 'district',
  postalCode: 'postal_code',
  city: 'city',
  ibgeCode: 'ibge_code',
  uf: 'uf',
  notes: 'notes',
  status: 'status',
};

/** Fornecedores do órgão (módulo contracts.registry). */
@ApiTags('Fornecedores')
@Controller({ path: 'suppliers', version: '1' })
@RequireModule('contracts.registry')
export class SuppliersController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly contractAccess: ContractAccess,
    private readonly registry: SupplierRegistryService,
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
      const days = await certificateAlertDays(tx);
      const certificates =
        q.certidoes === undefined
          ? sql`true`
          : sql`exists (
              select 1 from contracts.supplier_documents d
              where d.supplier_id = sp.id and d.deleted_at is null and d.status = 'current'
                and d.kind = any(string_to_array(${CERTIFICATE_KINDS.join(',')}, ','))
                and ${
                  q.certidoes === 'vencidas'
                    ? sql`d.valid_until < current_date`
                    : sql`d.valid_until between current_date and current_date + ${days}::int`
                })`;
      const { rows } = await tx.execute<SupplierRow>(sql`
        select ${SUPPLIER_COLUMNS}, count(*) over ()::int as total
        from contracts.suppliers sp
        where sp.deleted_at is null
          and (${q.situacao ?? null}::text is null or sp.status = ${q.situacao ?? null})
          and (${term}::text is null
               or sp.name ilike ${term} escape '\\' or sp.trade_name ilike ${term} escape '\\'
               or (${digits.length >= 4} and sp.document like ${`%${digits}%`}))
          and ${certificates}
        order by ${SORT[q.ordem]} ${sql.raw(q.direcao === 'desc' ? 'desc nulls last' : 'asc nulls last')},
          sp.name, sp.id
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
      const documents = await this.registry.documents(tx, id);
      return {
        ...toSummary(row, fullCpf),
        stateRegistration: row.state_registration,
        municipalRegistration: row.municipal_registration,
        email: row.email,
        phone: row.phone,
        street: row.street,
        streetNumber: row.street_number,
        complement: row.complement,
        district: row.district,
        postalCode: row.postal_code,
        ibgeCode: row.ibge_code,
        notes: row.notes,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        contracts: contracts.map((c) =>
          toContractSummary(c, perms.has('contracts:contract:value_read')),
        ),
        contacts: await this.registry.contacts(tx, id),
        bankAccounts: await this.registry.bankAccounts(tx, id, false),
        documents,
        documentAlerts: {
          expired: documents.filter((d) => d.situation === 'expired').length,
          expiring: documents.filter((d) => d.situation === 'expiring').length,
        },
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
            (tenant_id, person_type, document, name, trade_name, state_registration,
             municipal_registration, email, phone, street, street_number, complement, district,
             postal_code, city, ibge_code, uf, notes, created_by, updated_by)
          values (${tenant.tenantId}, ${body.personType}, ${body.document}, ${body.name},
            ${body.tradeName ?? null}, ${body.stateRegistration ?? null},
            ${body.municipalRegistration ?? null}, ${body.email ?? null}, ${body.phone ?? null},
            ${body.street ?? null}, ${body.streetNumber ?? null}, ${body.complement ?? null},
            ${body.district ?? null}, ${body.postalCode ?? null}, ${body.city ?? null},
            ${body.ibgeCode ?? null}, ${body.uf ?? null}, ${body.notes ?? null},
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
      const changes = Object.entries(body).filter(
        ([k, v]) => v !== undefined && FIELD_COLUMNS[k] && before[FIELD_COLUMNS[k]!] !== v,
      );
      if (changes.length === 0) return { id };
      const sets = sql.join(
        changes.map(([k, v]) => sql`${sql.identifier(FIELD_COLUMNS[k]!)} = ${v as string | null}`),
        sql`, `,
      );
      await tx.execute(sql`
        update contracts.suppliers set ${sets}, updated_by = ${tenant.userId} where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'supplier.updated',
        entityType: 'supplier',
        entityId: id,
        before: Object.fromEntries(changes.map(([k]) => [k, before[FIELD_COLUMNS[k]!] ?? null])),
        after: Object.fromEntries(changes),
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
