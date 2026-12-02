'use client';

import { PERSON_TYPES, SUPPLIER_STATUS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

export interface SupplierFormValues {
  id?: string;
  personType?: string;
  document?: string;
  name?: string;
  tradeName?: string | null;
  stateRegistration?: string | null;
  municipalRegistration?: string | null;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  streetNumber?: string | null;
  complement?: string | null;
  district?: string | null;
  postalCode?: string | null;
  city?: string | null;
  ibgeCode?: string | null;
  uf?: string | null;
  notes?: string | null;
  status?: string;
}

/** Cadastro (documento editável) ou edição (documento fixo, situação editável). */
export function SupplierForm({
  action,
  initial,
  mode,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: SupplierFormValues;
  mode: 'create' | 'edit';
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: keyof SupplierFormValues) => state.values?.[k] ?? initial[k] ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const field = (
    name: keyof SupplierFormValues,
    label: string,
    opts: {
      required?: boolean;
      hint?: string;
      span?: boolean;
      type?: string;
      maxLength?: number;
    } = {},
  ) => (
    <FormField
      label={label}
      name={name}
      required={opts.required}
      error={err(name)}
      {...(opts.hint ? { hint: opts.hint } : {})}
      {...(opts.span ? { className: 'space-y-1.5 sm:col-span-2' } : {})}
    >
      <Input
        id={name}
        name={name}
        type={opts.type ?? 'text'}
        defaultValue={v(name)}
        {...(opts.maxLength ? { maxLength: opts.maxLength } : {})}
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
        {mode === 'create' ? (
          <>
            <FormField label="Tipo" name="personType" required>
              <Select id="personType" name="personType" defaultValue={v('personType') || 'pj'}>
                {Object.entries(PERSON_TYPES).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>
            {field('document', 'CNPJ ou CPF', { required: true, hint: 'Com ou sem pontuação.' })}
          </>
        ) : null}
        {field('name', 'Razão social ou nome', { required: true, span: true })}
        {field('tradeName', 'Nome fantasia')}
        {mode === 'edit' ? (
          <FormField label="Situação" name="status">
            <Select id="status" name="status" defaultValue={v('status') || 'active'}>
              {Object.entries(SUPPLIER_STATUS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {field('stateRegistration', 'Inscrição estadual')}
        {field('municipalRegistration', 'Inscrição municipal')}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-heading">Contato e endereço</legend>
        {field('email', 'E-mail', { type: 'email' })}
        {field('phone', 'Telefone', { type: 'tel' })}
        {field('street', 'Logradouro', { span: true })}
        {field('streetNumber', 'Número')}
        {field('complement', 'Complemento')}
        {field('district', 'Bairro')}
        {field('postalCode', 'CEP')}
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          {field('city', 'Município')}
          {field('uf', 'UF', { maxLength: 2 })}
        </div>
        {field('ibgeCode', 'Código IBGE do município', { hint: '7 dígitos.' })}
      </fieldset>

      <FormField label="Observações" name="notes" error={err('notes')}>
        <Textarea id="notes" name="notes" defaultValue={v('notes')} />
      </FormField>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : mode === 'create' ? 'Cadastrar fornecedor' : 'Salvar alterações'}
        </Button>
      </div>
    </form>
  );
}
