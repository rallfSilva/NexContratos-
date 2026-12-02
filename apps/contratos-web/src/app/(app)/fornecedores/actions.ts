'use server';

import type { SupplierInput } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text, texts } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const COMMON = [
  'name',
  'tradeName',
  'stateRegistration',
  'municipalRegistration',
  'email',
  'phone',
  'street',
  'streetNumber',
  'complement',
  'district',
  'postalCode',
  'city',
  'ibgeCode',
  'uf',
  'notes',
] as const;

const done = (supplierId: string, ok: string, anchor = ''): never => {
  revalidatePath(`/fornecedores/${supplierId}`);
  redirect(`/fornecedores/${supplierId}?ok=${ok}${anchor}`);
};

export async function createSupplier(_prev: FormState, fd: FormData): Promise<FormState> {
  const body: SupplierInput = {
    ...texts(fd, COMMON),
    personType: text(fd, 'personType') === 'pf' ? 'pf' : 'pj',
    document: text(fd, 'document'),
  };
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/suppliers', {
      method: 'POST',
      body: JSON.stringify(body),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fornecedores');
  redirect(`/fornecedores/${id}?ok=criado`);
}

export async function updateSupplier(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/suppliers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...texts(fd, COMMON),
        status: text(fd, 'status') === 'inactive' ? 'inactive' : 'active',
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/fornecedores');
  return done(id, 'salvo');
}

// --------------------------------------------------------------------- contatos
const CONTACT = ['kind', 'name', 'jobTitle', 'email', 'phone', 'notes'] as const;

export async function saveContact(_prev: FormState, fd: FormData): Promise<FormState> {
  const supplierId = text(fd, 'supplierId');
  const contactId = text(fd, 'contactId');
  try {
    await api(
      contactId
        ? `/v1/supplier-contacts/${encodeURIComponent(contactId)}`
        : `/v1/suppliers/${encodeURIComponent(supplierId)}/contacts`,
      { method: contactId ? 'PATCH' : 'POST', body: JSON.stringify(texts(fd, CONTACT)) },
    );
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(supplierId, contactId ? 'contato-salvo' : 'contato-incluido', '#contatos');
}

// ---------------------------------------------------- contas, documentos e exclusões
const CHILD_PATHS = {
  contact: 'supplier-contacts',
  bank: 'supplier-bank-accounts',
  document: 'supplier-documents',
} as const;

/** Exclusão (ou conta principal) com motivo: `kind` diz qual cadastro, `op` a operação. */
export async function supplierChildAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const supplierId = text(fd, 'supplierId');
  const kind = text(fd, 'kind') as keyof typeof CHILD_PATHS;
  const op = text(fd, 'op') === 'primary' ? 'primary' : 'remove';
  if (!(kind in CHILD_PATHS) || (op === 'primary' && kind !== 'bank')) {
    return { message: 'Operação desconhecida.' };
  }
  try {
    await api(`/v1/${CHILD_PATHS[kind]}/${encodeURIComponent(text(fd, 'childId'))}/${op}`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  const ok = op === 'primary' ? 'conta-principal' : `${kind}-excluido`;
  return done(
    supplierId,
    ok,
    kind === 'contact' ? '#contatos' : kind === 'bank' ? '#contas' : '#documentos',
  );
}

export async function addBankAccount(_prev: FormState, fd: FormData): Promise<FormState> {
  const supplierId = text(fd, 'supplierId');
  try {
    await api(`/v1/suppliers/${encodeURIComponent(supplierId)}/bank-accounts`, {
      method: 'POST',
      body: JSON.stringify({
        ...texts(fd, [
          'bankCode',
          'bankName',
          'accountType',
          'branch',
          'account',
          'pixKey',
          'reason',
        ] as const),
        isPrimary: checked(fd, 'isPrimary'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(supplierId, 'conta-incluida', '#contas');
}

function documentBody(fd: FormData) {
  return {
    ...texts(fd, ['kind', 'description', 'number', 'issuer', 'notes'] as const),
    issuedOn: orNull(fd, 'issuedOn'),
    validUntil: orNull(fd, 'validUntil'),
  };
}

export async function addDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const supplierId = text(fd, 'supplierId');
  const file = fd.get('arquivo');
  const multipart = new FormData();
  multipart.set('dados', JSON.stringify(documentBody(fd)));
  if (file instanceof File && file.size > 0) multipart.set('arquivo', file, file.name);
  try {
    await api(`/v1/suppliers/${encodeURIComponent(supplierId)}/documents`, {
      method: 'POST',
      body: multipart,
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(supplierId, 'documento-incluido', '#documentos');
}

export async function updateDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const supplierId = text(fd, 'supplierId');
  try {
    await api(`/v1/supplier-documents/${encodeURIComponent(text(fd, 'documentId'))}`, {
      method: 'PATCH',
      body: JSON.stringify(documentBody(fd)),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(supplierId, 'documento-salvo', '#documentos');
}
