import { Injectable } from '@nestjs/common';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import { AccessService } from '../../../core/access/access.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { ContractAccess, uuidList } from '../contract-access.service';
import { PriceRegistrationAccess } from '../price-registrations/shared';

export const DOCUMENT_READ = 'contracts:document:read';
export const DOCUMENT_MANAGE = 'contracts:document:manage';
export const DOCUMENT_RESTRICTED = 'contracts:document:restricted';
export const DOCUMENT_ARCHIVE = 'contracts:document:archive';
export const DOCUMENT_RETENTION = 'contracts:document:retention';

/** Linha do índice visível ao usuário, com o que é preciso para decidir as ações. */
export interface IndexedDocument extends Record<string, unknown> {
  id: string;
  chain_id: string;
  source: 'contrato' | 'fornecedor' | 'ata' | 'evidencia' | 'avulso';
  general_document_id: string | null;
  file_id: string | null;
  is_current: boolean;
  origin_status: string;
  access_level: 'interno' | 'restrito' | 'sigiloso';
  lifecycle_status: string;
  organizational_unit_id: string | null;
  contract_id: string | null;
}

/**
 * Quem vê qual documento do índice. Duas camadas, sempre juntas:
 *
 * 1. o acesso do módulo de origem (contrato e evidência pelo alcance de contratos, mais a leitura
 *    da fiscalização para evidência; fornecedor pela leitura de fornecedores; ata pelo alcance das
 *    atas; avulso pelo escopo de `contracts:document:read` sobre a unidade do documento);
 * 2. o nível de acesso: interno para todos que passam em (1); restrito para quem tem
 *    `contracts:document:restricted` ou concessão; sigiloso só com concessão nominal (pessoa,
 *    perfil ou unidade).
 *
 * O RLS já isola o órgão; isto decide dentro do órgão. Toda lista, contagem, busca e download
 * usa o mesmo predicado.
 */
@Injectable()
export class DocumentAccess {
  constructor(
    private readonly access: AccessService,
    private readonly contracts: ContractAccess,
    private readonly registrations: PriceRegistrationAccess,
  ) {}

  /** Condição sobre o alias `i` (contracts.document_index). */
  async visibility(tx: Transaction, tenant: TenantRequestContext): Promise<SQL> {
    const docScope = await this.access.scopeFor(tx, tenant.membershipId, DOCUMENT_READ);
    if (!docScope) {
      throw new ProblemException('permissionDenied', undefined, { permission: DOCUMENT_READ });
    }
    const permissions = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
    const parts: SQL[] = [];

    const contractWhere = await this.contracts.visibility(tx, tenant).then(
      (v) => v.where,
      () => null,
    );
    if (contractWhere) {
      parts.push(sql`(i.source = 'contrato' and exists (
        select 1 from contracts.contracts c
        where c.id = i.contract_id and c.deleted_at is null and ${contractWhere}))`);
      if (permissions.has('contracts:inspection:read')) {
        parts.push(sql`(i.source = 'evidencia' and exists (
          select 1 from contracts.contracts c
          where c.id = i.contract_id and c.deleted_at is null and ${contractWhere}))`);
      }
    }
    if (permissions.has('contracts:supplier:read')) {
      parts.push(sql`i.source = 'fornecedor'`);
    }
    if (permissions.has('contracts:price_registration:read')) {
      const prWhere = await this.registrations.visibility(tx, tenant);
      parts.push(sql`(i.source = 'ata' and exists (
        select 1 from contracts.price_registrations pr
        where pr.id = i.price_registration_id and ${prWhere}))`);
    }
    if (docScope.unrestricted) {
      parts.push(sql`i.source = 'avulso'`);
    } else {
      // Avulso sem unidade é do órgão inteiro; com unidade, segue o escopo do perfil.
      parts.push(
        sql`(i.source = 'avulso' and (i.organizational_unit_id is null${
          docScope.unitIds.length
            ? sql` or i.organizational_unit_id = any(${uuidList(docScope.unitIds)})`
            : sql``
        }))`,
      );
    }

    const grant = sql`exists (
      select 1 from contracts.document_access_grants g
      where g.chain_id = i.chain_id and (
        g.membership_id = ${tenant.membershipId}
        or g.role_id in (
          select ur.role_id from core.user_roles ur
          where ur.membership_id = ${tenant.membershipId}
            and (ur.valid_from is null or ur.valid_from <= current_date)
            and (ur.valid_until is null or ur.valid_until >= current_date))
        or g.organizational_unit_id = (
          select m.organizational_unit_id from core.memberships m where m.id = ${tenant.membershipId})))`;
    const level = permissions.has(DOCUMENT_RESTRICTED)
      ? sql`(i.access_level in ('interno', 'restrito') or ${grant})`
      : sql`(i.access_level = 'interno' or ${grant})`;

    return sql`((${sql.join(parts, sql` or `)}) and ${level})`;
  }

  /** Documento do índice visível ao usuário (404 fora do alcance, inclusive por sigilo). */
  async findVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    opts: { forUpdate?: boolean } = {},
  ): Promise<IndexedDocument> {
    const where = await this.visibility(tx, tenant);
    const { rows } = await tx.execute<IndexedDocument>(sql`
      select i.id, i.chain_id, i.source, i.general_document_id, i.file_id, i.is_current,
        i.origin_status, i.access_level, i.lifecycle_status, i.organizational_unit_id, i.contract_id
      from contracts.document_index i
      where i.id = ${id} and ${where}
      ${opts.forUpdate ? sql`for update of i` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Documento não encontrado.');
    return rows[0];
  }

  async permissions(tx: Transaction, tenant: TenantRequestContext): Promise<Set<string>> {
    return new Set(await this.access.permissionCodes(tx, tenant.membershipId));
  }

  /**
   * Escrita nos dados transversais: além de ver o documento, o perfil precisa de
   * `contracts:document:manage` no alcance da unidade do documento (sem unidade: escopo do órgão
   * ou da entidade).
   */
  async assertManage(
    tx: Transaction,
    tenant: TenantRequestContext,
    doc: IndexedDocument,
    permission = DOCUMENT_MANAGE,
  ): Promise<void> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, permission);
    if (!scope) throw new ProblemException('permissionDenied', undefined, { permission });
    if (scope.unrestricted) return;
    if (doc.organizational_unit_id && scope.unitIds.includes(doc.organizational_unit_id)) return;
    if (scope.organizationIds.length && doc.organizational_unit_id) {
      const { rows } = await tx.execute<{ organization_id: string }>(sql`
        select organization_id from core.organizational_units where id = ${doc.organizational_unit_id}`);
      if (rows[0] && scope.organizationIds.includes(rows[0].organization_id)) return;
    }
    if (!doc.organizational_unit_id && scope.organizationIds.length) return;
    throw new ProblemException(
      'permissionDenied',
      'O documento está fora da entidade ou unidade em que o seu perfil atua.',
      { permission },
    );
  }
}
