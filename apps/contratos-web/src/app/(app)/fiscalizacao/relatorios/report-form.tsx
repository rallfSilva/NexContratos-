'use client';

import { REPORT_KINDS, type ReportKind } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const PERIOD: ReportKind[] = ['consolidado', 'providencias', 'fotografico'];
const NON_CONFORMITIES: ReportKind[] = ['consolidado', 'providencias'];

/** Escolha do tipo de relatório e dos filtros que valem para ele. */
export function ReportForm({
  action,
  kinds,
  hidden,
}: {
  action: Action;
  kinds: ReportKind[];
  hidden: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [kind, setKind] = useState<ReportKind>(kinds[0]!);
  const err = (k: string) => state.fieldErrors?.[k];
  // O período só filtra quando o relatório é do contrato (não de uma inspeção).
  const period = PERIOD.includes(kind) && !hidden.inspectionId;
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <FormMessage message={state.message} />
      <Field label="Tipo de relatório" htmlFor="r-kind">
        <select
          id="r-kind"
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as ReportKind)}
          className={inputClass}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {REPORT_KINDS[k]}
            </option>
          ))}
        </select>
      </Field>
      {period ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {(
            [
              ['periodStart', 'De'],
              ['periodEnd', 'Até'],
            ] as const
          ).map(([name, label]) => (
            <Field key={name} label={label} htmlFor={`r-${name}`} hint="Vazio: todo o período.">
              <input
                id={`r-${name}`}
                name={name}
                type="date"
                defaultValue={state.values?.[name] ?? ''}
                aria-invalid={err(name) ? true : undefined}
                className={inputClass}
              />
              {err(name) ? <p className="text-sm text-critical">{err(name)}</p> : null}
            </Field>
          ))}
        </div>
      ) : null}
      {NON_CONFORMITIES.includes(kind) ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="onlyNonConformities" />
          Só não conformidades
        </label>
      ) : null}
      <p className="text-sm text-fg-muted">
        O PDF é gerado no servidor, recebe um código de verificação e o hash do arquivo. Ele não tem
        assinatura digital. Emitir de novo gera uma nova versão; a anterior continua guardada.
      </p>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Emitir relatório'}
        </Button>
      </div>
    </form>
  );
}
