'use client';

import { Button } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import { useActionState, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { GrantFields } from './grant-fields';
import type { AccessOptions } from './options';

/** Convite: dados do servidor, lotação e um ou mais perfis com alcance. */
export function InviteForm({
  action,
  options,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  options: AccessOptions;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [rows, setRows] = useState<number[]>(() =>
    state.values?.rows ? state.values.rows.split(',').map(Number) : [0],
  );
  const v = (k: string) => state.values?.[k] ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const rowErrors = (r: number) =>
    Object.fromEntries(
      Object.entries(state.fieldErrors ?? {})
        .filter(([k]) => k.startsWith(`g${r}.`))
        .map(([k, m]) => [k.slice(`g${r}.`.length), m]),
    );
  const field = (
    name: string,
    label: string,
    opts: { required?: boolean; type?: string; hint?: string } = {},
  ) => (
    <FormField
      label={label}
      name={name}
      required={opts.required}
      error={err(name)}
      {...(opts.hint ? { hint: opts.hint } : {})}
    >
      <Input
        id={name}
        name={name}
        type={opts.type ?? 'text'}
        defaultValue={v(name)}
        {...invalid(name, err(name))}
      />
    </FormField>
  );

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormMessage message={state.message} />
      <input type="hidden" name="rows" value={rows.join(',')} />

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-heading">Servidor</legend>
        {field('fullName', 'Nome completo', { required: true })}
        {field('email', 'E-mail', {
          required: true,
          type: 'email',
          hint: 'O convite de ativação vai para este endereço.',
        })}
        {field('cpf', 'CPF', { hint: 'Opcional. Fica visível só para quem tem permissão.' })}
        {field('phone', 'Telefone', { type: 'tel' })}
        {field('jobTitle', 'Cargo ou função')}
        {field('registrationNumber', 'Matrícula')}
        <FormField label="Lotação" name="organizationalUnitId" error={err('organizationalUnitId')}>
          <Select
            id="organizationalUnitId"
            name="organizationalUnitId"
            defaultValue={v('organizationalUnitId')}
          >
            <option value="">Sem lotação definida</option>
            {options.lotacao.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </Select>
        </FormField>
        {field('validUntil', 'Acesso válido até', {
          type: 'date',
          hint: 'Vazio para servidor efetivo, sem prazo.',
        })}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-2 text-sm font-semibold text-heading">Perfis de acesso</legend>
        {err('roles') ? (
          <p className="text-xs font-medium text-critical-fg" role="alert">
            {err('roles')}
          </p>
        ) : null}
        {rows.map((r, i) => (
          <div key={r} className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-medium text-fg">Perfil {i + 1}</p>
              {rows.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setRows(rows.filter((x) => x !== r))}
                >
                  Remover
                </Button>
              ) : null}
            </div>
            <GrantFields
              options={options}
              prefix={`g${r}.`}
              errors={rowErrors(r)}
              values={state.values ?? {}}
            />
          </div>
        ))}
        <Button
          type="button"
          variant="secondary"
          onClick={() => setRows([...rows, Math.max(-1, ...rows) + 1])}
          disabled={rows.length >= 20}
        >
          Adicionar outro perfil
        </Button>
      </fieldset>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Enviando convite…' : 'Enviar convite'}
        </Button>
      </div>
    </form>
  );
}
