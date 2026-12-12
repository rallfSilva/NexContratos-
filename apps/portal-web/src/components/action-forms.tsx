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

function FilesField({
  error,
  label = 'Anexos (opcional)',
  required = false,
  multiple = true,
}: {
  error?: string | undefined;
  label?: string;
  required?: boolean;
  multiple?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor="arquivos" className="block text-sm font-medium text-fg">
        {label} {required ? <span className="text-critical-fg">*</span> : null}
      </label>
      <input
        id="arquivos"
        name="arquivos"
        type="file"
        multiple={multiple}
        accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.ods"
        className="block w-full text-sm"
        {...aria('arquivos', error)}
      />
      <p className="text-xs text-fg-subtle">
        {multiple ? 'Até 5 arquivos de até 10 MB' : 'Um arquivo de até 10 MB'}: PDF, PNG, JPEG,
        DOCX, XLSX, ODT ou ODS. Os arquivos passam por verificação antivírus antes de chegar ao
        órgão.
      </p>
      <FieldError id="arquivos" error={error} />
    </div>
  );
}

function TextArea({
  name,
  label,
  state,
  rows = 5,
  required = false,
}: {
  name: string;
  label: string;
  state: FormState;
  rows?: number;
  required?: boolean;
}) {
  const err = state.fieldErrors?.[name];
  return (
    <div className="space-y-1.5">
      <label htmlFor={name} className="block text-sm font-medium text-fg">
        {label} {required ? <span className="text-critical-fg">*</span> : null}
      </label>
      <textarea
        id={name}
        name={name}
        rows={rows}
        defaultValue={state.values?.[name] ?? ''}
        className={inputClass}
        {...aria(name, err)}
      />
      <FieldError id={name} error={err} />
    </div>
  );
}

/** Resposta a uma solicitação do órgão: texto e/ou arquivos. */
export function RequestResponseForm({
  action,
  id,
  needsFile,
}: {
  action: Action;
  id: string;
  needsFile: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <Message state={state} />
      <TextArea
        name="responseText"
        label={needsFile ? 'Observação (opcional)' : 'Esclarecimento'}
        state={state}
        required={!needsFile}
      />
      <FilesField
        error={state.fieldErrors?.arquivos}
        label={needsFile ? 'Documentos' : 'Anexos (opcional)'}
        required={needsFile}
      />
      <p className="text-xs text-fg-muted">
        Cada arquivo vira um documento do contrato e fica “aguardando análise”. Enviar não é
        aprovação: o órgão analisa e decide.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar resposta'}
      </Button>
    </form>
  );
}

/** Comprovação de obrigação: arquivos e observação. */
export function ProofForm({ action, id }: { action: Action; id: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <Message state={state} />
      <FilesField error={state.fieldErrors?.arquivos} label="Comprovação" required />
      <TextArea name="note" label="Observação (opcional)" state={state} rows={3} />
      <p className="text-xs text-fg-muted">
        A obrigação passa a “em análise”. Só o órgão declara se ela foi cumprida.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar comprovação'}
      </Button>
    </form>
  );
}

/** Documento por iniciativa da empresa, ou nova versão de um documento devolvido. */
export function DocumentForm({
  action,
  contractId,
  replaces,
}: {
  action: Action;
  contractId: string;
  replaces?: { id: string; title: string } | undefined;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="contractId" value={contractId} />
      {replaces ? <input type="hidden" name="replacesId" value={replaces.id} /> : null}
      <Message state={state} />
      <div className="space-y-1.5">
        <label htmlFor="title" className="block text-sm font-medium text-fg">
          Título <span className="text-critical-fg">*</span>
        </label>
        <input
          id="title"
          name="title"
          defaultValue={state.values?.title ?? replaces?.title ?? ''}
          className={inputClass}
          {...aria('title', err.title)}
        />
        <FieldError id="title" error={err.title} />
      </div>
      <TextArea name="description" label="Descrição (opcional)" state={state} rows={3} />
      <FilesField
        error={err.arquivos ?? err.replacesId}
        label="Arquivo"
        required
        multiple={false}
      />
      <p className="text-xs text-fg-muted">
        O documento fica “aguardando análise” do órgão. Enviar não é aprovação.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : replaces ? 'Enviar nova versão' : 'Enviar documento'}
      </Button>
    </form>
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

function TextInput({
  name,
  label,
  state,
  required = false,
  type = 'text',
  hint,
  inputMode,
}: {
  name: string;
  label: string;
  state: FormState;
  required?: boolean;
  type?: string;
  hint?: string;
  inputMode?: 'decimal' | 'numeric';
}) {
  const err = state.fieldErrors?.[name];
  return (
    <div className="space-y-1.5">
      <label htmlFor={name} className="block text-sm font-medium text-fg">
        {label} {required ? <span className="text-critical-fg">*</span> : null}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        inputMode={inputMode}
        defaultValue={state.values?.[name] ?? ''}
        className={inputClass}
        {...aria(name, err)}
      />
      {hint ? <p className="text-xs text-fg-subtle">{hint}</p> : null}
      <FieldError id={name} error={err} />
    </div>
  );
}

/** Documentos de uma medição (planilhas, relatórios, fotos). */
export function MeasurementDocsForm({ action, id }: { action: Action; id: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <Message state={state} />
      <FilesField error={state.fieldErrors?.arquivos} label="Arquivos da medição" required />
      <p className="text-xs text-fg-muted">
        Os documentos ficam “aguardando análise” do órgão. Enviar não é atesto da medição.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar documentos'}
      </Button>
    </form>
  );
}

/** Nota fiscal: dados declarados pela empresa e o arquivo da nota. */
export function InvoiceForm({
  action,
  contractId,
  measurements,
  measurementId,
}: {
  action: Action;
  contractId: string;
  measurements: { id: string; label: string }[];
  measurementId?: string | undefined;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = state.fieldErrors ?? {};
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="contractId" value={contractId} />
      <Message state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput name="number" label="Número da nota" state={state} required />
        <TextInput name="series" label="Série (opcional)" state={state} />
        <TextInput name="issuedOn" label="Data de emissão" type="date" state={state} required />
        <TextInput
          name="amount"
          label="Valor da nota (R$)"
          state={state}
          required
          inputMode="decimal"
          hint="Exemplo: 1500,00"
        />
      </div>
      {measurements.length > 0 ? (
        <div className="space-y-1.5">
          <label htmlFor="measurementId" className="block text-sm font-medium text-fg">
            Medição (opcional)
          </label>
          <select
            id="measurementId"
            name="measurementId"
            defaultValue={state.values?.measurementId ?? measurementId ?? ''}
            className={inputClass}
            {...aria('measurementId', err.measurementId)}
          >
            <option value="">Sem medição</option>
            {measurements.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <FieldError id="measurementId" error={err.measurementId} />
        </div>
      ) : null}
      <FilesField error={err.arquivos} label="Arquivo da nota" required multiple={false} />
      <p className="text-xs text-fg-muted">
        Enviar a nota pelo portal não é atesto, liquidação nem autorização de pagamento. O órgão
        registra a nota no financeiro depois de conferir.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar nota fiscal'}
      </Button>
    </form>
  );
}

/** Preferências de e-mail por tipo de aviso. */
export function PreferencesForm({
  action,
  items,
  emailAvailable,
}: {
  action: Action;
  items: { category: string; label: string; email: boolean }[];
  emailAvailable: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <Message state={state} />
      {!emailAvailable ? (
        <p className="rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm text-fg-muted">
          O envio de e-mail não está ligado para este órgão no momento. Os avisos continuam
          aparecendo aqui no portal; suas escolhas valem quando o e-mail for ligado.
        </p>
      ) : null}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-fg">Receber por e-mail</legend>
        {items.map((i) => (
          <label key={i.category} className="flex items-center gap-2 text-sm">
            <input type="hidden" name="category" value={i.category} />
            <input type="checkbox" name="email" value={i.category} defaultChecked={i.email} />
            {i.label}
          </label>
        ))}
      </fieldset>
      <Button type="submit" disabled={pending}>
        {pending ? 'Salvando…' : 'Salvar preferências'}
      </Button>
    </form>
  );
}
