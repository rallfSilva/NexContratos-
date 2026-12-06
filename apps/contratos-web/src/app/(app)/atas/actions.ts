'use server';

import type { PrItemImportResult } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { toQuantity } from '@/lib/atas-ui';
import { toDecimal, withWarnings } from '@/lib/finance-ui';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

type Write = { id: string; warnings?: string[] };

const enc = encodeURIComponent;

/** Volta para a aba da ata com a confirmação e os avisos que não impediram a gravação. */
const done = (id: string, aba: string | null, ok: string, warnings?: string[]): never => {
  revalidatePath('/atas');
  revalidatePath(`/atas/${id}`);
  const tab = aba ? `aba=${aba}&` : '';
  redirect(withWarnings(`/atas/${id}?${tab}ok=${ok}`, warnings));
};

const send = <T = Write>(path: string, method: string, body: unknown) =>
  api<T>(path, { method, body: JSON.stringify(body) });

// --------------------------------------------------------------------------- dados da ata

const OPTIONAL_TEXT = [
  'processNumber',
  'biddingModality',
  'biddingNumber',
  'judgmentCriterion',
  'regulation',
  'irpNumber',
  'pncpControlNumber',
  'pncpUrl',
  'pncpPurchaseCnpj',
  'pncpPurchaseYear',
  'pncpPurchaseSequence',
  'notes',
] as const;
const OPTIONAL_DATE = ['irpStartsOn', 'irpEndsOn', 'signedOn', 'pncpPublishedOn'] as const;

/** Campos que não mudam por edição depois da entrada em vigor (a API confere). */
const LOCKED_AFTER_DRAFT = [
  'number',
  'year',
  'organizationId',
  'managerAgencyId',
  'legalRegime',
  'procurementOrigin',
  'startsOn',
  'endsOn',
];

function registrationBody(fd: FormData): Record<string, unknown> {
  const body: Record<string, unknown> = {
    number: text(fd, 'number').trim(),
    // sem ano, vale o do início da vigência; sem os dois, o erro aparece no início da vigência
    year:
      text(fd, 'year').trim() ||
      text(fd, 'startsOn').slice(0, 4) ||
      String(new Date().getFullYear()),
    organizationId: text(fd, 'organizationId'),
    managingUnitId: orNull(fd, 'managingUnitId'),
    object: text(fd, 'object'),
    procurementOrigin: text(fd, 'procurementOrigin') || 'licitacao',
    biddingYear: orNull(fd, 'biddingYear'),
    legalRegime: text(fd, 'legalRegime') || 'lei_14133',
    startsOn: text(fd, 'startsOn'),
    endsOn: text(fd, 'endsOn'),
    allowsAccession: checked(fd, 'allowsAccession'),
  };
  for (const k of OPTIONAL_TEXT) body[k] = orNull(fd, k);
  for (const k of OPTIONAL_DATE) body[k] = orNull(fd, k);
  return body;
}

export async function createRegistration(_prev: FormState, fd: FormData): Promise<FormState> {
  const role = text(fd, 'role');
  const body: Record<string, unknown> = { role, ...registrationBody(fd) };
  if (role !== 'gerenciador') body.managerAgencyId = orNull(fd, 'managerAgencyId');
  let res: Write;
  try {
    res = await send('/v1/price-registrations', 'POST', body);
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(res.id, null, 'criada', res.warnings);
}

export async function updateRegistration(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const draft = text(fd, 'status') === 'rascunho';
  const body = registrationBody(fd);
  if (text(fd, 'role') !== 'gerenciador') body.managerAgencyId = orNull(fd, 'managerAgencyId');
  if (!draft) for (const k of LOCKED_AFTER_DRAFT) delete body[k];
  body.reason = orNull(fd, 'reason');
  let res: Write;
  try {
    res = await send(`/v1/price-registrations/${enc(id)}`, 'PATCH', body);
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'dados', 'salva', res.warnings);
}

export async function changeRegistrationStatus(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const status = text(fd, 'status');
  let res: Write;
  try {
    res = await send(`/v1/price-registrations/${enc(id)}/status`, 'POST', {
      status,
      reason: text(fd, 'reason'),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, null, `situacao-${status}`, res.warnings);
}

export async function extendRegistration(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let res: Write;
  try {
    res = await send(`/v1/price-registrations/${enc(id)}/extensions`, 'POST', {
      endsOn: text(fd, 'endsOn'),
      effectiveOn: text(fd, 'effectiveOn'),
      justification: text(fd, 'justification'),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'dados', 'prorrogada', res.warnings);
}

export async function deleteRegistration(_prev: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/price-registrations/${enc(text(fd, 'id'))}`, { method: 'DELETE' });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/atas');
  redirect('/atas?ok=excluida');
}

// ------------------------------------------------------------------------------- partes

export async function addParty(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  // o seletor junta entidades do órgão ("org:<id>") e órgãos externos ("ext:<id>")
  const [source, targetId] = text(fd, 'target').split(':');
  const body = {
    kind: text(fd, 'kind'),
    organizationId: source === 'org' ? targetId : null,
    externalAgencyId: source === 'ext' ? targetId : null,
    joinedOn: orNull(fd, 'joinedOn'),
    notes: orNull(fd, 'notes'),
  };
  let res: Write;
  try {
    res = await send(`/v1/price-registrations/${enc(id)}/parties`, 'POST', body);
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    const fe = state.fieldErrors ?? {};
    const targetError = fe.organizationId ?? fe.externalAgencyId;
    if (targetError) fe.target = targetError;
    return { ...state, fieldErrors: fe };
  }
  return done(id, 'participantes', 'parte-incluida', res.warnings);
}

export async function removeParty(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/price-registrations/${enc(id)}/parties/${enc(text(fd, 'partyId'))}`, {
      method: 'DELETE',
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'participantes', 'parte-excluida');
}

// -------------------------------------------------------------------------- fornecedores

export async function addRegistrationSupplier(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const position = text(fd, 'position') || 'titular';
  let res: Write;
  try {
    res = await send(`/v1/price-registrations/${enc(id)}/suppliers`, 'POST', {
      supplierId: text(fd, 'supplierId'),
      position,
      classification: text(fd, 'classification') || '1',
      reserveKind: position === 'reserva' ? orNull(fd, 'reserveKind') : null,
      signedOn: orNull(fd, 'signedOn'),
      notes: orNull(fd, 'notes'),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'fornecedores', 'fornecedor-incluido', res.warnings);
}

export async function removeRegistrationSupplier(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/price-registrations/${enc(id)}/suppliers/${enc(text(fd, 'rowId'))}`, {
      method: 'DELETE',
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'fornecedores', 'fornecedor-excluido');
}

// --------------------------------------------------------------------------------- itens

const ITEM_TEXT = [
  'lot',
  'catalogCode',
  'brand',
  'model',
  'specification',
  'region',
  'notes',
] as const;

export async function saveRegistrationItem(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const itemId = text(fd, 'itemId');
  const body: Record<string, unknown> = {
    number: text(fd, 'number'),
    description: text(fd, 'description'),
    unit: text(fd, 'unit'),
    registrationSupplierId: text(fd, 'registrationSupplierId'),
    registeredQuantity: toQuantity(text(fd, 'registeredQuantity')),
    unitPrice: toDecimal(text(fd, 'unitPrice')),
  };
  for (const k of ITEM_TEXT) body[k] = orNull(fd, k);
  // distribuição: campos "alloc:<parte>"; todos vazios = distribuição padrão da API
  const allocations = [...fd.entries()]
    .filter(([k, v]) => k.startsWith('alloc:') && typeof v === 'string' && v.trim())
    .map(([k, v]) => ({ partyId: k.slice(6), quantity: toQuantity(String(v)) }));
  if (allocations.length > 0) body.allocations = allocations;
  let res: Write;
  try {
    res = await send(
      itemId
        ? `/v1/price-registrations/${enc(id)}/items/${enc(itemId)}`
        : `/v1/price-registrations/${enc(id)}/items`,
      itemId ? 'PATCH' : 'POST',
      body,
    );
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    if (state.fieldErrors?.allocations) state.message = state.fieldErrors.allocations;
    return state;
  }
  return done(id, 'itens', itemId ? 'item-salvo' : 'item-incluido', res.warnings);
}

export async function removeRegistrationItem(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/price-registrations/${enc(id)}/items/${enc(text(fd, 'itemId'))}`, {
      method: 'DELETE',
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'itens', 'item-excluido');
}

/** Estado da importação: a prévia volta para a tela; a gravação redireciona. */
export interface ImportState extends FormState {
  preview?: PrItemImportResult;
  format?: 'csv' | 'xlsx';
  content?: string;
  fileName?: string;
}

export async function importRegistrationItems(
  prev: ImportState,
  fd: FormData,
): Promise<ImportState> {
  const id = text(fd, 'id');
  const confirm = text(fd, 'confirm') === 'true';
  let format: 'csv' | 'xlsx';
  let content: string;
  let fileName: string;
  if (confirm && prev.content && prev.format) {
    ({ format, content } = prev);
    fileName = prev.fileName ?? '';
  } else {
    const file = fd.get('arquivo');
    if (!(file instanceof File) || file.size === 0) {
      return { fieldErrors: { arquivo: 'escolha o arquivo CSV ou XLSX' } };
    }
    if (file.size > 5 * 1024 * 1024) {
      return { fieldErrors: { arquivo: 'o arquivo passa de 5 MB' } };
    }
    fileName = file.name;
    format = /\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv';
    const bytes = Buffer.from(await file.arrayBuffer());
    content = format === 'xlsx' ? bytes.toString('base64') : bytes.toString('utf8');
  }
  let result: PrItemImportResult;
  try {
    result = await send<PrItemImportResult>(
      `/v1/price-registrations/${enc(id)}/items/import`,
      'POST',
      { format, content, dryRun: !confirm },
    );
  } catch (error) {
    const state = stateFromError(error, {});
    const contentError = state.fieldErrors?.content;
    return {
      ...state,
      ...(contentError ? { fieldErrors: { arquivo: contentError } } : {}),
    };
  }
  if (confirm && result.imported > 0) {
    return done(id, 'itens', `importados-${result.imported}`);
  }
  return { preview: result, format, content, fileName };
}

// ---------------------------------------------------------------------------- documentos

export async function addRegistrationDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const supersedesId = orNull(fd, 'supersedesId');
  const multipart = new FormData();
  multipart.set(
    'dados',
    JSON.stringify({
      kind: text(fd, 'kind'),
      title: text(fd, 'title'),
      description: orNull(fd, 'description'),
      documentDate: orNull(fd, 'documentDate'),
      supersedesId,
      reason: orNull(fd, 'reason'),
      publicationVehicle: orNull(fd, 'publicationVehicle'),
      publicationReference: orNull(fd, 'publicationReference'),
    }),
  );
  const file = fd.get('arquivo');
  if (file instanceof File && file.size > 0) multipart.set('arquivo', file, file.name);
  try {
    await api(`/v1/price-registrations/${enc(id)}/documents`, { method: 'POST', body: multipart });
  } catch (error) {
    const values = formValues(fd);
    delete values.arquivo;
    return stateFromError(error, values);
  }
  return done(id, 'documentos', supersedesId ? 'versao' : 'documento');
}

export async function cancelRegistrationDocument(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await send(`/v1/price-registration-documents/${enc(text(fd, 'documentId'))}/cancel`, 'POST', {
      reason: text(fd, 'reason'),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return done(id, 'documentos', 'documento-cancelado');
}
