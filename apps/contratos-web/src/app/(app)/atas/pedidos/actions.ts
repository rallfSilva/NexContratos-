'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { toQuantity } from '@/lib/atas-ui';
import { toDecimal, withWarnings } from '@/lib/finance-ui';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

type Write = { id: string; warnings?: string[] };
const enc = encodeURIComponent;

const TRACK_PATHS: Record<string, string> = {
  adesao: 'accessions',
  remanejamento: 'reallocations',
  revisao: 'price-revisions',
  cancelamento: 'cancellations',
};

/** Linhas digitadas numa tabela: campos "<prefixo>:<id>" com valor. */
function keyed(fd: FormData, prefix: string): [string, string][] {
  return [...fd.entries()]
    .filter(([k, v]) => k.startsWith(`${prefix}:`) && typeof v === 'string' && v.trim())
    .map(([k, v]) => [k.slice(prefix.length + 1), String(v).trim()]);
}

/** Erros de linha ("lines.0.requestedQuantity") aparecem na mensagem geral do formulário. */
function withLineErrors(state: FormState): FormState {
  const lines = state.fieldErrors?.lines ?? state.fieldErrors?.itemIds;
  return lines ? { ...state, message: `Itens: ${lines}` } : state;
}

/** Abre o pedido de adesão, remanejamento, revisão de preço ou cancelamento a partir da ata. */
export async function createRequest(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'priceRegistrationId');
  const track = text(fd, 'track');
  const base: Record<string, unknown> = {
    description: text(fd, 'description'),
    justification: text(fd, 'justification'),
    legalBasis: orNull(fd, 'legalBasis'),
    requestedOn: text(fd, 'requestedOn'),
  };
  if (track === 'adesao') {
    const [source, who] = text(fd, 'who').split(':');
    Object.assign(base, {
      externalAgencyId: source === 'ext' ? who : undefined,
      organizationId: source === 'org' ? who : undefined,
      advantageJustification: text(fd, 'advantageJustification'),
      marketCompatibility: text(fd, 'marketCompatibility'),
      lines: keyed(fd, 'qty').map(([itemId, q]) => ({
        itemId,
        requestedQuantity: toQuantity(q),
      })),
    });
  } else if (track === 'remanejamento') {
    const rows = Number.parseInt(text(fd, 'rows') || '0', 10);
    const lines = [];
    for (let i = 0; i < Math.min(rows, 100); i += 1) {
      const q = text(fd, `row${i}.quantity`).trim();
      if (!q) continue;
      lines.push({
        itemId: text(fd, `row${i}.itemId`),
        fromPartyId: text(fd, `row${i}.fromPartyId`),
        partyId: text(fd, `row${i}.partyId`),
        requestedQuantity: toQuantity(q),
      });
    }
    base.lines = lines;
  } else if (track === 'revisao') {
    const market = new Map(keyed(fd, 'market'));
    base.registrationSupplierId = text(fd, 'registrationSupplierId');
    base.lines = keyed(fd, 'price').map(([itemId, p]) => ({
      itemId,
      requestedUnitPrice: toDecimal(p),
      marketUnitPrice: market.has(itemId) ? toDecimal(market.get(itemId)!) : null,
    }));
  } else if (track === 'cancelamento') {
    Object.assign(base, {
      registrationSupplierId: text(fd, 'registrationSupplierId'),
      cancellationReason: text(fd, 'cancellationReason'),
      keepWithoutNewContracts: checked(fd, 'keepWithoutNewContracts'),
      itemIds: fd.getAll('itemIds').map(String),
    });
  }
  const path = TRACK_PATHS[track];
  if (!path) return { message: 'Tipo de pedido inválido.' };
  let res: Write;
  try {
    res = await api<Write>(`/v1/price-registrations/${enc(id)}/${path}`, {
      method: 'POST',
      body: JSON.stringify(base),
    });
  } catch (error) {
    return withLineErrors(stateFromError(error, formValues(fd)));
  }
  revalidatePath(`/atas/${id}`);
  revalidatePath('/atas/pedidos');
  redirect(withWarnings(`/atas/pedidos/${res.id}?ok=criado`, res.warnings));
}

/** Ações do fluxo do pedido: despacho, manifestação, aceite, decisão, prazo, cancelamento. */
export async function requestAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'requestId');
  const action = text(fd, 'action');
  const body: Record<string, unknown> = { action, text: text(fd, 'text') };
  switch (action) {
    case 'encaminhar':
      body.stepCode = text(fd, 'stepCode');
      break;
    case 'manifestar':
      body.opinionKind = text(fd, 'opinionKind');
      break;
    case 'registrar_aceite':
      body.party = text(fd, 'party');
      body.partyId = orNull(fd, 'partyId');
      body.on = text(fd, 'on');
      break;
    case 'registrar_notificacao':
    case 'registrar_defesa':
      body.on = text(fd, 'on');
      break;
    case 'prorrogar_prazo':
      body.expiresOn = text(fd, 'expiresOn');
      break;
    case 'decidir': {
      body.decision = text(fd, 'decision');
      const prices = new Map(keyed(fd, 'price'));
      const qtys = new Map(keyed(fd, 'approved'));
      const lineIds = new Set([...prices.keys(), ...qtys.keys()]);
      if (lineIds.size > 0) {
        body.lines = [...lineIds].map((lineId) => ({
          lineId,
          ...(qtys.has(lineId) ? { approvedQuantity: toQuantity(qtys.get(lineId)!) } : {}),
          ...(prices.has(lineId) ? { approvedUnitPrice: toDecimal(prices.get(lineId)!) } : {}),
        }));
      }
      const effectiveOn = orNull(fd, 'effectiveOn');
      if (effectiveOn) body.effectiveOn = effectiveOn;
      const override = orNull(fd, 'overrideReason');
      if (override) body.overrideReason = override;
      break;
    }
  }
  let res: { warnings?: string[] } | undefined;
  try {
    res = await api<{ warnings?: string[] }>(`/v1/pr-requests/${enc(id)}/actions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/atas/pedidos/${id}`);
  revalidatePath('/atas/pedidos');
  redirect(withWarnings(`/atas/pedidos/${id}?ok=${action}`, res?.warnings));
}

/** Documento do procedimento (fica também na aba de documentos da ata). */
export async function addRequestDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'requestId');
  const multipart = new FormData();
  multipart.set(
    'dados',
    JSON.stringify({
      kind: text(fd, 'kind'),
      title: text(fd, 'title'),
      documentDate: orNull(fd, 'documentDate'),
      requestId: id,
    }),
  );
  const file = fd.get('arquivo');
  if (file instanceof File && file.size > 0) multipart.set('arquivo', file, file.name);
  try {
    await api(`/v1/price-registrations/${enc(text(fd, 'priceRegistrationId'))}/documents`, {
      method: 'POST',
      body: multipart,
    });
  } catch (error) {
    const values = formValues(fd);
    delete values.arquivo;
    return stateFromError(error, values);
  }
  revalidatePath(`/atas/pedidos/${id}`);
  redirect(`/atas/pedidos/${id}?ok=documento`);
}

/** Liga o contrato em rascunho à ata, à adesão autorizada e aos itens registrados. */
export async function linkContract(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const prId = text(fd, 'unlink') === '1' ? null : orNull(fd, 'priceRegistrationId');
  const items = keyed(fd, 'item').map(([contractItemId, priceRegistrationItemId]) => ({
    contractItemId,
    priceRegistrationItemId,
  }));
  let res: { warnings?: string[] };
  try {
    res = await api<{ warnings?: string[] }>(
      `/v1/contracts/${enc(contractId)}/price-registration`,
      {
        method: 'PUT',
        body: JSON.stringify({
          priceRegistrationId: prId,
          requestId: prId ? orNull(fd, 'requestId') : null,
          items: prId ? items : [],
        }),
      },
    );
  } catch (error) {
    const state = stateFromError(error, formValues(fd));
    const fe = state.fieldErrors ?? {};
    const detail = fe.priceRegistrationId ?? fe.requestId ?? fe.items;
    return detail ? { ...state, message: detail } : state;
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(
    withWarnings(`/contratos/${contractId}/ata?ok=${prId ? 'ligado' : 'desligado'}`, res.warnings),
  );
}
