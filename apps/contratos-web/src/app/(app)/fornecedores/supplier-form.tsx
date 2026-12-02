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
  email?: string | null;
  phone?: string | null;
  city?: string | null;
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

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormMessage message={state.message} />
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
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
            <FormField
              label="CNPJ ou CPF"
              name="document"
              required
              error={err('document')}
              hint="Com ou sem pontuação."
            >
              <Input
                id="document"
                name="document"
                defaultValue={v('document')}
                autoComplete="off"
                {...invalid('document', err('document'))}
              />
            </FormField>
          </>
        ) : null}
        <FormField
          label="Razão social ou nome"
          name="name"
          required
          error={err('name')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Input id="name" name="name" defaultValue={v('name')} {...invalid('name', err('name'))} />
        </FormField>
        <FormField label="Nome fantasia" name="tradeName" error={err('tradeName')}>
          <Input id="tradeName" name="tradeName" defaultValue={v('tradeName')} />
        </FormField>
        <FormField label="E-mail" name="email" error={err('email')}>
          <Input
            id="email"
            name="email"
            type="email"
            defaultValue={v('email')}
            {...invalid('email', err('email'))}
          />
        </FormField>
        <FormField label="Telefone" name="phone" error={err('phone')}>
          <Input id="phone" name="phone" defaultValue={v('phone')} />
        </FormField>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <FormField label="Município" name="city" error={err('city')}>
            <Input id="city" name="city" defaultValue={v('city')} />
          </FormField>
          <FormField label="UF" name="uf" error={err('uf')}>
            <Input
              id="uf"
              name="uf"
              maxLength={2}
              defaultValue={v('uf')}
              {...invalid('uf', err('uf'))}
            />
          </FormField>
        </div>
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
        <FormField
          label="Observações"
          name="notes"
          error={err('notes')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Textarea id="notes" name="notes" defaultValue={v('notes')} />
        </FormField>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : mode === 'create' ? 'Cadastrar fornecedor' : 'Salvar alterações'}
        </Button>
      </div>
    </form>
  );
}
