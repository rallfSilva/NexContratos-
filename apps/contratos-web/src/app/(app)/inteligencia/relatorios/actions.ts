'use server';

import type { BuilderPreview } from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';

const centerBody = (fd: FormData) => ({
  kind: text(fd, 'kind'),
  contractId: orNull(fd, 'contractId'),
  organizationId: orNull(fd, 'organizationId'),
  periodStart: orNull(fd, 'periodStart'),
  periodEnd: orNull(fd, 'periodEnd'),
  days: text(fd, 'days').trim() ? Number(text(fd, 'days')) : null,
});

/** Pede o PDF de um relatório da central; o worker gera e a lista acompanha. */
export async function requestReport(_p: FormState, fd: FormData): Promise<FormState> {
  let r: { id: string };
  try {
    r = await api<{ id: string }>('/v1/reports', {
      method: 'POST',
      body: JSON.stringify(centerBody(fd)),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/inteligencia/relatorios');
  redirect(`/inteligencia/relatorios/emissoes/${r.id}?ok=pedido`);
}

/** Salva os filtros de um relatório da central como modelo (para agendar ou repetir). */
export async function saveCenterTemplate(_p: FormState, fd: FormData): Promise<FormState> {
  try {
    await api('/v1/report-templates', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'central',
        name: text(fd, 'templateName'),
        shared: checked(fd, 'shared'),
        definition: centerBody(fd),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/inteligencia/relatorios/agendamentos');
  redirect('/inteligencia/relatorios/agendamentos?ok=modelo');
}

export type PreviewState = FormState & { preview?: BuilderPreview };

/** Prévia do construtor (até 200 linhas, com o alcance de quem monta). */
export async function previewBuilder(_p: PreviewState, fd: FormData): Promise<PreviewState> {
  try {
    const preview = await api<BuilderPreview>('/v1/report-builder/preview', {
      method: 'POST',
      body: text(fd, 'definition'),
    });
    return { preview };
  } catch (error) {
    return stateFromError(error, {});
  }
}

export async function saveBuilderTemplate(_p: PreviewState, fd: FormData): Promise<PreviewState> {
  try {
    await api('/v1/report-templates', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'construtor',
        name: text(fd, 'templateName'),
        shared: checked(fd, 'shared'),
        definition: JSON.parse(text(fd, 'definition')) as unknown,
      }),
    });
  } catch (error) {
    return stateFromError(error, {});
  }
  revalidatePath('/inteligencia/relatorios/agendamentos');
  redirect('/inteligencia/relatorios/agendamentos?ok=modelo');
}

export async function archiveTemplate(_p: FormState, fd: FormData): Promise<FormState> {
  try {
    await api(`/v1/report-templates/${encodeURIComponent(text(fd, 'id'))}/archive`, {
      method: 'POST',
      body: '{}',
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/inteligencia/relatorios/agendamentos');
  redirect('/inteligencia/relatorios/agendamentos?ok=arquivado');
}

export async function createSchedule(_p: FormState, fd: FormData): Promise<FormState> {
  const num = (k: string) => (text(fd, k).trim() ? Number(text(fd, k)) : null);
  try {
    await api('/v1/report-schedules', {
      method: 'POST',
      body: JSON.stringify({
        templateId: text(fd, 'templateId'),
        name: text(fd, 'name'),
        frequency: text(fd, 'frequency'),
        weekday: num('weekday'),
        monthDay: num('monthDay'),
        intervalDays: num('intervalDays'),
        hour: num('hour') ?? 7,
        format: text(fd, 'format') || 'pdf',
        recipientMembershipIds: fd
          .getAll('recipients')
          .filter((v): v is string => typeof v === 'string'),
        emailLink: checked(fd, 'emailLink'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/inteligencia/relatorios/agendamentos');
  redirect('/inteligencia/relatorios/agendamentos?ok=agendado');
}

export async function scheduleOp(_p: FormState, fd: FormData): Promise<FormState> {
  const op = text(fd, 'op');
  if (!['activate', 'deactivate', 'run-now'].includes(op)) return { message: 'Operação inválida.' };
  try {
    await api(`/v1/report-schedules/${encodeURIComponent(text(fd, 'id'))}/${op}`, {
      method: 'POST',
      body: '{}',
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath('/inteligencia/relatorios/agendamentos');
  redirect(`/inteligencia/relatorios/agendamentos?ok=${op}`);
}
