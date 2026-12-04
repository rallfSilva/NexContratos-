'use client';

import { CHANGE_TEMPLATE_KINDS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Modelo de documento: HTML simples com campos {{campo}} preenchidos na minuta. */
export function TemplateForm({
  action,
  hidden,
  initial,
  creating,
  readOnly,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
  initial: Record<string, string>;
  creating: boolean;
  readOnly: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: string) => state.values?.[k] ?? initial[k] ?? '';
  const on = (k: string) => (state.values ? state.values[k] === 'on' : initial[k] === 'true');
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      {Object.entries(hidden).map(([k, val]) => (
        <input key={k} type="hidden" name={k} value={val} />
      ))}
      <FormMessage message={state.message} />
      <div className="grid gap-4 sm:grid-cols-2">
        {creating ? (
          <FormField label="Tipo de documento" name="t-kind" required error={err('kind')}>
            <Select id="t-kind" name="kind" defaultValue={v('kind') || 'termo_aditivo'}>
              {Object.entries(CHANGE_TEMPLATE_KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        <FormField label="Nome" name="t-name" required error={err('name')}>
          <Input
            id="t-name"
            name="name"
            defaultValue={v('name')}
            disabled={readOnly}
            {...invalid('t-name', err('name'))}
          />
        </FormField>
        <FormField
          label="Descrição"
          name="t-description"
          error={err('description')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Input
            id="t-description"
            name="description"
            defaultValue={v('description')}
            disabled={readOnly}
          />
        </FormField>
      </div>
      <FormField
        label="Texto do modelo (HTML)"
        name="t-bodyHtml"
        required
        error={err('bodyHtml')}
        hint="Use {{campo}} para os dados do contrato e do pedido. Sem scripts, estilos externos ou imagens remotas."
      >
        <Textarea
          id="t-bodyHtml"
          name="bodyHtml"
          rows={22}
          className="font-mono text-xs"
          defaultValue={v('bodyHtml')}
          disabled={readOnly}
          {...invalid('t-bodyHtml', err('bodyHtml'))}
        />
      </FormField>
      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="isDefault"
            defaultChecked={on('isDefault')}
            disabled={readOnly}
          />
          Padrão para este tipo de documento
        </label>
        {!creating ? (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="active"
              defaultChecked={on('active')}
              disabled={readOnly}
            />
            Ativo
          </label>
        ) : null}
      </div>
      {readOnly ? null : (
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? 'Enviando…' : creating ? 'Criar modelo' : 'Salvar modelo'}
          </Button>
        </div>
      )}
    </form>
  );
}
