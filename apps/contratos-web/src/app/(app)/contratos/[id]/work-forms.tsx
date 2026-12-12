'use client';

import {
  DOCUMENT_REVIEW_DECISIONS,
  OBLIGATION_PERIODICITY,
  OBLIGATION_STATUS,
  OBLIGATION_TRACK_STATUSES,
  type ObligationSummary,
  REQUEST_DECISIONS,
  REQUEST_KINDS,
} from '@nexmind/contracts';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { type DialogFieldKit, FormDialog } from '@/components/form-dialog';
import { FormField, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import {
  changeObligationStatus,
  createContractorRequest,
  createObligation,
  decideContractorRequest,
  linkPortalInvoice,
  reviewContractorDocument,
  updateObligation,
  validateObligation,
} from './work-actions';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;
type Option = { id: string; label: string };

function Text({
  kit,
  name,
  label,
  required,
  hint,
  initial,
  area,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  required?: boolean;
  hint?: string;
  initial?: string | null;
  area?: boolean;
}) {
  const id = kit.id(name);
  const props = {
    id,
    name,
    defaultValue: kit.v(name, initial),
    ...invalid(id, kit.err(name)),
  };
  return (
    <FormField label={label} name={id} required={required} error={kit.err(name)} hint={hint}>
      {area ? <Textarea {...props} /> : <Input {...props} />}
    </FormField>
  );
}

function Choice({
  kit,
  name,
  label,
  options,
  initial,
  empty,
  required,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  options: Option[];
  initial?: string | null;
  empty?: string;
  required?: boolean;
}) {
  const id = kit.id(name);
  return (
    <FormField label={label} name={id} required={required} error={kit.err(name)}>
      <Select
        id={id}
        name={name}
        defaultValue={kit.v(name, initial)}
        {...invalid(id, kit.err(name))}
      >
        {empty !== undefined ? <option value="">{empty}</option> : null}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function Day({
  kit,
  name,
  label,
  required,
  hint,
  initial,
}: {
  kit: DialogFieldKit;
  name: string;
  label: string;
  required?: boolean;
  hint?: string;
  initial?: string | null;
}) {
  const id = kit.id(name);
  return (
    <FormField label={label} name={id} required={required} error={kit.err(name)} hint={hint}>
      <DatePicker id={id} name={name} defaultValue={kit.v(name, initial)} />
    </FormField>
  );
}

const opts = (map: Record<string, string>, only?: readonly string[]): Option[] =>
  Object.entries(map)
    .filter(([k]) => !only || only.includes(k))
    .map(([id, label]) => ({ id, label }));

/** Cadastro ou edição de obrigação do contrato. */
export function ObligationDialog({
  contractId,
  items,
  obligation,
}: {
  contractId: string;
  items: Option[];
  obligation?: ObligationSummary;
}) {
  const o = obligation;
  return (
    <FormDialog
      action={(o ? updateObligation : createObligation) as Action}
      title={o ? `Editar ${o.code}` : 'Nova obrigação'}
      description="A contratada vê a obrigação no portal e envia a comprovação. Declarar o cumprimento é sempre do servidor."
      triggerLabel={o ? 'Editar' : 'Nova obrigação'}
      triggerVariant={o ? 'secondary' : 'primary'}
      submitLabel="Salvar"
      hidden={o ? { contractId, id: o.id } : { contractId }}
    >
      {(kit) => (
        <>
          <Text kit={kit} name="title" label="Obrigação" required initial={o?.title} />
          <Text
            kit={kit}
            name="criterion"
            label="Critério de cumprimento"
            required
            area
            initial={o?.criterion}
            hint="Como se verifica que foi cumprida."
          />
          <Text kit={kit} name="description" label="Detalhes" area initial={o?.description} />
          <Choice
            kit={kit}
            name="periodicity"
            label="Periodicidade"
            required
            options={opts(OBLIGATION_PERIODICITY)}
            initial={o?.periodicity ?? 'unica'}
          />
          <Day kit={kit} name="dueOn" label="Prazo" required initial={o?.dueOn} />
          {items.length > 0 ? (
            <Choice
              kit={kit}
              name="contractItemId"
              label="Item do contrato"
              options={items}
              initial={o?.contractItem?.id}
              empty="Nenhum"
            />
          ) : null}
          <Text kit={kit} name="stage" label="Etapa" initial={o?.stage} />
          <Text
            kit={kit}
            name="evidenceRequired"
            label="Evidência exigida"
            initial={o?.evidenceRequired}
          />
        </>
      )}
    </FormDialog>
  );
}

export function ObligationStatusDialog({
  contractId,
  obligation,
}: {
  contractId: string;
  obligation: ObligationSummary;
}) {
  return (
    <FormDialog
      action={changeObligationStatus as Action}
      title={`Acompanhar ${obligation.code}`}
      description="Muda a situação de acompanhamento. Para declarar cumprida ou não, use Decidir."
      triggerLabel="Mudar situação"
      submitLabel="Salvar"
      hidden={{ contractId, id: obligation.id }}
    >
      {(kit) => (
        <>
          <Choice
            kit={kit}
            name="status"
            label="Situação"
            required
            options={opts(OBLIGATION_STATUS, OBLIGATION_TRACK_STATUSES).filter(
              (s) => s.id !== obligation.status,
            )}
          />
          <Text
            kit={kit}
            name="reason"
            label="Motivo"
            area
            hint="Obrigatório para pedir esclarecimento (mínimo de 10 caracteres)."
          />
        </>
      )}
    </FormDialog>
  );
}

export function ObligationValidateDialog({
  contractId,
  obligation,
}: {
  contractId: string;
  obligation: ObligationSummary;
}) {
  return (
    <FormDialog
      action={validateObligation as Action}
      title={`Decidir o cumprimento de ${obligation.code}`}
      description="Decisão do órgão sobre a obrigação. Fica registrada com o seu nome; o envio da contratada não basta."
      triggerLabel="Decidir"
      triggerVariant="primary"
      submitLabel="Registrar decisão"
      hidden={{ contractId, id: obligation.id }}
    >
      {(kit) => (
        <>
          <Choice
            kit={kit}
            name="status"
            label="Resultado"
            required
            empty="Selecione"
            options={opts(OBLIGATION_STATUS, ['cumprida', 'cumprida_parcialmente', 'nao_cumprida'])}
          />
          <Text
            kit={kit}
            name="reason"
            label="Motivo"
            area
            hint="Obrigatório para cumprida em parte e não cumprida (mínimo de 10 caracteres)."
          />
        </>
      )}
    </FormDialog>
  );
}

export function RequestDialog({
  contractId,
  obligations,
}: {
  contractId: string;
  obligations: Option[];
}) {
  return (
    <FormDialog
      action={createContractorRequest as Action}
      title="Nova solicitação à contratada"
      description="A contratada vê a solicitação no portal e responde com texto ou documentos. Atender ou não é decisão sua."
      triggerLabel="Nova solicitação"
      triggerVariant="primary"
      submitLabel="Enviar solicitação"
      hidden={{ contractId }}
    >
      {(kit) => (
        <>
          <Choice
            kit={kit}
            name="kind"
            label="Tipo"
            required
            options={opts(REQUEST_KINDS)}
            initial="documento"
          />
          <Text kit={kit} name="title" label="Assunto" required />
          <Text kit={kit} name="description" label="O que é pedido" required area />
          {obligations.length > 0 ? (
            <Choice
              kit={kit}
              name="obligationId"
              label="Obrigação"
              options={obligations}
              empty="Nenhuma"
            />
          ) : null}
          <Day kit={kit} name="dueOn" label="Prazo" required />
        </>
      )}
    </FormDialog>
  );
}

export function RequestDecisionDialog({
  contractId,
  id,
  code,
  decisions,
}: {
  contractId: string;
  id: string;
  code: string;
  decisions: (keyof typeof REQUEST_DECISIONS)[];
}) {
  return (
    <FormDialog
      action={decideContractorRequest as Action}
      title={`Analisar ${code}`}
      description="Complementação, não atendida e cancelamento exigem motivo, que a contratada vê no portal."
      triggerLabel="Analisar"
      submitLabel="Registrar"
      hidden={{ contractId, id }}
    >
      {(kit) => (
        <>
          <Choice
            kit={kit}
            name="decision"
            label="Decisão"
            required
            empty="Selecione"
            options={opts(REQUEST_DECISIONS, decisions)}
          />
          <Text kit={kit} name="reason" label="Motivo" area />
          <Day
            kit={kit}
            name="dueOn"
            label="Novo prazo"
            hint="Só para pedir complementação; em branco mantém o prazo atual."
          />
        </>
      )}
    </FormDialog>
  );
}

export function DocumentReviewDialog({
  contractId,
  id,
  title,
}: {
  contractId: string;
  id: string;
  title: string;
}) {
  return (
    <FormDialog
      action={reviewContractorDocument as Action}
      title={`Analisar "${title}"`}
      description="Rejeitar e pedir complementação exigem motivo, que a contratada vê no portal. Uma nova versão volta para análise."
      triggerLabel="Analisar"
      submitLabel="Registrar análise"
      hidden={{ contractId, id }}
    >
      {(kit) => (
        <>
          <Choice
            kit={kit}
            name="decision"
            label="Resultado"
            required
            empty="Selecione"
            options={opts(DOCUMENT_REVIEW_DECISIONS)}
          />
          <Text kit={kit} name="reason" label="Motivo" area />
        </>
      )}
    </FormDialog>
  );
}

/** Liga a nota enviada pela contratada à nota registrada no financeiro (uma vez só). */
export function InvoiceLinkDialog({
  contractId,
  id,
  number,
  invoices,
}: {
  contractId: string;
  id: string;
  number: string;
  invoices: Option[];
}) {
  return (
    <FormDialog
      action={linkPortalInvoice as Action}
      title={`Vincular a nota ${number}`}
      description="Escolha a nota já registrada no financeiro. O vínculo não pode ser desfeito e não significa pagamento."
      triggerLabel="Vincular"
      submitLabel="Vincular nota"
      hidden={{ contractId, id }}
    >
      {(kit) => (
        <Choice
          kit={kit}
          name="invoiceId"
          label="Nota registrada"
          required
          empty="Selecione"
          options={invoices}
        />
      )}
    </FormDialog>
  );
}
