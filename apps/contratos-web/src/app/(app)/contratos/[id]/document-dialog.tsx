'use client';

import { CONTRACT_DOCUMENT_KINDS, type ContractDocument } from '@nexmind/contracts';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { FormField, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import type { FormState } from '@/lib/form-state';

/** Anexa documento ou, com `replaces`, uma nova versão do documento vigente. */
export function DocumentDialog({
  action,
  contractId,
  replaces,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  contractId: string;
  replaces?: ContractDocument;
}) {
  return (
    <FormDialog
      action={action}
      title={replaces ? `Nova versão de "${replaces.title}"` : 'Anexar documento'}
      description="PDF, PNG ou JPEG de até 10 MB. O arquivo fica guardado com o hash de integridade."
      triggerLabel={replaces ? 'Nova versão' : 'Anexar documento'}
      triggerVariant={replaces ? 'ghost' : 'secondary'}
      submitLabel="Enviar"
      hidden={{
        contractId,
        supersedesId: replaces?.id ?? '',
        ...(replaces ? { kind: replaces.kind } : {}),
      }}
    >
      {({ v, err, id }) => (
        <div className="grid gap-4 sm:grid-cols-2">
          {!replaces ? (
            <FormField label="Tipo" name={id('kind')} required error={err('kind')}>
              <Select id={id('kind')} name="kind" defaultValue={v('kind', 'contrato_assinado')}>
                {Object.entries(CONTRACT_DOCUMENT_KINDS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          <FormField label="Título" name={id('title')} required error={err('title')}>
            <Input
              id={id('title')}
              name="title"
              defaultValue={v('title', replaces?.title)}
              {...invalid(id('title'), err('title'))}
            />
          </FormField>
          <FormField
            label="Data do documento"
            name={id('documentDate')}
            error={err('documentDate')}
          >
            <DatePicker
              id={id('documentDate')}
              name="documentDate"
              defaultValue={v('documentDate')}
            />
          </FormField>
          <FormField
            label="Arquivo"
            name={id('arquivo')}
            required
            error={err('arquivo')}
            className="space-y-1.5 sm:col-span-2"
          >
            <input
              id={id('arquivo')}
              name="arquivo"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              className="block w-full text-sm"
              {...invalid(id('arquivo'), err('arquivo'))}
            />
          </FormField>
          <FormField
            label="Descrição"
            name={id('description')}
            error={err('description')}
            className="space-y-1.5 sm:col-span-2"
          >
            <Textarea id={id('description')} name="description" defaultValue={v('description')} />
          </FormField>
          {replaces ? (
            <FormField
              label="Motivo da nova versão"
              name={id('reason')}
              required
              error={err('reason')}
              className="space-y-1.5 sm:col-span-2"
            >
              <Textarea
                id={id('reason')}
                name="reason"
                defaultValue={v('reason')}
                {...invalid(id('reason'), err('reason'))}
              />
            </FormField>
          ) : null}
        </div>
      )}
    </FormDialog>
  );
}
