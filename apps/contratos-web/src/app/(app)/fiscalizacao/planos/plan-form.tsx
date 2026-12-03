'use client';

import { OBJECT_TYPES, PERIODICITIES, type PlanVersion } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { useActionState, useId, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { DialogFieldKit } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

export type PlanFormMode = 'create' | 'edit' | 'version';

/** Plano de fiscalização: dados da versão e responsáveis entre os servidores designados. */
export function PlanForm({
  action,
  mode,
  contractId,
  planId,
  versionId,
  initial,
  team,
  askReason,
  defaultStart,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  mode: PlanFormMode;
  contractId?: string;
  planId?: string;
  versionId?: string;
  initial: PlanVersion | null;
  /** Gestores e fiscais com designação vigente no contrato. */
  team: { membershipId: string; label: string }[];
  askReason: boolean;
  defaultStart: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const kit: DialogFieldKit = {
    state,
    v: (name, init) => state.values?.[name] ?? init ?? '',
    err: (name) => state.fieldErrors?.[name],
    id: (name) => `${uid}-${name}`,
  };
  const chosen = new Map(
    (initial?.responsibles ?? []).map((r) => [r.membershipId, r.responsibility]),
  );
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {contractId ? <input type="hidden" name="contractId" value={contractId} /> : null}
      {planId ? <input type="hidden" name="planId" value={planId} /> : null}
      {versionId ? <input type="hidden" name="versionId" value={versionId} /> : null}
      <FormMessage message={state.message} />
      {mode === 'create' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitInput kit={kit} name="title" label="Título do plano" required />
          <KitSelect
            kit={kit}
            name="objectType"
            label="Tipo de objeto"
            required
            options={OBJECT_TYPES}
            initial="servico_continuo"
          />
        </div>
      ) : null}
      <KitTextarea
        kit={kit}
        name="objectives"
        label="Objetivos"
        required
        initial={initial?.objectives}
      />
      <KitTextarea kit={kit} name="scope" label="Escopo" required initial={initial?.scope} />
      <div className="grid gap-4 sm:grid-cols-3">
        <KitSelect
          kit={kit}
          name="periodicity"
          label="Periodicidade"
          required
          options={PERIODICITIES}
          initial={initial?.periodicity ?? 'mensal'}
        />
        <KitInput
          kit={kit}
          name="startsOn"
          label="Início"
          type="date"
          required
          initial={initial?.startsOn ?? defaultStart}
        />
        <KitInput kit={kit} name="endsOn" label="Fim" type="date" initial={initial?.endsOn} />
      </div>
      <KitTextarea
        kit={kit}
        name="verificationCriteria"
        label="Critérios de verificação"
        initial={initial?.verificationCriteria}
      />
      <KitTextarea kit={kit} name="risks" label="Riscos a observar" initial={initial?.risks} />
      <KitTextarea kit={kit} name="notes" label="Observações" initial={initial?.notes} />

      <fieldset className="space-y-2 rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium text-fg">Responsáveis</legend>
        {kit.err('responsibles') ? (
          <p role="alert" className="text-xs font-medium text-critical-fg">
            {kit.err('responsibles')}
          </p>
        ) : null}
        {team.length === 0 ? (
          <p className="text-sm text-fg-muted">
            Nenhum servidor com designação vigente no contrato.
          </p>
        ) : (
          team.map((t) => {
            const key = `resp:${t.membershipId}`;
            const checked = state.values ? state.values[key] === 'on' : chosen.has(t.membershipId);
            return (
              <div
                key={t.membershipId}
                className="grid gap-2 sm:grid-cols-[1fr_1.4fr] sm:items-center"
              >
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name={key} defaultChecked={checked} />
                  {t.label}
                </label>
                <input
                  aria-label={`Responsabilidade de ${t.label}`}
                  name={`respText:${t.membershipId}`}
                  placeholder="Responsabilidade (ex.: conferir as entregas)"
                  defaultValue={
                    state.values?.[`respText:${t.membershipId}`] ?? chosen.get(t.membershipId) ?? ''
                  }
                  className="block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
                />
              </div>
            );
          })
        )}
      </fieldset>

      {askReason ? (
        <KitTextarea
          kit={kit}
          name="changeReason"
          label="Motivo da alteração"
          required
          initial={initial?.changeReason}
          hint="Mínimo de 10 caracteres. Fica no histórico do plano."
        />
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Salvando…' : mode === 'create' ? 'Criar plano' : 'Salvar versão'}
        </Button>
      </div>
    </form>
  );
}
