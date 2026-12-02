'use client';

import { Input, Select, Textarea } from '@nexmind/ui/next';
import type { ReactNode } from 'react';
import { FormField, invalid } from '@/components/form-bits';
import type { DialogFieldKit } from './form-dialog';

/** Campo de texto de um diálogo (rótulo, erro e id únicos). */
export function KitInput({
  kit,
  name,
  label,
  initial,
  required,
  hint,
  type = 'text',
  className,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  initial?: string | null;
  required?: boolean;
  hint?: string;
  type?: string;
  className?: string;
}) {
  const id = kit.id(name);
  return (
    <FormField
      label={label}
      name={id}
      required={required}
      error={kit.err(name)}
      {...(hint ? { hint } : {})}
      {...(className ? { className } : {})}
    >
      <Input
        id={id}
        name={name}
        type={type}
        defaultValue={kit.v(name, initial)}
        {...invalid(id, kit.err(name))}
      />
    </FormField>
  );
}

export function KitSelect({
  kit,
  name,
  label,
  initial,
  required,
  options,
  hint,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  initial?: string | null;
  required?: boolean;
  options: Record<string, string>;
  hint?: string;
}) {
  const id = kit.id(name);
  return (
    <FormField
      label={label}
      name={id}
      required={required}
      error={kit.err(name)}
      {...(hint ? { hint } : {})}
    >
      <Select
        id={id}
        name={name}
        defaultValue={kit.v(name, initial)}
        {...invalid(id, kit.err(name))}
      >
        {Object.entries(options).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

export function KitTextarea({
  kit,
  name,
  label,
  initial,
  required,
  hint,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  initial?: string | null;
  required?: boolean;
  hint?: string;
}): ReactNode {
  const id = kit.id(name);
  return (
    <FormField
      label={label}
      name={id}
      required={required}
      error={kit.err(name)}
      {...(hint ? { hint } : {})}
    >
      <Textarea
        id={id}
        name={name}
        defaultValue={kit.v(name, initial)}
        {...invalid(id, kit.err(name))}
      />
    </FormField>
  );
}

/** Motivo obrigatório (mínimo de 10 caracteres), registrado na auditoria. */
export function KitReason({ kit }: { kit: DialogFieldKit }) {
  return (
    <KitTextarea
      kit={kit}
      name="reason"
      label="Motivo"
      required
      hint="Mínimo de 10 caracteres. Fica registrado na auditoria."
    />
  );
}
