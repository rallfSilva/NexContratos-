import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { PncpEnvironmentName } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import {
  type PncpFileRef,
  type PncpIssue,
  buildAtaBody,
  buildContractBody,
  buildInvoiceBody,
  buildTermBody,
  canonicalJson,
  checkFile,
  checkJustification,
} from '@nexmind/shared/pncp';
import { ProblemException } from '../../../common/problem/problem.exception';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { ContractAccess } from '../contract-access.service';

export type PncpRecordType =
  'contrato' | 'termo' | 'documento_contrato' | 'documento_termo' | 'ata' | 'instrumento_cobranca';
export type PncpKind = 'incluir' | 'retificar' | 'excluir';

export interface PrepareInput {
  recordType: PncpRecordType;
  kind: PncpKind;
  contractId?: string | null;
  instrumentId?: string | null;
  contractDocumentId?: string | null;
  invoiceId?: string | null;
  priceRegistrationId?: string | null;
  justification?: string | null;
}

/** Requisição que o worker fará, gravada na preparação e coberta pela autorização. */
export interface PncpRequestPlan {
  method: 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  /** Na ata, o JSON vai como parte `ata` do multipart. */
  jsonPart?: string;
  file?: {
    fileId: string;
    title: string;
    typeCode: string | null;
    sha256: string | null;
    field: 'arquivo' | 'documento';
    /** `after`: depois da inclusão, em `<Location>/arquivos`. `inline`: na mesma requisição. */
    mode: 'inline' | 'after';
  };
  /** Como achar o registro se a resposta se perder (reconciliação). */
  reconcile?: {
    by: 'contratos_da_contratacao' | 'filhos';
    path: string;
    match: Record<string, unknown>;
  };
}

export interface Prepared {
  environment: PncpEnvironmentName;
  entityKey: string;
  organizationId: string;
  contractId: string | null;
  instrumentId: string | null;
  contractDocumentId: string | null;
  invoiceId: string | null;
  priceRegistrationId: string | null;
  recordId: string | null;
  plan: PncpRequestPlan | null;
  issues: PncpIssue[];
  hash: string | null;
  fileId: string | null;
}

interface ActiveRecord extends Record<string, unknown> {
  id: string;
  cnpj: string;
  year: number;
  sequence: number;
  child_sequence: number | null;
}

const issue = (field: string, message: string): PncpIssue => ({ field, message, blocking: true });

/**
 * Prepara uma operação no PNCP: lê o registro local, monta exatamente o que será enviado e lista
 * as pendências. O hash cobre a requisição e o arquivo; se o registro local mudar depois, o hash
 * muda e a autorização deixa de valer.
 */
@Injectable()
export class PncpPreparer {
  constructor(private readonly contracts: ContractAccess) {}

  async prepare(
    tx: Transaction,
    tenant: TenantRequestContext,
    env: PncpEnvironmentName,
    input: PrepareInput,
    permission: string,
  ): Promise<Prepared> {
    const base = await this.entity(tx, tenant, input, permission);
    const issues: PncpIssue[] = [];
    if (input.kind !== 'incluir') issues.push(...checkJustification(input.justification));
    if (
      input.kind === 'retificar' &&
      (input.recordType === 'documento_contrato' || input.recordType === 'documento_termo')
    ) {
      throw new ProblemException(
        'validation',
        'Documento publicado não é retificado: exclua e inclua a versão nova.',
      );
    }

    const org = await this.organization(tx, base.organizationId);
    const auth = await tx.execute<{ id: string }>(sql`
      select id from contracts.pncp_authorizations
      where organization_id = ${org.id} and revoked_at is null`);
    if (!auth.rows[0]) {
      issues.push(
        issue('organization', 'a entidade ainda não autorizou a publicação pela plataforma'),
      );
    }
    const { rows: conn } = await tx.execute<{ active: boolean }>(
      sql`select active from core.integration_connections where connector = 'pncp'`,
    );
    if (!conn[0]?.active)
      issues.push(issue('connection', 'a integração com o PNCP não está ativa'));

    const current = await this.activeRecord(tx, env, base.entityKey);
    if (input.kind === 'incluir' && current) {
      issues.push(issue('record', 'já publicado no PNCP; use retificação ou exclusão'));
    }
    if (input.kind !== 'incluir' && !current) {
      issues.push(issue('record', 'não há publicação ativa no PNCP para retificar ou excluir'));
    }

    const built = await this.build(tx, env, input, base, org, current);
    issues.push(...built.issues);
    const plan = built.plan;
    if (plan && input.kind !== 'incluir' && input.justification) {
      plan.body = { ...(plan.body ?? {}), justificativa: input.justification.trim() };
    }
    const hash =
      plan && !issues.some((i) => i.blocking)
        ? createHash('sha256').update(canonicalJson(plan)).digest('hex')
        : null;
    return {
      environment: env,
      ...base,
      recordId: current?.id ?? null,
      plan,
      issues,
      hash,
      fileId: plan?.file?.fileId ?? null,
    };
  }

  // ------------------------------------------------------------------------- identificação

  private async entity(
    tx: Transaction,
    tenant: TenantRequestContext,
    input: PrepareInput,
    permission: string,
  ): Promise<Omit<Prepared, 'environment' | 'recordId' | 'plan' | 'issues' | 'hash' | 'fileId'>> {
    const none = {
      contractId: null,
      instrumentId: null,
      contractDocumentId: null,
      invoiceId: null,
      priceRegistrationId: null,
    };
    if (input.recordType === 'ata') {
      if (!input.priceRegistrationId) throw new ProblemException('validation', 'Informe a ata.');
      const { rows } = await tx.execute<{
        organization_id: string;
        managing_unit_id: string | null;
      }>(
        sql`select organization_id, managing_unit_id from contracts.price_registrations
            where id = ${input.priceRegistrationId} and deleted_at is null`,
      );
      if (!rows[0]) throw new ProblemException('notFound', 'Ata não encontrada.');
      await this.contracts.assertWriteScope(
        tx,
        tenant,
        permission,
        rows[0].organization_id,
        rows[0].managing_unit_id,
      );
      return {
        ...none,
        entityKey: `ata:${input.priceRegistrationId}`,
        organizationId: rows[0].organization_id,
        priceRegistrationId: input.priceRegistrationId,
      };
    }
    if (!input.contractId) throw new ProblemException('validation', 'Informe o contrato.');
    const contract = await this.contracts.lockForWrite(tx, tenant, input.contractId, permission);
    const common = { ...none, organizationId: contract.organization_id, contractId: contract.id };
    switch (input.recordType) {
      case 'contrato':
        return { ...common, entityKey: `contrato:${contract.id}` };
      case 'termo': {
        const id = await this.owned(tx, 'contract_instruments', input.instrumentId, contract.id);
        return { ...common, instrumentId: id, entityKey: `termo:${id}` };
      }
      case 'documento_contrato': {
        const id = await this.owned(
          tx,
          'contract_documents',
          input.contractDocumentId,
          contract.id,
        );
        return { ...common, contractDocumentId: id, entityKey: `documento_contrato:${id}` };
      }
      case 'documento_termo': {
        const inst = await this.owned(tx, 'contract_instruments', input.instrumentId, contract.id);
        const id = await this.owned(
          tx,
          'contract_documents',
          input.contractDocumentId,
          contract.id,
        );
        return {
          ...common,
          instrumentId: inst,
          contractDocumentId: id,
          entityKey: `documento_termo:${id}`,
        };
      }
      case 'instrumento_cobranca': {
        const id = await this.owned(tx, 'invoices', input.invoiceId, contract.id);
        return { ...common, invoiceId: id, entityKey: `instrumento_cobranca:${id}` };
      }
    }
  }

  private async owned(
    tx: Transaction,
    table: 'contract_instruments' | 'contract_documents' | 'invoices',
    id: string | null | undefined,
    contractId: string,
  ): Promise<string> {
    if (!id) throw new ProblemException('validation', 'Informe o registro a publicar.');
    const { rows } = await tx.execute<{ id: string }>(
      sql`select id from ${sql.raw(`contracts.${table}`)}
          where id = ${id} and contract_id = ${contractId}`,
    );
    if (!rows[0]) throw new ProblemException('notFound', 'Registro não encontrado neste contrato.');
    return id;
  }

  private async organization(tx: Transaction, id: string) {
    const { rows } = await tx.execute<{ id: string; cnpj: string; pncp_unit_code: string | null }>(
      sql`select id, cnpj, pncp_unit_code from core.organizations where id = ${id}`,
    );
    return rows[0]!;
  }

  async activeRecord(
    tx: Transaction,
    env: string,
    entityKey: string,
  ): Promise<ActiveRecord | null> {
    const { rows } = await tx.execute<ActiveRecord>(sql`
      select id, cnpj, year, sequence, child_sequence from contracts.pncp_records
      where environment = ${env} and entity_key = ${entityKey} and status = 'ativo'`);
    return rows[0] ?? null;
  }

  // ------------------------------------------------------------------------------ montagem

  private async code(
    tx: Transaction,
    env: string,
    domain: string,
    local: string | null,
  ): Promise<string | null> {
    if (!local) return null;
    const { rows } = await tx.execute<{ code: string }>(sql`
      select m.pncp_code as code from contracts.pncp_domain_mappings m
      join contracts.pncp_domain_values v
        on v.environment = ${env} and v.domain = m.domain and v.code = m.pncp_code and v.active
      where m.domain = ${domain} and m.local_value = ${local}`);
    return rows[0]?.code ?? null;
  }

  private async file(
    tx: Transaction,
    env: string,
    documentTable: 'contract_documents' | 'price_registration_documents',
    documentId: string | null,
    kindOverride?: string,
  ): Promise<{ ref: PncpFileRef | null; stage: string | null; kind: string | null }> {
    if (!documentId) return { ref: null, stage: null, kind: null };
    const { rows } = await tx.execute<{
      kind: string;
      title: string;
      stage: string | null;
      status: string;
      file_id: string;
      mime_type: string;
      size_bytes: number;
      file_status: string;
      sha256: string | null;
    }>(sql`
      select d.kind, d.title, d.stage, d.status, d.file_id, f.mime_type, f.size_bytes,
        f.status as file_status, f.sha256
      from ${sql.raw(`contracts.${documentTable}`)} d
      join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
      where d.id = ${documentId}`);
    const d = rows[0];
    if (!d) return { ref: null, stage: null, kind: null };
    return {
      ref: {
        fileId: d.file_id,
        title: d.title.slice(0, 50),
        typeCode: await this.code(tx, env, 'tipo_documento', kindOverride ?? d.kind),
        mimeType: d.mime_type,
        sizeBytes: Number(d.size_bytes),
        status: d.status === 'current' ? d.file_status : 'substituido',
        sha256: d.sha256,
      },
      stage: d.stage,
      kind: d.kind,
    };
  }

  private async build(
    tx: Transaction,
    env: PncpEnvironmentName,
    input: PrepareInput,
    base: Awaited<ReturnType<PncpPreparer['entity']>>,
    org: { id: string; cnpj: string; pncp_unit_code: string | null },
    current: ActiveRecord | null,
  ): Promise<{ plan: PncpRequestPlan | null; issues: PncpIssue[] }> {
    const cnpj = org.cnpj;
    const issues: PncpIssue[] = [];
    const contractRecord = base.contractId
      ? await this.activeRecord(tx, env, `contrato:${base.contractId}`)
      : null;
    const contractPath = contractRecord
      ? `/v1/orgaos/${contractRecord.cnpj}/contratos/${contractRecord.year}/${contractRecord.sequence}`
      : null;
    const needsContract = () => {
      if (!contractPath)
        issues.push(issue('contract', 'o contrato ainda não foi publicado no PNCP'));
      return contractPath ?? '';
    };

    switch (input.recordType) {
      case 'contrato': {
        if (input.kind === 'excluir') {
          const { rows } = await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from contracts.pncp_records
            where environment = ${env} and contract_id = ${base.contractId} and status = 'ativo'
              and record_type = 'termo'`);
          if (rows[0]!.n > 0) {
            issues.push(
              issue('record', 'o PNCP não exclui contrato com termo ativo; exclua os termos antes'),
            );
          }
          return {
            plan: current ? { method: 'DELETE', path: recordPath(current, 'contratos') } : null,
            issues,
          };
        }
        const src = await this.contractSource(tx, env, base.contractId!, org);
        const built = buildContractBody(src.source);
        issues.push(...built.issues);
        let file: PncpRequestPlan['file'];
        if (input.kind === 'incluir') {
          const doc = await this.file(tx, env, 'contract_documents', src.signedDocumentId);
          if (!src.signedDocumentId) {
            issues.push(
              issue(
                'document',
                'inclua o contrato assinado (documento "Contrato assinado") antes de publicar',
              ),
            );
          } else {
            issues.push(...checkFile('document', doc.ref));
            if (doc.stage !== 'assinado' && doc.stage !== 'publicado') {
              issues.push(
                issue(
                  'document',
                  'o documento do contrato precisa estar na etapa assinado ou publicado',
                ),
              );
            }
          }
          if (doc.ref) file = { ...fileOf(doc.ref), field: 'arquivo', mode: 'after' };
        }
        const plan: PncpRequestPlan =
          input.kind === 'incluir'
            ? {
                method: 'POST',
                path: `/v1/orgaos/${cnpj}/contratos`,
                body: built.body,
                ...(file ? { file } : {}),
                ...(src.source.purchase
                  ? {
                      reconcile: {
                        by: 'contratos_da_contratacao' as const,
                        path: `/v1/orgaos/${src.source.purchase.cnpj}/contratos/contratacao/${src.source.purchase.year}/${src.source.purchase.sequence}`,
                        match: {
                          orgao: cnpj,
                          numeroContratoEmpenho: src.source.number,
                          anoContrato: src.source.year,
                          niFornecedor: src.source.supplier.document,
                        },
                      },
                    }
                  : {}),
              }
            : {
                method: 'PUT',
                path: current ? recordPath(current, 'contratos') : '',
                body: built.body,
              };
        return { plan, issues };
      }

      case 'termo': {
        const path = needsContract();
        if (input.kind === 'excluir') {
          return {
            plan: current
              ? { method: 'DELETE', path: `${path}/termos/${current.child_sequence}` }
              : null,
            issues,
          };
        }
        const src = await this.termSource(tx, base.instrumentId!, base.contractId!);
        const built = buildTermBody(src.source);
        issues.push(...built.issues);
        let file: PncpRequestPlan['file'];
        if (input.kind === 'incluir') {
          const doc = await this.file(tx, env, 'contract_documents', src.signedDocumentId);
          if (!src.signedDocumentId) {
            issues.push(
              issue('document', 'vincule o termo assinado ao instrumento antes de publicar'),
            );
          } else issues.push(...checkFile('document', doc.ref));
          if (doc.ref) file = { ...fileOf(doc.ref), field: 'arquivo', mode: 'after' };
        }
        return {
          plan:
            input.kind === 'incluir'
              ? {
                  method: 'POST',
                  path: `${path}/termos`,
                  body: built.body,
                  ...(file ? { file } : {}),
                  reconcile: {
                    by: 'filhos',
                    path: `${path}/termos`,
                    match: { numeroTermoContrato: String(src.source.number) },
                  },
                }
              : {
                  method: 'PUT',
                  path: `${path}/termos/${current?.child_sequence ?? ''}`,
                  body: built.body,
                },
          issues,
        };
      }

      case 'documento_contrato':
      case 'documento_termo': {
        let parentPath = needsContract();
        if (input.recordType === 'documento_termo') {
          const term = await this.activeRecord(tx, env, `termo:${base.instrumentId}`);
          if (!term) issues.push(issue('instrument', 'o termo ainda não foi publicado no PNCP'));
          parentPath = `${parentPath}/termos/${term?.child_sequence ?? ''}`;
        }
        if (input.kind === 'excluir') {
          return {
            plan: current
              ? { method: 'DELETE', path: `${parentPath}/arquivos/${current.child_sequence}` }
              : null,
            issues,
          };
        }
        const doc = await this.file(tx, env, 'contract_documents', base.contractDocumentId);
        issues.push(...checkFile('document', doc.ref));
        return {
          plan: doc.ref
            ? {
                method: 'POST',
                path: `${parentPath}/arquivos`,
                file: { ...fileOf(doc.ref), field: 'arquivo', mode: 'inline' },
              }
            : null,
          issues,
        };
      }

      case 'instrumento_cobranca': {
        const path = needsContract();
        if (input.kind === 'excluir') {
          return {
            plan: current
              ? { method: 'DELETE', path: `${path}/instrumentocobranca/${current.child_sequence}` }
              : null,
            issues,
          };
        }
        const { rows } = await tx.execute<{
          kind: string;
          number: string;
          series: string;
          access_key: string | null;
          issued_on: string;
          description: string | null;
          status: string;
        }>(sql`
          select kind, number, series, access_key, issued_on::text as issued_on, description, status
          from contracts.invoices where id = ${base.invoiceId}`);
        const inv = rows[0]!;
        const built = buildInvoiceBody({
          kind: inv.kind,
          typeCode: await this.code(tx, env, 'tipo_instrumento_cobranca', inv.kind),
          number: inv.number,
          series: inv.series,
          accessKey: inv.access_key,
          issuedOn: inv.issued_on,
          description: inv.description,
          status: inv.status,
        });
        issues.push(...built.issues);
        return {
          plan:
            input.kind === 'incluir'
              ? { method: 'POST', path: `${path}/instrumentocobranca`, body: built.body }
              : {
                  method: 'PUT',
                  path: `${path}/instrumentocobranca/${current?.child_sequence ?? ''}`,
                  body: built.body,
                },
          issues,
        };
      }

      case 'ata': {
        const src = await this.ataSource(tx, env, base.priceRegistrationId!, org);
        const purchasePath = src.source.purchase
          ? `/v1/orgaos/${src.source.purchase.cnpj}/compras/${src.source.purchase.year}/${src.source.purchase.sequence}/atas`
          : '';
        if (input.kind === 'excluir') {
          return {
            plan: current
              ? { method: 'DELETE', path: `${purchasePath}/${current.child_sequence}` }
              : null,
            issues,
          };
        }
        const built = buildAtaBody(src.source);
        issues.push(...built.issues);
        if (input.kind === 'retificar') {
          return {
            plan: {
              method: 'PUT',
              path: `${purchasePath}/${current?.child_sequence ?? ''}`,
              body: built.body,
            },
            issues,
          };
        }
        const doc = await this.file(
          tx,
          env,
          'price_registration_documents',
          src.signedDocumentId,
          'ata_registro_precos',
        );
        if (!src.signedDocumentId) {
          issues.push(
            issue('document', 'inclua a ata assinada nos documentos da ata antes de publicar'),
          );
        } else issues.push(...checkFile('document', doc.ref));
        return {
          plan: {
            method: 'POST',
            path: purchasePath,
            body: built.body,
            jsonPart: 'ata',
            ...(doc.ref
              ? {
                  file: {
                    ...fileOf(doc.ref),
                    field: 'documento' as const,
                    mode: 'inline' as const,
                  },
                }
              : {}),
            reconcile: {
              by: 'filhos',
              path: purchasePath,
              match: { numeroAtaRegistroPreco: src.source.number, anoAta: src.source.year },
            },
          },
          issues,
        };
      }
    }
  }

  private async contractSource(
    tx: Transaction,
    env: string,
    contractId: string,
    org: { cnpj: string; pncp_unit_code: string | null },
  ) {
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select c.number, c.year, c.process_number, c.instrument_type, c.category_id, c.object,
        c.object_details, c.global_value::text as global_value, c.signed_on::text as signed_on,
        c.starts_on::text as starts_on, c.ends_on::text as ends_on, c.status,
        c.procurement_origin, c.pncp_purchase_cnpj, c.pncp_purchase_year, c.pncp_purchase_sequence,
        c.pncp_ata_sequence, u.pncp_unit_code as unit_code,
        s.document as supplier_document, s.person_type as supplier_person_type, s.name as supplier_name,
        (select sum(v.amount)::text from contracts.contract_value_entries v
          where v.contract_id = c.id and v.kind = 'original') as initial_value,
        (select d.id from contracts.contract_documents d
          where d.contract_id = c.id and d.kind = 'contrato_assinado' and d.status = 'current'
          order by d.created_at desc limit 1) as signed_document_id
      from contracts.contracts c
      join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
      left join core.organizational_units u
        on u.tenant_id = c.tenant_id and u.id = c.managing_unit_id
      where c.id = ${contractId}`);
    const r = rows[0]!;
    const purchaseCnpj = r.pncp_purchase_cnpj as string | null;
    return {
      signedDocumentId: (r.signed_document_id as string | null) ?? null,
      source: {
        cnpj: org.cnpj,
        unitCode: (r.unit_code as string | null) ?? org.pncp_unit_code,
        purchase: purchaseCnpj
          ? {
              cnpj: purchaseCnpj,
              year: r.pncp_purchase_year as number,
              sequence: r.pncp_purchase_sequence as number,
            }
          : null,
        ataSequence: (r.pncp_ata_sequence as number | null) ?? null,
        typeCode: await this.code(tx, env, 'tipo_contrato', r.instrument_type as string),
        categoryCode: await this.code(tx, env, 'categoria_processo', r.category_id as string),
        number: r.number as string,
        year: r.year as number,
        processNumber: (r.process_number as string | null) ?? null,
        supplier: {
          document: r.supplier_document as string,
          personType: r.supplier_person_type as 'pj' | 'pf',
          name: r.supplier_name as string,
        },
        object: r.object as string,
        complementaryInfo: (r.object_details as string | null) ?? null,
        initialValue: (r.initial_value as string | null) ?? null,
        globalValue: r.global_value as string,
        accumulatedValue: null,
        signedOn: (r.signed_on as string | null) ?? null,
        startsOn: r.starts_on as string,
        endsOn: r.ends_on as string,
        fruitOfAccession: r.procurement_origin === 'adesao_ata',
        status: r.status as string,
      },
    };
  }

  private async termSource(tx: Transaction, instrumentId: string, contractId: string) {
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select i.kind, i.number, i.summary, i.legal_basis, i.signed_on::text as signed_on, i.status,
        i.signed_document_id,
        exists (select 1 from contracts.contract_changes ch
          join contracts.contract_change_lines l on l.change_id = ch.id
          where ch.instrument_id = i.id
            and l.nature in ('quantitativa', 'qualitativa', 'valor', 'preco')) as q_value,
        exists (select 1 from contracts.contract_changes ch
          join contracts.contract_change_lines l on l.change_id = ch.id
          where ch.instrument_id = i.id and l.nature = 'prazo') as q_term,
        exists (select 1 from contracts.contract_changes ch
          join contracts.contract_change_lines l on l.change_id = ch.id
          where ch.instrument_id = i.id and l.nature = 'cadastral'
            and l.cadastral_field = 'razao_social') as q_supplier,
        exists (select 1 from contracts.contract_changes ch
          where ch.instrument_id = i.id and ch.track in ('reajuste', 'repactuacao')) as q_adjust,
        (select sum(v.amount)::text from contracts.contract_value_entries v
          join contracts.contract_change_lines l on l.id = v.change_line_id
          join contracts.contract_changes ch on ch.id = l.change_id
          where ch.instrument_id = i.id) as added_value,
        (select max(e.ends_on)::text from contracts.contract_term_entries e
          where e.instrument_id = i.id) as new_ends_on,
        (select max(e.ends_on)::text from contracts.contract_term_entries e
          where e.contract_id = ${contractId}
            and (e.instrument_id is null or e.instrument_id <> i.id)
            and e.created_at < coalesce((select min(x.created_at) from contracts.contract_term_entries x
              where x.instrument_id = i.id), now())) as previous_ends_on
      from contracts.contract_instruments i where i.id = ${instrumentId}`);
    const r = rows[0]!;
    const newEnds = (r.new_ends_on as string | null) ?? null;
    const prevEnds = (r.previous_ends_on as string | null) ?? null;
    const days =
      newEnds && prevEnds
        ? Math.round((Date.parse(newEnds) - Date.parse(prevEnds)) / 86_400_000)
        : null;
    return {
      signedDocumentId: (r.signed_document_id as string | null) ?? null,
      source: {
        kind: r.kind as string,
        status: r.status as string,
        number: r.number as number,
        summary: (r.summary as string | null) ?? null,
        legalBasis: (r.legal_basis as string | null) ?? null,
        signedOn: (r.signed_on as string | null) ?? null,
        qualifications: {
          acrescimoSupressao: r.q_value as boolean,
          vigencia: r.q_term as boolean,
          fornecedor: r.q_supplier as boolean,
          reajuste: r.q_adjust as boolean,
        },
        addedValue: (r.added_value as string | null) ?? null,
        newGlobalValue: null,
        addedDays: days,
        newEndsOn: newEnds,
        supplier: null,
      },
    };
  }

  private async ataSource(
    tx: Transaction,
    env: string,
    id: string,
    org: { cnpj: string; pncp_unit_code: string | null },
  ) {
    void env;
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select pr.role, pr.status, pr.number, pr.year, pr.signed_on::text as signed_on,
        pr.starts_on::text as starts_on, pr.ends_on::text as ends_on, pr.allows_accession,
        pr.pncp_purchase_cnpj, pr.pncp_purchase_year, pr.pncp_purchase_sequence,
        (select d.id from contracts.price_registration_documents d
          where d.price_registration_id = pr.id and d.kind = 'ata_assinada' and d.status = 'current'
          order by d.created_at desc limit 1) as signed_document_id
      from contracts.price_registrations pr where pr.id = ${id}`);
    const r = rows[0]!;
    const { rows: parties } = await tx.execute<{
      kind: string;
      cnpj: string | null;
      unit_code: string | null;
    }>(sql`
      select p.kind, coalesce(o.cnpj, a.cnpj) as cnpj,
        coalesce(u.pncp_unit_code, o.pncp_unit_code, a.unit_code) as unit_code
      from contracts.price_registration_parties p
      left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
      left join core.organizational_units u on u.tenant_id = p.tenant_id and u.id = p.managing_unit_id
      left join contracts.external_agencies a on a.tenant_id = p.tenant_id and a.id = p.external_agency_id
      where p.price_registration_id = ${id} and p.active
      order by case p.kind when 'gerenciador' then 1 when 'participante' then 2 else 3 end`);
    const purchaseCnpj = r.pncp_purchase_cnpj as string | null;
    const list = parties.map((p) => ({
      kind: (p.kind === 'gerenciador' ? 1 : p.kind === 'participante' ? 2 : 3) as 1 | 2 | 3,
      cnpj: p.cnpj,
      unitCode: p.unit_code,
    }));
    if (!list.some((p) => p.kind === 1)) {
      list.unshift({ kind: 1, cnpj: org.cnpj, unitCode: org.pncp_unit_code });
    }
    return {
      signedDocumentId: (r.signed_document_id as string | null) ?? null,
      source: {
        role: r.role as string,
        status: r.status as string,
        purchase: purchaseCnpj
          ? {
              cnpj: purchaseCnpj,
              year: r.pncp_purchase_year as number,
              sequence: r.pncp_purchase_sequence as number,
            }
          : null,
        number: r.number as string,
        year: r.year as number,
        signedOn: (r.signed_on as string | null) ?? null,
        startsOn: r.starts_on as string,
        endsOn: r.ends_on as string,
        allowsAccession: r.allows_accession as boolean,
        parties: list,
      },
    };
  }
}

function recordPath(r: ActiveRecord, kind: 'contratos'): string {
  return `/v1/orgaos/${r.cnpj}/${kind}/${r.year}/${r.sequence}`;
}

function fileOf(ref: PncpFileRef) {
  return { fileId: ref.fileId, title: ref.title, typeCode: ref.typeCode, sha256: ref.sha256 };
}
