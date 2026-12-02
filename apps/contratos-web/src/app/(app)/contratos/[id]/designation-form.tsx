'use client';

import { DESIGNATION_ROLES, type DesignableMember } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Designa gestor ou fiscal (art. 117 da Lei 14.133/2021). */
export function DesignationForm({
  action,
  contractId,
  members,
  today,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  contractId: string;
  members: DesignableMember[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: string, d = '') => state.values?.[k] ?? d;
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={formAction} className="space-y-4" aria-label="Nova designação">
      <input type="hidden" name="contractId" value={contractId} />
      <FormMessage message={state.message} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Servidor" name="membershipId" required error={err('membershipId')}>
          <Select
            id="membershipId"
            name="membershipId"
            defaultValue={v('membershipId')}
            {...invalid('membershipId', err('membershipId'))}
          >
            <option value="">Selecione</option>
            {members.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.name}
                {m.jobTitle ? ` · ${m.jobTitle}` : ''}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Função" name="role" required error={err('role')}>
          <Select id="role" name="role" defaultValue={v('role', 'manager')}>
            {Object.entries(DESIGNATION_ROLES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Ato de designação"
          name="actNumber"
          error={err('actNumber')}
          hint="Ex.: Portaria 120/2026"
        >
          <Input id="actNumber" name="actNumber" defaultValue={v('actNumber')} />
        </FormField>
        <div className="flex items-center gap-2 pt-7">
          <input
            id="isSubstitute"
            name="isSubstitute"
            type="checkbox"
            defaultChecked={state.values?.isSubstitute === 'on'}
            className="size-4"
          />
          <label htmlFor="isSubstitute" className="text-sm text-fg">
            Substituto
          </label>
        </div>
        <FormField label="Início" name="startsOn" required error={err('startsOn')}>
          <DatePicker id="startsOn" name="startsOn" defaultValue={v('startsOn', today)} />
        </FormField>
        <FormField label="Fim (opcional)" name="endsOn" error={err('endsOn')}>
          <DatePicker
            id="endsOn"
            name="endsOn"
            defaultValue={v('endsOn')}
            {...invalid('endsOn', err('endsOn'))}
          />
        </FormField>
        <FormField
          label="Motivo"
          name="reason"
          required
          error={err('reason')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Textarea
            id="reason"
            name="reason"
            defaultValue={v('reason')}
            {...invalid('reason', err('reason'))}
          />
        </FormField>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Designando…' : 'Designar'}
        </Button>
      </div>
    </form>
  );
}
