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
const enc = encodeURIComponent;

const back = (contractId: string, tab: string, ok: string): never => {
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=${tab}&ok=${ok}`);
};

async function run(fd: FormData, call: () => Promise<unknown>): Promise<FormState | null> {
  try {
    await call();
    return null;
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
}

const obligationBody = (fd: FormData) =>
  JSON.stringify({
    title: text(fd, 'title'),
    description: orNull(text(fd, 'description')),
    criterion: text(fd, 'criterion'),
    periodicity: text(fd, 'periodicity'),
    dueOn: text(fd, 'dueOn'),
    contractItemId: orNull(text(fd, 'contractItemId')),
    stage: orNull(text(fd, 'stage')),
    evidenceRequired: orNull(text(fd, 'evidenceRequired')),
  });

export async function createObligation(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/contracts/${enc(contractId)}/obligations`, {
      method: 'POST',
      body: obligationBody(fd),
    }),
  );
  return failed ?? back(contractId, 'obrigacoes', 'obrigacao');
}

export async function updateObligation(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/obligations/${enc(text(fd, 'id'))}`, { method: 'PUT', body: obligationBody(fd) }),
  );
  return failed ?? back(contractId, 'obrigacoes', 'obrigacao_editada');
}

export async function changeObligationStatus(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/obligations/${enc(text(fd, 'id'))}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: text(fd, 'status'), reason: orNull(text(fd, 'reason')) }),
    }),
  );
  return failed ?? back(contractId, 'obrigacoes', 'obrigacao_situacao');
}

export async function validateObligation(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/obligations/${enc(text(fd, 'id'))}/validate`, {
      method: 'POST',
      body: JSON.stringify({ status: text(fd, 'status'), reason: orNull(text(fd, 'reason')) }),
    }),
  );
  return failed ?? back(contractId, 'obrigacoes', 'obrigacao_decidida');
}

export async function obligationNextPeriod(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/obligations/${enc(text(fd, 'id'))}/next-period`, { method: 'POST' }),
  );
  return failed ?? back(contractId, 'obrigacoes', 'obrigacao_periodo');
}

export async function createContractorRequest(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/contracts/${enc(contractId)}/contractor-requests`, {
      method: 'POST',
      body: JSON.stringify({
        kind: text(fd, 'kind'),
        title: text(fd, 'title'),
        description: text(fd, 'description'),
        obligationId: orNull(text(fd, 'obligationId')),
        dueOn: text(fd, 'dueOn'),
      }),
    }),
  );
  return failed ?? back(contractId, 'portal', 'solicitacao');
}

export async function decideContractorRequest(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/contractor-requests/${enc(text(fd, 'id'))}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        decision: text(fd, 'decision'),
        reason: orNull(text(fd, 'reason')),
        dueOn: orNull(text(fd, 'dueOn')),
      }),
    }),
  );
  return failed ?? back(contractId, 'portal', 'solicitacao_decidida');
}

export async function reviewContractorDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/portal-documents/${enc(text(fd, 'id'))}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision: text(fd, 'decision'), reason: orNull(text(fd, 'reason')) }),
    }),
  );
  return failed ?? back(contractId, 'portal', 'documento_analisado');
}

export async function linkPortalInvoice(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  const failed = await run(fd, () =>
    api(`/v1/portal-invoices/${enc(text(fd, 'id'))}/link`, {
      method: 'POST',
      body: JSON.stringify({ invoiceId: text(fd, 'invoiceId') }),
    }),
  );
  return failed ?? back(contractId, 'portal', 'nota_vinculada');
}
