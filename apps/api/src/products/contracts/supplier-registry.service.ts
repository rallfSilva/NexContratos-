import { Injectable } from '@nestjs/common';
import type {
  DocumentSituation,
  SupplierBankAccount,
  SupplierContact,
  SupplierDocument,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { FieldCrypto } from '../../common/crypto/field-crypto.service';
import { ProblemException } from '../../common/problem/problem.exception';

/** Janela padrão do alerta de certidões; o órgão ajusta em `contracts.certificate_alert_days`. */
export const DEFAULT_CERTIFICATE_DAYS = 30;

export async function certificateAlertDays(tx: Transaction): Promise<number> {
  const { rows } = await tx.execute<{ value: unknown }>(
    sql`select value from core.tenant_settings where key = 'contracts.certificate_alert_days'`,
  );
  const v = Number(rows[0]?.value);
  return Number.isInteger(v) && v > 0 && v <= 180 ? v : DEFAULT_CERTIFICATE_DAYS;
}

/** Situação calculada pela validade, nunca gravada (sempre coerente com a data de hoje). */
export const SITUATION_SQL = (days: number) => sql`
  case
    when d.status = 'superseded' then 'superseded'
    when d.valid_until is null then 'no_expiry'
    when d.valid_until < current_date then 'expired'
    when d.valid_until <= current_date + ${days}::int then 'expiring'
    else 'valid'
  end`;

const mask = (v: string) =>
  v.length <= 4 ? '••••' : `${'•'.repeat(Math.min(v.length - 4, 8))}${v.slice(-4)}`;

/** Leitura dos cadastros ligados ao fornecedor (contatos, contas e documentos). */
@Injectable()
export class SupplierRegistryService {
  constructor(private readonly crypto: FieldCrypto) {}

  async assertSupplier(tx: Transaction, supplierId: string, forUpdate = false) {
    const { rows } = await tx.execute<{ id: string; status: string }>(sql`
      select id, status from contracts.suppliers where id = ${supplierId} and deleted_at is null
      ${forUpdate ? sql`for update` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Fornecedor não encontrado.');
    return rows[0];
  }

  async contacts(tx: Transaction, supplierId: string): Promise<SupplierContact[]> {
    const { rows } = await tx.execute<{
      id: string;
      kind: SupplierContact['kind'];
      name: string;
      job_title: string | null;
      email: string | null;
      phone: string | null;
      notes: string | null;
    }>(sql`
      select id, kind, name, job_title, email, phone, notes from contracts.supplier_contacts
      where supplier_id = ${supplierId} and deleted_at is null
      order by kind = 'representante_legal' desc, name`);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      jobTitle: r.job_title,
      email: r.email,
      phone: r.phone,
      notes: r.notes,
    }));
  }

  async bankAccounts(
    tx: Transaction,
    supplierId: string,
    reveal: boolean,
  ): Promise<SupplierBankAccount[]> {
    const { rows } = await tx.execute<{
      id: string;
      bank_code: string;
      bank_name: string | null;
      account_type: SupplierBankAccount['accountType'];
      branch_encrypted: string;
      account_encrypted: string;
      account_last4: string;
      pix_key_encrypted: string | null;
      is_primary: boolean;
    }>(sql`
      select id, bank_code, bank_name, account_type, branch_encrypted, account_encrypted,
        account_last4, pix_key_encrypted, is_primary
      from contracts.supplier_bank_accounts
      where supplier_id = ${supplierId} and deleted_at is null
      order by is_primary desc, created_at`);
    return rows.map((r) => {
      const open = reveal && this.crypto.available;
      return {
        id: r.id,
        bankCode: r.bank_code,
        bankName: r.bank_name,
        accountType: r.account_type,
        branch: open ? this.crypto.decrypt(r.branch_encrypted) : '••••',
        account: open ? this.crypto.decrypt(r.account_encrypted) : `••••${r.account_last4}`,
        pixKey: r.pix_key_encrypted
          ? open
            ? this.crypto.decrypt(r.pix_key_encrypted)
            : mask(this.crypto.available ? this.crypto.decrypt(r.pix_key_encrypted) : '')
          : null,
        isPrimary: r.is_primary,
        masked: !open,
      };
    });
  }

  async documents(
    tx: Transaction,
    supplierId: string,
    opts: { includeSuperseded?: boolean; id?: string } = {},
  ): Promise<SupplierDocument[]> {
    const days = await certificateAlertDays(tx);
    const { rows } = await tx.execute<{
      id: string;
      kind: SupplierDocument['kind'];
      description: string | null;
      number: string | null;
      issuer: string | null;
      issued_on: string | null;
      valid_until: string | null;
      situation: DocumentSituation;
      days_to_expire: number | null;
      file_id: string | null;
      file_name: string | null;
      mime_type: string | null;
      size_bytes: string | null;
      notes: string | null;
      created_at: Date;
    }>(sql`
      select d.id, d.kind, d.description, d.number, d.issuer, d.issued_on::text as issued_on,
        d.valid_until::text as valid_until, ${SITUATION_SQL(days)} as situation,
        (d.valid_until - current_date)::int as days_to_expire,
        f.id as file_id, f.original_name as file_name, f.mime_type, f.size_bytes, d.notes,
        d.created_at
      from contracts.supplier_documents d
      left join core.files f on f.tenant_id = d.tenant_id and f.id = d.file_id
      where d.supplier_id = ${supplierId} and d.deleted_at is null
        and (${opts.includeSuperseded ?? false} or d.status = 'current')
        and (${opts.id ?? null}::uuid is null or d.id = ${opts.id ?? null})
      order by d.status, d.valid_until nulls last, d.kind`);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      number: r.number,
      issuer: r.issuer,
      issuedOn: r.issued_on,
      validUntil: r.valid_until,
      situation: r.situation,
      daysToExpire: r.valid_until ? r.days_to_expire : null,
      file: r.file_id
        ? {
            id: r.file_id,
            name: r.file_name!,
            mimeType: r.mime_type!,
            sizeBytes: Number(r.size_bytes),
          }
        : null,
      notes: r.notes,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
}
