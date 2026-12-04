import { FormField, invalid } from '@/components/form-bits';

/**
 * Campo de arquivo dos formulários do financeiro e das alterações contratuais (PDF, PNG ou JPEG
 * até 10 MB). O envio acontece no servidor, antes de gravar o registro.
 */
export function FileField({
  id,
  label,
  error,
  hint,
  name = 'arquivo',
  required,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  name?: string;
  required?: boolean;
}) {
  return (
    <FormField
      label={label}
      name={id}
      error={error}
      {...(hint ? { hint } : {})}
      {...(required ? { required } : {})}
    >
      <input
        id={id}
        name={name}
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        className="block w-full text-sm"
        {...invalid(id, error)}
      />
    </FormField>
  );
}
