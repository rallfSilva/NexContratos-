'use client';

import { ORGANIZATION_KINDS, POWERS, type Organization } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Values = Partial<Organization>;

/** Cadastro (CNPJ editável) ou edição (CNPJ fixo e motivo obrigatório) de uma entidade. */
export function OrganizationForm({
  action,
  initial,
  mode,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: Values;
  mode: 'create' | 'edit';
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: keyof Values): string =>
    state.values?.[k] ?? (initial[k] as string | null | undefined) ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const text = (
    name: keyof Values,
    label: string,
    opts: { required?: boolean; hint?: string; span?: boolean; type?: string } = {},
  ) => (
    <FormField
      label={label}
      name={name}
      required={opts.required}
      error={err(name)}
      {...(opts.hint ? { hint: opts.hint } : {})}
      className={opts.span ? 'space-y-1.5 sm:col-span-2' : undefined}
    >
      <Input
        id={name}
        name={name}
        type={opts.type ?? 'text'}
        defaultValue={v(name) ?? ''}
        {...invalid(name, err(name))}
      />
    </FormField>
  );

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormMessage message={state.message} />
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-heading">Identificação</legend>
        {text('name', 'Nome', {
          required: true,
          span: true,
          hint: 'Como a entidade aparece nas telas, ex.: Secretaria Municipal de Saúde.',
        })}
        {text('legalName', 'Razão social', { required: true, span: true })}
        {mode === 'create'
          ? text('cnpj', 'CNPJ', {
              required: true,
              hint: 'Com ou sem pontuação. Não pode ser alterado depois.',
            })
          : null}
        <FormField label="Natureza" name="kind" required error={err('kind')}>
          <Select id="kind" name="kind" defaultValue={v('kind') || 'administracao_direta'}>
            {Object.entries(ORGANIZATION_KINDS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Poder" name="power" error={err('power')}>
          <Select id="power" name="power" defaultValue={v('power') ?? ''}>
            <option value="">Não se aplica</option>
            {Object.entries(POWERS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        {text('pncpUnitCode', 'Código da unidade no PNCP', {
          hint: 'Opcional; usado na publicação dos contratos.',
        })}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-heading">Endereço</legend>
        {text('street', 'Logradouro', { span: true })}
        {text('streetNumber', 'Número')}
        {text('complement', 'Complemento')}
        {text('district', 'Bairro')}
        {text('postalCode', 'CEP')}
        {text('city', 'Município')}
        {text('uf', 'UF', { hint: 'Duas letras, ex.: RR.' })}
        {text('ibgeCode', 'Código IBGE do município', { hint: '7 dígitos.' })}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-heading">Contato e representação</legend>
        {text('phone', 'Telefone', { type: 'tel' })}
        {text('email', 'E-mail institucional', { type: 'email' })}
        {text('legalRepresentative', 'Representante legal')}
        {text('legalRepresentativeTitle', 'Cargo do representante')}
      </fieldset>

      {mode === 'edit' ? (
        <FormField
          label="Motivo da alteração"
          name="reason"
          required
          error={err('reason')}
          hint="Mínimo de 10 caracteres. Fica registrado na auditoria."
        >
          <Textarea
            id="reason"
            name="reason"
            defaultValue={state.values?.reason ?? ''}
            {...invalid('reason', err('reason'))}
          />
        </FormField>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : mode === 'create' ? 'Cadastrar entidade' : 'Salvar alterações'}
        </Button>
      </div>
    </form>
  );
}
