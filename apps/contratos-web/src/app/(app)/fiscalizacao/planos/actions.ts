'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const goPlan = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/planos/${id}`);
  revalidatePath('/fiscalizacao/planos');
  redirect(`/fiscalizacao/planos/${id}?ok=${ok}`);
};

/**
 * Campos da versão do plano. Responsáveis: uma caixa por servidor designado
 * (`resp:<membershipId>`) e a responsabilidade dele (`respText:<membershipId>`).
 */
function versionBody(fd: FormData) {
  const responsibles: { membershipId: string; responsibility: string }[] = [];
  for (const [k, v] of fd.entries()) {
    if (k.startsWith('resp:') && v === 'on') {
      const membershipId = k.slice(5);
      responsibles.push({ membershipId, responsibility: text(fd, `respText:${membershipId}`) });
    }
  }
  return {
    objectives: text(fd, 'objectives'),
    scope: text(fd, 'scope'),
    periodicity: text(fd, 'periodicity'),
    startsOn: text(fd, 'startsOn'),
    endsOn: orNull(fd, 'endsOn'),
    verificationCriteria: orNull(fd, 'verificationCriteria'),
    risks: orNull(fd, 'risks'),
    notes: orNull(fd, 'notes'),
    responsibles,
  };
}

/** Cria o plano, edita a versão em rascunho ou abre nova versão (com motivo), conforme `mode`. */
export async function savePlan(_prev: FormState, fd: FormData): Promise<FormState> {
  const mode = text(fd, 'mode');
  const headers = { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() };
  let planId = text(fd, 'planId');
  try {
    if (mode === 'create') {
      ({ id: planId } = await api<{ id: string }>(
        `/v1/contracts/${enc(text(fd, 'contractId'))}/inspection-plans`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            title: text(fd, 'title'),
            objectType: text(fd, 'objectType'),
            ...versionBody(fd),
          }),
        },
      ));
    } else if (mode === 'edit') {
      await api(`/v1/inspection-plan-versions/${enc(text(fd, 'versionId'))}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...versionBody(fd),
          ...(fd.has('changeReason') ? { changeReason: text(fd, 'changeReason') } : {}),
        }),
      });
    } else {
      await api(`/v1/inspection-plans/${enc(planId)}/versions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ changeReason: text(fd, 'changeReason'), ...versionBody(fd) }),
      });
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goPlan(planId, mode === 'create' ? 'criado' : mode === 'edit' ? 'salvo' : 'nova-versao');
}

const STEPS = {
  submit: ['submit', 'enviado'],
  withdraw: ['withdraw', 'retirado'],
  approve: ['decision', 'aprovado'],
  reject: ['decision', 'reprovado'],
} as const;

/** Enviar, retirar, aprovar ou reprovar a versão aberta; encerrar o plano. */
export async function planStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const planId = text(fd, 'planId');
  const op = text(fd, 'op');
  if (op !== 'close' && !(op in STEPS)) return { message: 'Operação desconhecida.' };
  let ok = 'encerrado';
  try {
    if (op === 'close') {
      await api(`/v1/inspection-plans/${enc(planId)}/close`, {
        method: 'POST',
        body: JSON.stringify({ reason: text(fd, 'reason') }),
      });
    } else {
      const [path, done] = STEPS[op as keyof typeof STEPS];
      ok = done;
      const body =
        op === 'approve'
          ? { decision: 'aprovar', ...(orNull(fd, 'reason') ? { reason: text(fd, 'reason') } : {}) }
          : op === 'reject'
            ? { decision: 'reprovar', reason: text(fd, 'reason') }
            : {};
      await api(`/v1/inspection-plan-versions/${enc(text(fd, 'versionId'))}/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goPlan(planId, ok);
}
