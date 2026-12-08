'use client';

import { Button } from '@nexmind/ui';
import { useActionState } from 'react';
import type { FormState } from '@/lib/form';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const inputClass =
  'block w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-primary';

function Message({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-critical-line bg-critical-soft px-3 py-2 text-sm text-critical-fg"
    >
      {state.message}
    </p>
  );
}

function FieldError({ id, error }: { id: string; error?: string | undefined }) {
  return error ? (
    <p id={`${id}-erro`} role="alert" className="text-xs font-medium text-critical-fg">
      {error}
    </p>
  ) : null;
}

const aria = (id: string, error?: string) =>
  error ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-erro` } : {};

/** Botão de uma ação só (ex.: dar ciência), com a mensagem de erro da API. */
export function SimpleAction({
  action,
  fields,
  label,
  hint,
}: {
  action: Action;
  fields: Record<string, string>;
  label: string;
  hint?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Message state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : label}
      </Button>
      {hint ? <p className="text-xs text-fg-muted">{hint}</p> : null}
    </form>
  );
}

function FilesField({ error }: { error?: string | undefined }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor="arquivos" className="block text-sm font-medium text-fg">
        Anexos (opcional)
      </label>
      <input
        id="arquivos"
        name="arquivos"
        type="file"
        multiple
        accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.ods"
        className="block w-full text-sm"
        {...aria('arquivos', error)}
      />
      <p className="text-xs text-fg-subtle">
        Até 5 arquivos de até 10 MB: PDF, PNG, JPEG, DOCX, XLSX, ODT ou ODS. Os arquivos passam por
        verificação antivírus antes de chegar ao órgão.
      </p>
      <FieldError id="arquivos" error={error} />
    </div>
  );
}

/** Resposta da contratada a uma comunicação do órgão. */
export function ResponseForm({ action, id }: { action: Action; id: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <Message state={state} />
      <div className="space-y-1.5">
        <label htmlFor="responseText" className="block text-sm font-medium text-fg">
          Resposta <span className="text-critical-fg">*</span>
        </label>
        <textarea
          id="responseText"
          name="responseText"
          rows={6}
          defaultValue={state.values?.responseText ?? ''}
          className={inputClass}
          {...aria('responseText', err.responseText)}
        />
        <FieldError id="responseText" error={err.responseText} />
      </div>
      <FilesField error={err.arquivos} />
      <p className="text-xs text-fg-muted">
        A resposta é enviada uma vez e não pode ser alterada depois. Enviar a resposta não é
        aprovação: o órgão analisa e decide.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar resposta'}
      </Button>
    </form>
  );
}

/** Manifestação espontânea da contratada no contrato. */
export function ManifestationForm({
  action,
  contractId,
  occurrences,
  initialOccurrence,
}: {
  action: Action;
  contractId: string;
  occurrences: { id: string; label: string }[];
  initialOccurrence?: string | undefined;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = state.fieldErrors ?? {};
  const v = (k: string, d = '') => state.values?.[k] ?? d;
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="contractId" value={contractId} />
      <Message state={state} />
      {occurrences.length > 0 ? (
        <div className="space-y-1.5">
          <label htmlFor="occurrenceId" className="block text-sm font-medium text-fg">
            Sobre a ocorrência (opcional)
          </label>
          <select
            id="occurrenceId"
            name="occurrenceId"
            defaultValue={v('occurrenceId', initialOccurrence ?? '')}
            className={inputClass}
            {...aria('occurrenceId', err.occurrenceId)}
          >
            <option value="">Nenhuma: manifestação sobre o contrato</option>
            {occurrences.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <FieldError id="occurrenceId" error={err.occurrenceId} />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <label htmlFor="subject" className="block text-sm font-medium text-fg">
          Assunto <span className="text-critical-fg">*</span>
        </label>
        <input
          id="subject"
          name="subject"
          defaultValue={v('subject')}
          className={inputClass}
          {...aria('subject', err.subject)}
        />
        <FieldError id="subject" error={err.subject} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="body" className="block text-sm font-medium text-fg">
          Manifestação <span className="text-critical-fg">*</span>
        </label>
        <textarea
          id="body"
          name="body"
          rows={8}
          defaultValue={v('body')}
          className={inputClass}
          {...aria('body', err.body)}
        />
        <FieldError id="body" error={err.body} />
      </div>
      <FilesField error={err.arquivos} />
      <p className="text-xs text-fg-muted">
        A manifestação chega ao gestor e aos fiscais do contrato e fica registrada; não pode ser
        alterada depois. Ela não substitui intimação, notificação ou protocolo formal quando o
        procedimento exigir outro meio.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar manifestação'}
      </Button>
    </form>
  );
}
