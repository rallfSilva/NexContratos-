'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const orNull = (v: string) => (v === '' ? null : v);

/** Valor digitado em reais ("1.250.000,50" ou "1250000.50") → "1250000.50". */
function toDecimal(raw: string): string {
  const v = raw.replace(/\s|R\$/g, '');
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
}

function parseItems(raw: string) {
  try {
    const rows = JSON.parse(raw || '[]') as {
      description: string;
      unit: string;
      quantity: string;
      unitPrice: string;
    }[];
    return rows
      .filter((r) => r.description.trim() || r.quantity || r.unitPrice)
      .map((r) => ({
        description: r.description,
        unit: r.unit,
        quantity: toDecimal(r.quantity),
        unitPrice: toDecimal(r.unitPrice),
      }));
  } catch {
    return [];
  }
}

const parseIds = (raw: string): string[] => {
  try {
    const v = JSON.parse(raw || '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const intOrNull = (v: string) => (v === '' ? null : Number.parseInt(v, 10));
const moneyOrNull = (v: string) => (v === '' ? null : toDecimal(v));

/** Campos que continuam editáveis depois da aprovação. */
function editableBody(fd: FormData) {
  return {
    managingUnitId: orNull(text(fd, 'managingUnitId')),
    supplierRepresentativeId: orNull(text(fd, 'supplierRepresentativeId')),
    processNumber: text(fd, 'processNumber'),
    procurementNumber: text(fd, 'procurementNumber'),
    instrumentType: text(fd, 'instrumentType') || 'contrato',
    instrumentNumber: text(fd, 'instrumentNumber'),
    objectDetails: text(fd, 'objectDetails'),
    categoryId: text(fd, 'categoryId'),
    characteristicIds: parseIds(text(fd, 'characteristicIds')),
    procurementOrigin: text(fd, 'procurementOrigin'),
    biddingModality: orNull(text(fd, 'biddingModality')),
    biddingNumber: text(fd, 'biddingNumber'),
    biddingYear: intOrNull(text(fd, 'biddingYear')),
    legalRegime: text(fd, 'legalRegime') || 'lei_14133',
    legalBasis: text(fd, 'legalBasis'),
    legalArticle: text(fd, 'legalArticle'),
    legalItem: text(fd, 'legalItem'),
    pncpControlNumber: text(fd, 'pncpControlNumber'),
    pncpUrl: text(fd, 'pncpUrl'),
    pncpPurchaseCnpj: orNull(text(fd, 'pncpPurchaseCnpj')),
    pncpPurchaseYear: intOrNull(text(fd, 'pncpPurchaseYear')),
    pncpPurchaseSequence: intOrNull(text(fd, 'pncpPurchaseSequence')),
    pncpAtaSequence: intOrNull(text(fd, 'pncpAtaSequence')),
    estimatedValue: moneyOrNull(text(fd, 'estimatedValue')),
    baseDate: orNull(text(fd, 'baseDate')),
    financialNotes: text(fd, 'financialNotes'),
    signedOn: orNull(text(fd, 'signedOn')),
    publishedOn: orNull(text(fd, 'publishedOn')),
    executionStartsOn: orNull(text(fd, 'executionStartsOn')),
    expectedEndOn: orNull(text(fd, 'expectedEndOn')),
    termQuantity: intOrNull(text(fd, 'termQuantity')),
    termUnit: orNull(text(fd, 'termUnit')),
    validityRegime: orNull(text(fd, 'validityRegime')),
    termNotes: text(fd, 'termNotes'),
    extensionPossibility: text(fd, 'extensionPossibility') || 'a_avaliar',
    notes: text(fd, 'notes'),
  };
}

function contractBody(fd: FormData) {
  return {
    ...editableBody(fd),
    organizationId: text(fd, 'organizationId'),
    supplierId: text(fd, 'supplierId'),
    number: text(fd, 'number'),
    year: intOrNull(text(fd, 'year')),
    object: text(fd, 'object'),
    startsOn: text(fd, 'startsOn'),
    endsOn: text(fd, 'endsOn'),
    globalValue: toDecimal(text(fd, 'globalValue')),
    items: parseItems(text(fd, 'items')),
  };
}

export async function createContract(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>('/v1/contracts', {
      method: 'POST',
      body: JSON.stringify(contractBody(fd)),
    }));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/contratos');
  redirect(`/contratos/${id}?ok=criado`);
}

export async function updateContract(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const draft = text(fd, 'status') === 'draft';
  const reason = text(fd, 'reason');
  const version = Number(text(fd, 'version'));
  const body = draft
    ? { ...contractBody(fd), version, ...(reason ? { reason } : {}) }
    : { ...editableBody(fd), reason, version };
  try {
    await api(`/v1/contracts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?ok=salvo`);
}

/** Ações da página do contrato que só pedem motivo (ou nada). */
export async function contractAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  const reason = text(fd, 'reason');
  const path = `/v1/contracts/${encodeURIComponent(id)}`;
  const calls: Record<string, [string, unknown, string]> = {
    approve: [`${path}/approve`, {}, 'aprovado'],
    suspend: [`${path}/status`, { action: 'suspend', reason }, 'suspenso'],
    resume: [`${path}/status`, { action: 'resume', reason }, 'retomado'],
    close: [`${path}/status`, { action: 'close', reason }, 'encerrado'],
    cancel: [`${path}/cancel`, { reason }, 'cancelado'],
  };
  const call = calls[op];
  if (!call) return { message: 'Ação desconhecida.' };
  try {
    await api(call[0], { method: 'POST', body: JSON.stringify(call[1]) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?ok=${call[2]}`);
}

export async function designate(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'contractId');
  try {
    await api(`/v1/contracts/${encodeURIComponent(id)}/designations`, {
      method: 'POST',
      body: JSON.stringify({
        membershipId: text(fd, 'membershipId'),
        role: text(fd, 'role'),
        isSubstitute: fd.get('isSubstitute') === 'on',
        actNumber: text(fd, 'actNumber'),
        startsOn: text(fd, 'startsOn'),
        endsOn: orNull(text(fd, 'endsOn')),
        orgUnitId: orNull(text(fd, 'orgUnitId')),
        designatedOn: orNull(text(fd, 'designatedOn')),
        actDocumentId: orNull(text(fd, 'actDocumentId')),
        replacesDesignationId: orNull(text(fd, 'replacesDesignationId')),
        reason: text(fd, 'reason'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  const replaced = text(fd, 'replacesDesignationId') !== '';
  revalidatePath(`/contratos/${id}`);
  redirect(`/contratos/${id}?aba=responsaveis&ok=${replaced ? 'substituido' : 'designado'}`);
}

export async function revokeDesignation(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/designations/${encodeURIComponent(text(fd, 'id'))}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=responsaveis&ok=revogado`);
}

// ------------------------------------------------------------------ itens
function itemBody(fd: FormData) {
  return {
    description: text(fd, 'description'),
    unit: text(fd, 'unit'),
    quantity: toDecimal(text(fd, 'quantity')),
    unitPrice: toDecimal(text(fd, 'unitPrice')),
    code: text(fd, 'code'),
    specification: text(fd, 'specification'),
    brandModel: text(fd, 'brandModel'),
    notes: text(fd, 'notes'),
  };
}

/** Inclui (rascunho) ou altera um item. Depois da aprovação só os descritivos mudam, com motivo. */
export async function saveItem(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const itemId = text(fd, 'itemId');
  const draft = text(fd, 'status') === 'draft';
  try {
    if (itemId) {
      const body = draft
        ? itemBody(fd)
        : {
            description: text(fd, 'description'),
            code: text(fd, 'code'),
            specification: text(fd, 'specification'),
            brandModel: text(fd, 'brandModel'),
            notes: text(fd, 'notes'),
            reason: text(fd, 'reason'),
          };
      await api(`/v1/contract-items/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
    } else {
      await api(`/v1/contracts/${encodeURIComponent(contractId)}/items`, {
        method: 'POST',
        body: JSON.stringify(itemBody(fd)),
      });
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=itens&ok=item`);
}

export async function removeItem(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/contract-items/${encodeURIComponent(text(fd, 'id'))}/remove`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=itens&ok=item_removido`);
}

// ------------------------------------------------------------ documentos
/** Anexa documento ou nova versão (multipart para a API: `dados` + `arquivo`). */
export async function addContractDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const file = fd.get('arquivo');
  const supersedesId = orNull(text(fd, 'supersedesId'));
  const multipart = new FormData();
  multipart.set(
    'dados',
    JSON.stringify({
      kind: text(fd, 'kind'),
      title: text(fd, 'title'),
      description: text(fd, 'description'),
      documentDate: orNull(text(fd, 'documentDate')),
      supersedesId,
      reason: text(fd, 'reason'),
    }),
  );
  if (file instanceof File && file.size > 0) multipart.set('arquivo', file, file.name);
  try {
    await api(`/v1/contracts/${encodeURIComponent(contractId)}/documents`, {
      method: 'POST',
      body: multipart,
    });
  } catch (error) {
    const values = formValues(fd);
    delete values.arquivo;
    return stateFromError(error, values);
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=documentos&ok=${supersedesId ? 'versao' : 'documento'}`);
}

export async function cancelContractDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/contract-documents/${encodeURIComponent(text(fd, 'id'))}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=documentos&ok=documento_cancelado`);
}
