'use client';

import type { UserDetail } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import type { ScopeOption } from '../options';

/** Dados do servidor e do vínculo. O CPF só é enviado quando digitado. */
export function UserForm({
  action,
  user,
  lotacao,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  user: UserDetail;
  lotacao: ScopeOption[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: keyof UserDetail): string =>
    state.values?.[k] ?? (user[k] as string | null | undefined) ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const field = (name: keyof UserDetail, label: string, type = 'text') => (
    <FormField label={label} name={name} error={err(name)}>
      <Input
        id={name}
        name={name}
        type={type}
        defaultValue={v(name)}
        {...invalid(name, err(name))}
      />
    </FormField>
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormMessage message={state.message} />
      <input type="hidden" name="id" value={user.membershipId} />
      <div className="grid gap-4 sm:grid-cols-2">
        {field('fullName', 'Nome completo')}
        {field('phone', 'Telefone', 'tel')}
        {field('jobTitle', 'Cargo ou função')}
        {field('registrationNumber', 'Matrícula')}
        <FormField label="Lotação" name="organizationalUnitId" error={err('organizationalUnitId')}>
          <Select
            id="organizationalUnitId"
            name="organizationalUnitId"
            defaultValue={v('organizationalUnitId')}
          >
            <option value="">Sem lotação definida</option>
            {lotacao.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </Select>
        </FormField>
        {field('validUntil', 'Acesso válido até', 'date')}
        <FormField
          label="CPF"
          name="cpf"
          error={err('cpf')}
          hint={
            user.cpf ? `Atual: ${user.cpf}. Preencha só para corrigir.` : 'Ainda não informado.'
          }
        >
          <Input
            id="cpf"
            name="cpf"
            defaultValue={state.values?.cpf ?? ''}
            autoComplete="off"
            {...invalid('cpf', err('cpf'))}
          />
        </FormField>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : 'Salvar alterações'}
        </Button>
      </div>
    </form>
  );
}
