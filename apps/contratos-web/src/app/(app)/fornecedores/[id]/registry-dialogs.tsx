'use client';

import {
  BANK_ACCOUNT_TYPES,
  CERTIFICATE_KINDS,
  CONTACT_KINDS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  SUPPLIER_DOCUMENT_KINDS,
  type SupplierContact,
  type SupplierDocument,
} from '@nexmind/contracts';
import { FormField, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitReason, KitSelect, KitTextarea } from '@/components/kit-field';
import { addBankAccount, addDocument, saveContact, updateDocument } from '../actions';

/** Inclui ou altera um contato ou representante do fornecedor. */
export function ContactDialog({
  supplierId,
  contact,
}: {
  supplierId: string;
  contact?: SupplierContact;
}) {
  return (
    <FormDialog
      action={saveContact}
      title={contact ? 'Alterar contato' : 'Incluir contato'}
      description="Representante legal, procurador, preposto ou contato da empresa."
      triggerLabel={contact ? 'Alterar' : 'Incluir contato'}
      triggerVariant={contact ? 'ghost' : 'secondary'}
      submitLabel={contact ? 'Salvar' : 'Incluir'}
      hidden={{ supplierId, ...(contact ? { contactId: contact.id } : {}) }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitSelect
            kit={kit}
            name="kind"
            label="Tipo"
            required
            options={CONTACT_KINDS}
            initial={contact?.kind ?? 'comercial'}
          />
          <KitInput kit={kit} name="name" label="Nome" required initial={contact?.name ?? null} />
          <KitInput kit={kit} name="jobTitle" label="Cargo" initial={contact?.jobTitle ?? null} />
          <KitInput
            kit={kit}
            name="email"
            label="E-mail"
            type="email"
            initial={contact?.email ?? null}
          />
          <KitInput
            kit={kit}
            name="phone"
            label="Telefone"
            type="tel"
            initial={contact?.phone ?? null}
          />
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="notes"
              label="Observações"
              initial={contact?.notes ?? null}
            />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Cadastra conta bancária. Agência e conta são cifradas na API; exige motivo. */
export function BankDialog({ supplierId }: { supplierId: string }) {
  return (
    <FormDialog
      action={addBankAccount}
      title="Incluir dados bancários"
      description="Agência, conta e chave Pix ficam cifradas. Só o setor financeiro vê os números completos."
      triggerLabel="Incluir conta"
      submitLabel="Incluir"
      hidden={{ supplierId }}
    >
      {(kit) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput
              kit={kit}
              name="bankCode"
              label="Código do banco"
              required
              hint="3 dígitos, ex.: 001."
            />
            <KitInput kit={kit} name="bankName" label="Banco" />
            <KitSelect
              kit={kit}
              name="accountType"
              label="Tipo de conta"
              required
              options={BANK_ACCOUNT_TYPES}
            />
            <KitInput kit={kit} name="branch" label="Agência" required />
            <KitInput kit={kit} name="account" label="Conta com dígito" required />
            <KitInput kit={kit} name="pixKey" label="Chave Pix" />
          </div>
          <div className="flex items-center gap-2">
            <input
              id={kit.id('isPrimary')}
              name="isPrimary"
              type="checkbox"
              defaultChecked={kit.state.values?.isPrimary === 'on'}
              className="size-4 rounded border-line-strong"
            />
            <label htmlFor={kit.id('isPrimary')} className="text-sm text-fg">
              Conta principal para pagamentos
            </label>
          </div>
          <KitReason kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

const ACCEPT = DOCUMENT_MIME_TYPES.join(',');
const MAX_MB = Math.round(DOCUMENT_MAX_BYTES / 1024 / 1024);

/** Inclui documento ou certidão com arquivo, ou altera os dados de um existente. */
export function DocumentDialog({
  supplierId,
  document,
}: {
  supplierId: string;
  document?: SupplierDocument;
}) {
  return (
    <FormDialog
      action={document ? updateDocument : addDocument}
      title={document ? 'Alterar documento' : 'Incluir documento ou certidão'}
      description={
        document
          ? 'O tipo e o arquivo não mudam. Para um arquivo novo, inclua outro documento.'
          : `Certidões exigem a validade e substituem a anterior do mesmo tipo. Arquivo PDF, PNG ou JPEG de até ${MAX_MB} MB.`
      }
      triggerLabel={document ? 'Alterar' : 'Incluir documento'}
      triggerVariant={document ? 'ghost' : 'secondary'}
      submitLabel={document ? 'Salvar' : 'Incluir'}
      hidden={{ supplierId, ...(document ? { documentId: document.id, kind: document.kind } : {}) }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          {document ? null : (
            <KitSelect
              kit={kit}
              name="kind"
              label="Tipo"
              required
              options={SUPPLIER_DOCUMENT_KINDS}
              hint={`Com validade obrigatória: ${CERTIFICATE_KINDS.length} tipos de certidão.`}
            />
          )}
          <KitInput kit={kit} name="number" label="Número" initial={document?.number ?? null} />
          <KitInput
            kit={kit}
            name="issuer"
            label="Órgão emissor"
            initial={document?.issuer ?? null}
          />
          <KitInput
            kit={kit}
            name="issuedOn"
            label="Emissão"
            type="date"
            initial={document?.issuedOn ?? null}
          />
          <KitInput
            kit={kit}
            name="validUntil"
            label="Validade"
            type="date"
            initial={document?.validUntil ?? null}
          />
          <div className="sm:col-span-2">
            <KitInput
              kit={kit}
              name="description"
              label="Descrição"
              initial={document?.description ?? null}
            />
          </div>
          {document ? null : (
            <div className="sm:col-span-2">
              <FormField
                label="Arquivo"
                name={kit.id('arquivo')}
                error={kit.err('arquivo') ?? kit.err('file')}
                hint="O arquivo é guardado com o código de verificação (SHA-256)."
              >
                <input
                  id={kit.id('arquivo')}
                  name="arquivo"
                  type="file"
                  accept={ACCEPT}
                  className="block w-full text-sm text-fg file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm"
                  {...invalid(kit.id('arquivo'), kit.err('arquivo') ?? kit.err('file'))}
                />
              </FormField>
            </div>
          )}
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="notes"
              label="Observações"
              initial={document?.notes ?? null}
            />
          </div>
        </div>
      )}
    </FormDialog>
  );
}
