'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const enc = encodeURIComponent;

const go = (id: string, ok: string): never => {
  revalidatePath(`/fiscalizacao/medicoes/${id}`);
  revalidatePath('/fiscalizacao/medicoes');
  redirect(`/fiscalizacao/medicoes/${id}?ok=${ok}`);
};

/** Itens vêm do editor como JSON; lixo vira lista vazia e a API valida o resto. */
function items(fd: FormData): unknown[] {
  try {
    const parsed: unknown = JSON.parse(text(fd, 'items') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const body = (fd: FormData) => ({
  periodStart: text(fd, 'periodStart'),
  periodEnd: text(fd, 'periodEnd'),
  inspectionId: orNull(fd, 'inspectionId'),
  notes: orNull(fd, 'notes'),
  pendingIssues: orNull(fd, 'pendingIssues'),
  items: items(fd),
});

export async function createMeasurement(_prev: FormState, fd: FormData): Promise<FormState> {
  let id: string;
  try {
    ({ id } = await api<{ id: string }>(
      `/v1/contracts/${enc(text(fd, 'contractId'))}/measurements`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': text(fd, 'idempotencyKey') || randomUUID() },
        body: JSON.stringify(body(fd)),
      },
    ));
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'criada');
}

export async function updateMeasurement(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/measurements/${enc(id)}`, { method: 'PATCH', body: JSON.stringify(body(fd)) });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, 'salva');
}

/** Registrar (manifestação técnica), atestar ou devolver (gestor) e cancelar (motivo). */
export async function measurementStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const op = text(fd, 'op');
  let ok: string;
  try {
    if (op === 'register') {
      await api(`/v1/measurements/${enc(id)}/register`, {
        method: 'POST',
        body: JSON.stringify({ technicalOpinion: text(fd, 'technicalOpinion') }),
      });
      ok = 'registrada';
    } else if (op === 'decision') {
      const decision = text(fd, 'decision');
      await api(`/v1/measurements/${enc(id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, opinion: text(fd, 'opinion') }),
      });
      ok = decision === 'atestar' ? 'atestada' : 'devolvida';
    } else if (op === 'cancel') {
      await api(`/v1/measurements/${enc(id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: text(fd, 'reason') }),
      });
      ok = 'cancelada';
    } else {
      return { message: 'Operação desconhecida.' };
    }
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return go(id, ok);
}
