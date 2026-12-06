'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const BASE = '/integracoes/pncp';

async function send(
  fd: FormData,
  method: 'POST' | 'PUT',
  path: string,
  body: object,
  back: string,
): Promise<FormState> {
  try {
    await api(path, { method, body: JSON.stringify(body) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(back.split('?')[0]!);
  redirect(back);
}

export async function updateConnection(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'PUT',
    '/v1/pncp/connection',
    {
      environment: text(fd, 'environment') || undefined,
      active: text(fd, 'active') === 'true',
      segregateProduction: text(fd, 'segregateProduction') === 'true',
      notes: orNull(fd, 'notes'),
    },
    `${BASE}?ok=conexao`,
  );
}

export async function requestHealthCheck(_p: FormState, fd: FormData): Promise<FormState> {
  return send(fd, 'POST', '/v1/pncp/health-checks', {}, `${BASE}?ok=teste`);
}

export async function refreshDomains(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'POST',
    '/v1/pncp/domains/refresh',
    {},
    `${BASE}?aba=correspondencias&ok=dominios`,
  );
}

export async function createAuthorization(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'POST',
    '/v1/pncp/authorizations',
    {
      organizationId: text(fd, 'organizationId'),
      basis: text(fd, 'basis'),
      basisDescription: text(fd, 'basisDescription'),
      responsibleName: text(fd, 'responsibleName'),
      authorizedOn: text(fd, 'authorizedOn'),
    },
    `${BASE}?aba=autorizacoes&ok=autorizacao`,
  );
}

export async function revokeAuthorization(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'POST',
    `/v1/pncp/authorizations/${encodeURIComponent(text(fd, 'id'))}/revoke`,
    { reason: text(fd, 'reason') },
    `${BASE}?aba=autorizacoes&ok=revogada`,
  );
}

export async function saveMapping(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'PUT',
    '/v1/pncp/mappings',
    {
      domain: text(fd, 'domain'),
      localValue: text(fd, 'localValue'),
      pncpCode: orNull(fd, 'pncpCode'),
    },
    `${BASE}?aba=correspondencias&ok=correspondencia`,
  );
}

// ------------------------------------------------------------------------------- operações

const opPath = (fd: FormData) => `/v1/pncp/operations/${encodeURIComponent(text(fd, 'id'))}`;
const opBack = (fd: FormData, ok: string) =>
  `${BASE}/publicacoes/${encodeURIComponent(text(fd, 'id'))}?ok=${ok}`;

/** Prepara a publicação e abre a operação para conferência. */
export async function prepareOperation(_p: FormState, fd: FormData): Promise<FormState> {
  let created: { id: string };
  try {
    created = await api<{ id: string }>('/v1/pncp/operations', {
      method: 'POST',
      body: JSON.stringify({
        recordType: text(fd, 'recordType'),
        kind: text(fd, 'kind') || 'incluir',
        contractId: orNull(fd, 'contractId'),
        instrumentId: orNull(fd, 'instrumentId'),
        contractDocumentId: orNull(fd, 'contractDocumentId'),
        invoiceId: orNull(fd, 'invoiceId'),
        priceRegistrationId: orNull(fd, 'priceRegistrationId'),
        justification: orNull(fd, 'reason') ?? orNull(fd, 'justification'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`${BASE}/publicacoes`);
  redirect(`${BASE}/publicacoes/${created.id}?ok=preparada`);
}

export async function revalidateOperation(_p: FormState, fd: FormData): Promise<FormState> {
  return send(fd, 'POST', `${opPath(fd)}/revalidate`, {}, opBack(fd, 'revalidada'));
}

export async function authorizeOperation(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'POST',
    `${opPath(fd)}/authorize`,
    { payloadHash: text(fd, 'payloadHash'), reason: orNull(fd, 'reason') },
    opBack(fd, 'autorizada'),
  );
}

export async function cancelOperation(_p: FormState, fd: FormData): Promise<FormState> {
  return send(
    fd,
    'POST',
    `${opPath(fd)}/cancel`,
    { reason: text(fd, 'reason') },
    opBack(fd, 'cancelada'),
  );
}

// ---------------------------------------------------------------------------- importação

export async function importContracts(_p: FormState, fd: FormData): Promise<FormState> {
  const items = fd
    .getAll('item')
    .map(String)
    .map((v) => {
      const [controlNumber, action, ref] = v.split('|');
      return action === 'link'
        ? { controlNumber, action, contractId: ref }
        : { controlNumber, action: 'create', categoryId: text(fd, 'categoryId') };
    });
  let result: { items: { controlNumber: string; ok: boolean; message: string }[] };
  try {
    result = await api('/v1/pncp/import/contracts', {
      method: 'POST',
      body: JSON.stringify({ environment: text(fd, 'environment'), items }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  const ok = result.items.filter((i) => i.ok).length;
  const failed = result.items.filter((i) => !i.ok);
  return {
    message:
      `${ok} contrato(s) importado(s) ou vinculado(s).` +
      (failed.length
        ? ` Não importados: ${failed.map((f) => `${f.controlNumber} (${f.message})`).join('; ')}.`
        : ''),
  };
}
