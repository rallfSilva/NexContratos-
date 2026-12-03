'use client';

import { INSPECTION_KINDS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { useActionState, useId, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { DialogFieldKit } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

/** Agendamento de inspeção num contrato já escolhido. */
export function ScheduleForm({
  action,
  contractId,
  responsibles,
  checklists,
  defaultStart,
  defaultResponsible,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  contractId: string;
  responsibles: Record<string, string>;
  checklists: Record<string, string>;
  defaultStart: string;
  defaultResponsible: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  // Mesma chave enquanto a tela estiver aberta: reenviar não agenda duas vezes.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const kit: DialogFieldKit = {
    state,
    v: (name, initial) => state.values?.[name] ?? initial ?? '',
    err: (name) => state.fieldErrors?.[name],
    id: (name) => `${uid}-${name}`,
  };
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <FormMessage message={state.message} />
      <div className="grid gap-4 sm:grid-cols-2">
        <KitSelect
          kit={kit}
          name="kind"
          label="Tipo"
          required
          options={INSPECTION_KINDS}
          initial="presencial"
        />
        <KitSelect
          kit={kit}
          name="responsibleMembershipId"
          label="Responsável"
          required
          options={responsibles}
          initial={defaultResponsible}
          hint="Gestores e fiscais designados no contrato."
        />
        <KitInput
          kit={kit}
          name="scheduledStart"
          label="Início"
          type="datetime-local"
          required
          initial={defaultStart}
        />
        <KitInput kit={kit} name="scheduledEnd" label="Fim previsto" type="datetime-local" />
        <KitInput kit={kit} name="location" label="Local" className="space-y-1.5 sm:col-span-2" />
      </div>
      <KitTextarea kit={kit} name="objective" label="Objetivo" required />
      <KitTextarea kit={kit} name="description" label="Descrição ou orientações" />
      <KitSelect
        kit={kit}
        name="checklistVersionId"
        label="Roteiro (checklist)"
        options={{ '': 'Sem roteiro', ...checklists }}
        hint="Só roteiros publicados. Pode ser trocado até a primeira resposta."
      />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Agendando…' : 'Agendar inspeção'}
        </Button>
      </div>
    </form>
  );
}
