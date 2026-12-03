'use client';

import type { FinanceSettings } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const NUMBERS: [keyof FinanceSettings, string, string][] = [
  ['invoiceReviewDays', 'Prazo da conferência da nota (dias)', 'Depois do recebimento.'],
  ['invoiceAttestDays', 'Prazo do atesto (dias)', 'Depois do encaminhamento ao gestor ou fiscal.'],
  ['paymentDays', 'Prazo do pagamento (dias)', 'Depois da exigibilidade.'],
  ['glosaAnalysisDays', 'Prazo da análise da glosa (dias)', 'Depois da proposta.'],
  [
    'commitmentLowBalancePct',
    'Aviso de saldo de empenho baixo (%)',
    'Abaixo deste percentual do empenhado.',
  ],
];

/** Prazos do painel, dos alertas e da fila; mudar exige motivo (fica na auditoria). */
export function FinanceSettingsForm({
  action,
  initial,
  readOnly,
}: {
  action: Action;
  initial: FinanceSettings;
  readOnly: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: string) => state.values?.[k] ?? String(initial[k as keyof FinanceSettings] ?? '');
  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      <FormMessage message={state.message} />
      <fieldset disabled={readOnly} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {NUMBERS.map(([k, label, hint]) => (
            <Field key={k} label={label} htmlFor={`s-${k}`} hint={hint}>
              <input
                id={`s-${k}`}
                name={k}
                type="number"
                min={1}
                defaultValue={v(k)}
                className={inputClass}
              />
            </Field>
          ))}
          <Field
            label="Exigibilidade na fila de pagamento"
            htmlFor="s-queueBasis"
            hint="Data que ordena a fila cronológica de cada entidade e fonte."
          >
            <select
              id="s-queueBasis"
              name="queueBasis"
              defaultValue={v('queueBasis')}
              className={inputClass}
            >
              <option value="liquidacao">Data da liquidação</option>
              <option value="atesto">Data do atesto da nota</option>
            </select>
          </Field>
        </div>
        {readOnly ? null : (
          <>
            <Field
              label="Motivo da alteração *"
              htmlFor="s-reason"
              hint="Mínimo de 10 caracteres. Fica registrado na auditoria."
            >
              <textarea
                id="s-reason"
                name="reason"
                rows={2}
                defaultValue={state.values?.reason ?? ''}
                aria-invalid={state.fieldErrors?.reason ? true : undefined}
                className={inputClass}
              />
              {state.fieldErrors?.reason ? (
                <p className="text-sm text-critical">{state.fieldErrors.reason}</p>
              ) : null}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? 'Salvando…' : 'Salvar configurações'}
              </Button>
            </div>
          </>
        )}
      </fieldset>
    </form>
  );
}
