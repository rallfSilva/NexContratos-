'use client';

import { Input, Select } from '@nexmind/ui/next';
import { useId, useState } from 'react';
import { FormField, invalid } from '@/components/form-bits';
import type { AccessOptions } from './options';

/** Perfil, alcance e validade de uma atribuição. `prefix` distingue as linhas do convite. */
export function GrantFields({
  options,
  prefix = '',
  errors = {},
  values = {},
}: {
  options: Pick<AccessOptions, 'roles' | 'scopes'>;
  prefix?: string;
  errors?: Record<string, string | undefined>;
  values?: Record<string, string>;
}) {
  const [scope, setScope] = useState(values[`${prefix}scope`] ?? '');
  const n = (k: string) => `${prefix}${k}`;
  // ids únicos: a página pode ter outro campo com o mesmo nome (ex.: "Acesso válido até")
  const uid = useId();
  const i = (k: string) => `${uid}-${k}`;
  const err = (k: string) => errors[k];
  const isUnit = scope.startsWith('unit:');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="Perfil" name={i('roleId')} required error={err('roleId')}>
        <Select
          id={i('roleId')}
          name={n('roleId')}
          defaultValue={values[n('roleId')] ?? ''}
          {...invalid(i('roleId'), err('roleId'))}
        >
          <option value="">Selecione…</option>
          {options.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        label="Alcance"
        name={i('scope')}
        error={err('organizationId') ?? err('organizationalUnitId')}
        hint="Onde o perfil vale: no órgão inteiro, numa entidade ou numa unidade."
      >
        <Select
          id={i('scope')}
          name={n('scope')}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          {options.scopes.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        label="Válido até"
        name={i('validUntil')}
        error={err('validUntil')}
        hint="Vazio para sem prazo. Use para substituições temporárias."
      >
        <Input
          id={i('validUntil')}
          name={n('validUntil')}
          type="date"
          defaultValue={values[n('validUntil')] ?? ''}
          {...invalid(i('validUntil'), err('validUntil'))}
        />
      </FormField>
      {isUnit ? (
        <div className="flex items-center gap-2 self-end pb-2">
          <input
            id={i('includeSubunits')}
            name={n('includeSubunits')}
            type="checkbox"
            defaultChecked={
              values[n('includeSubunits')] !== undefined
                ? values[n('includeSubunits')] === 'on'
                : true
            }
            className="size-4 rounded border-line-strong"
          />
          <label htmlFor={i('includeSubunits')} className="text-sm text-fg">
            Vale também para as subunidades
          </label>
        </div>
      ) : null}
    </div>
  );
}
