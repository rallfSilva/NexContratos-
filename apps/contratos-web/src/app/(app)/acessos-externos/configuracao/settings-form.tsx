'use client';

import type { PortalSettings } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Textarea } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { savePortalSettings } from '../actions';

const SHOW: { key: keyof PortalSettings; label: string }[] = [
  { key: 'showValue', label: 'Valor global do contrato' },
  { key: 'showUnit', label: 'Unidade gestora' },
  { key: 'showManager', label: 'Nome do gestor do contrato' },
  { key: 'showInspectors', label: 'Nome dos fiscais' },
];

export function PortalSettingsForm({
  settings,
  readOnly,
}: {
  settings: PortalSettings;
  readOnly: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(savePortalSettings, {});
  const err = (k: string) => state.fieldErrors?.[k];
  const checked = (k: keyof PortalSettings) =>
    state.values ? state.values[k] === 'on' : Boolean(settings[k]);
  const num = (k: keyof PortalSettings) => state.values?.[k] ?? String(settings[k]);
  return (
    <form action={action} className="space-y-6">
      <FormMessage message={state.message} />
      <fieldset className="space-y-3" disabled={readOnly}>
        <legend className="text-sm font-medium text-fg">
          Além dos dados básicos, a contratada vê:
        </legend>
        {SHOW.map((s) => (
          <label key={s.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={s.key} defaultChecked={checked(s.key)} />
            {s.label}
          </label>
        ))}
        <p className="text-xs text-fg-subtle">
          Dados básicos (sempre visíveis): número, objeto, entidade, contratada, processo, vigência
          e situação.
        </p>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Dias de acesso depois do fim da vigência"
          name="daysAfterEnd"
          required
          error={err('daysAfterEnd')}
          hint="Depois disso o contrato sai do portal, mesmo com concessão. De 0 a 730."
        >
          <Input
            id="daysAfterEnd"
            name="daysAfterEnd"
            type="number"
            min={0}
            max={730}
            defaultValue={num('daysAfterEnd')}
            disabled={readOnly}
            {...invalid('daysAfterEnd', err('daysAfterEnd'))}
          />
        </FormField>
        <FormField
          label="Dias de aviso de prazo"
          name="warningDays"
          required
          error={err('warningDays')}
          hint="Com quanta antecedência o portal destaca um prazo. De 1 a 60."
        >
          <Input
            id="warningDays"
            name="warningDays"
            type="number"
            min={1}
            max={60}
            defaultValue={num('warningDays')}
            disabled={readOnly}
            {...invalid('warningDays', err('warningDays'))}
          />
        </FormField>
      </div>
      {readOnly ? null : (
        <>
          <FormField
            label="Motivo da alteração"
            name="reason"
            required
            error={err('reason')}
            hint="Fica registrado na auditoria."
          >
            <Textarea
              id="reason"
              name="reason"
              defaultValue={state.values?.reason ?? ''}
              {...invalid('reason', err('reason'))}
            />
          </FormField>
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending ? 'Salvando…' : 'Salvar configuração'}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
