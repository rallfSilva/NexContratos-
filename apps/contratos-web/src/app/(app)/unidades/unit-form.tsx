'use client';

import { UNIT_KINDS, type OrgUnit } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import { useActionState, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

export interface UnitOption {
  id: string;
  name: string;
  organizationId: string;
  depth: number;
}

/** Cadastro ou edição de unidade. A unidade superior é escolhida dentro da mesma entidade. */
export function UnitForm({
  action,
  initial,
  mode,
  organizations,
  units,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: Partial<OrgUnit>;
  mode: 'create' | 'edit';
  organizations: { id: string; name: string }[];
  units: UnitOption[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: keyof OrgUnit): string =>
    state.values?.[k] ?? (initial[k] as string | null | undefined) ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const [orgId, setOrgId] = useState(v('organizationId') || organizations[0]?.id || '');
  const parents = units.filter((u) => u.organizationId === orgId && u.id !== initial.id);
  const managing = state.values
    ? state.values.isManagingUnit === 'on'
    : Boolean(initial.isManagingUnit);

  const field = (name: keyof OrgUnit, label: string, hint?: string) => (
    <FormField label={label} name={name} error={err(name)} {...(hint ? { hint } : {})}>
      <Input id={name} name={name} defaultValue={v(name)} {...invalid(name, err(name))} />
    </FormField>
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormMessage message={state.message} />
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {mode === 'create' ? (
          <FormField label="Entidade" name="organizationId" required error={err('organizationId')}>
            <Select
              id="organizationId"
              name="organizationId"
              value={orgId}
              onChange={(e) => setOrgId(e.target.value)}
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        <FormField
          label="Unidade superior"
          name="parentId"
          error={err('parentId')}
          hint="Vazio para uma unidade de primeiro nível da entidade."
        >
          <Select id="parentId" name="parentId" defaultValue={v('parentId')} key={orgId}>
            <option value="">Nenhuma (primeiro nível)</option>
            {parents.map((u) => (
              <option key={u.id} value={u.id}>
                {`${' '.repeat(u.depth)}${u.name}`}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Tipo" name="kind" required error={err('kind')}>
          <Select id="kind" name="kind" defaultValue={v('kind') || 'departamento'}>
            {Object.entries(UNIT_KINDS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Nome"
          name="name"
          required
          error={err('name')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Input id="name" name="name" defaultValue={v('name')} {...invalid('name', err('name'))} />
        </FormField>
        {field('acronym', 'Sigla')}
        {field('phone', 'Telefone')}
        {field('email', 'E-mail')}
        {field(
          'uasgCode',
          'Código UASG',
          'Opcional; para unidades que compram pelo Compras.gov.br.',
        )}
        {field('siafiCode', 'Código SIAFI / SIAFEM')}
        {field(
          'pncpUnitCode',
          'Código da unidade no PNCP',
          'Opcional; sem ele, as publicações usam o código da entidade.',
        )}
        <div className="flex items-start gap-3 sm:col-span-2">
          <input
            id="isManagingUnit"
            name="isManagingUnit"
            type="checkbox"
            defaultChecked={managing}
            className="mt-1 size-4 rounded border-line-strong"
          />
          <label htmlFor="isManagingUnit" className="text-sm text-fg">
            <span className="font-medium">Unidade gestora</span>
            <span className="block text-fg-muted">
              Responde pela execução orçamentária e pelos contratos que registra.
            </span>
          </label>
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : mode === 'create' ? 'Cadastrar unidade' : 'Salvar alterações'}
        </Button>
      </div>
    </form>
  );
}
