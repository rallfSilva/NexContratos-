'use client';

import {
  ACTION_PRIORITIES,
  COMMUNICATION_KINDS,
  OCCURRENCE_CATEGORIES,
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_STATUS,
  OCCURRENCE_WORK_STATUS,
  SEND_CHANNELS,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { type ReactNode, useActionState, useId, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import { type DialogFieldKit, FormDialog } from '@/components/form-dialog';
import { KitInput, KitReason, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;
type Options = Record<string, string>;

/** Formulário de página (fora de diálogo) com os mesmos campos dos diálogos. */
export function PageForm({
  action,
  hidden,
  submitLabel,
  idempotent,
  children,
}: {
  action: Action;
  hidden: Record<string, string>;
  submitLabel: string;
  /** Envia uma chave fixa enquanto a tela estiver aberta (reenvio não duplica). */
  idempotent?: boolean;
  children: (kit: DialogFieldKit) => ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  const [key] = useState(() => (idempotent ? crypto.randomUUID() : ''));
  const kit: DialogFieldKit = {
    state,
    v: (name, init) => state.values?.[name] ?? init ?? '',
    err: (name) => state.fieldErrors?.[name],
    id: (name) => `${uid}-${name}`,
  };
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {idempotent ? <input type="hidden" name="idempotencyKey" value={key} /> : null}
      <FormMessage message={state.message} />
      {children(kit)}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}

// --------------------------------------------------------------------------- ocorrências

export function OccurrenceForm({
  action,
  hidden,
  team,
  items,
  today,
}: {
  action: Action;
  hidden: Record<string, string>;
  team: Options;
  items: Options;
  today: string;
}) {
  return (
    <PageForm action={action} hidden={hidden} submitLabel="Registrar ocorrência" idempotent>
      {(kit) => (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <KitSelect
              kit={kit}
              name="type"
              label="Tipo"
              required
              options={{
                nao_conformidade: 'Não conformidade',
                ocorrencia: 'Ocorrência',
                registro: 'Registro',
              }}
              initial="nao_conformidade"
            />
            <KitSelect
              kit={kit}
              name="category"
              label="Categoria"
              required
              options={OCCURRENCE_CATEGORIES}
              initial="qualidade_inadequada"
            />
            <KitSelect
              kit={kit}
              name="severity"
              label="Gravidade"
              required
              options={OCCURRENCE_SEVERITIES}
              initial="media"
            />
          </div>
          <KitTextarea
            kit={kit}
            name="description"
            label="Descrição"
            required
            hint="O texto registrado não muda depois; correções viram nova ocorrência vinculada."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput
              kit={kit}
              name="identifiedOn"
              label="Identificada em"
              type="date"
              required
              initial={today}
            />
            <KitInput kit={kit} name="location" label="Local" />
            <KitSelect
              kit={kit}
              name="handlerMembershipId"
              label="Responsável pelo tratamento"
              options={{ '': 'Definir depois', ...team }}
            />
            <KitInput kit={kit} name="dueOn" label="Prazo para tratamento" type="date" />
          </div>
          {Object.keys(items).length ? (
            <KitSelect
              kit={kit}
              name="contractItemId"
              label="Item do contrato"
              options={{ '': 'Não se refere a um item', ...items }}
            />
          ) : null}
          <KitTextarea kit={kit} name="recommendedActions" label="Providências recomendadas" />
        </>
      )}
    </PageForm>
  );
}

export function OccurrenceEditDialog({
  action,
  id,
  initial,
  team,
}: {
  action: Action;
  id: string;
  initial: Record<string, string | null>;
  team: Options;
}) {
  return (
    <FormDialog
      action={action}
      title="Editar ocorrência"
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <KitSelect
              kit={kit}
              name="category"
              label="Categoria"
              options={OCCURRENCE_CATEGORIES}
              initial={initial.category}
            />
            <KitSelect
              kit={kit}
              name="severity"
              label="Gravidade"
              options={OCCURRENCE_SEVERITIES}
              initial={initial.severity}
            />
            <KitSelect
              kit={kit}
              name="handlerMembershipId"
              label="Responsável"
              options={{ '': 'Sem responsável', ...team }}
              initial={initial.handlerMembershipId}
            />
            <KitInput kit={kit} name="dueOn" label="Prazo" type="date" initial={initial.dueOn} />
          </div>
          <KitInput kit={kit} name="location" label="Local" initial={initial.location} />
          <KitTextarea
            kit={kit}
            name="recommendedActions"
            label="Providências recomendadas"
            initial={initial.recommendedActions}
          />
          <KitTextarea
            kit={kit}
            name="reason"
            label="Motivo"
            hint="Obrigatório ao mudar a gravidade (mínimo de 10 caracteres)."
          />
        </>
      )}
    </FormDialog>
  );
}

export function OccurrenceStatusDialog({
  action,
  id,
  current,
}: {
  action: Action;
  id: string;
  current: string;
}) {
  const options = Object.fromEntries(
    OCCURRENCE_WORK_STATUS.filter((s) => s !== current).map((s) => [s, OCCURRENCE_STATUS[s]]),
  );
  return (
    <FormDialog
      action={action}
      title="Atualizar andamento"
      triggerLabel="Atualizar andamento"
      triggerVariant="secondary"
      submitLabel="Atualizar"
      hidden={{ id, op: 'status' }}
    >
      {(kit) => (
        <>
          <KitSelect kit={kit} name="status" label="Nova situação" required options={options} />
          <KitTextarea kit={kit} name="reason" label="Observação" />
        </>
      )}
    </FormDialog>
  );
}

// --------------------------------------------------------------------------- providências

function ResponsibleFields({
  kit,
  team,
  initial,
}: {
  kit: DialogFieldKit;
  team: Options;
  initial?: Record<string, string | null>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <KitSelect
        kit={kit}
        name="responsibleMembershipId"
        label="Responsável (servidor)"
        options={{ '': 'Outra pessoa (informe ao lado)', ...team }}
        initial={initial?.responsibleMembershipId}
      />
      <KitInput
        kit={kit}
        name="responsibleName"
        label="Ou nome do responsável externo"
        hint="Ex.: preposto da contratada."
        initial={initial?.responsibleName}
      />
    </div>
  );
}

export function NewActionDialog({
  action,
  origin,
  originId,
  team,
}: {
  action: Action;
  origin: 'occurrences' | 'inspections';
  originId: string;
  team: Options;
}) {
  return (
    <FormDialog
      action={action}
      title="Nova providência"
      triggerLabel="Nova providência"
      triggerVariant="secondary"
      submitLabel="Criar"
      hidden={{ origin, originId }}
    >
      {(kit) => (
        <>
          <KitTextarea kit={kit} name="description" label="Descrição" required />
          <KitTextarea kit={kit} name="requiredAction" label="O que deve ser feito" required />
          <ResponsibleFields kit={kit} team={team} />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput kit={kit} name="dueOn" label="Prazo" type="date" required />
            <KitSelect
              kit={kit}
              name="priority"
              label="Prioridade"
              options={ACTION_PRIORITIES}
              initial="media"
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function ActionEditDialog({
  action,
  id,
  initial,
  team,
}: {
  action: Action;
  id: string;
  initial: Record<string, string | null>;
  team: Options;
}) {
  return (
    <FormDialog
      action={action}
      title="Editar providência"
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <KitTextarea
            kit={kit}
            name="requiredAction"
            label="O que deve ser feito"
            initial={initial.requiredAction}
          />
          <ResponsibleFields kit={kit} team={team} initial={initial} />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput kit={kit} name="dueOn" label="Prazo" type="date" initial={initial.dueOn} />
            <KitSelect
              kit={kit}
              name="priority"
              label="Prioridade"
              options={ACTION_PRIORITIES}
              initial={initial.priority}
            />
          </div>
          <KitTextarea
            kit={kit}
            name="reason"
            label="Motivo"
            hint="Obrigatório ao mudar o prazo (mínimo de 10 caracteres)."
          />
        </>
      )}
    </FormDialog>
  );
}

export function ActionCompleteDialog({
  action,
  id,
  today,
}: {
  action: Action;
  id: string;
  today: string;
}) {
  return (
    <FormDialog
      action={action}
      title="Concluir providência"
      triggerLabel="Concluir"
      triggerVariant="primary"
      submitLabel="Concluir"
      hidden={{ id, op: 'complete' }}
    >
      {(kit) => (
        <>
          <KitInput
            kit={kit}
            name="completedOn"
            label="Concluída em"
            type="date"
            required
            initial={today}
          />
          <KitTextarea
            kit={kit}
            name="reason"
            label="O que foi feito"
            required
            hint="Mínimo de 10 caracteres. Fica no histórico."
          />
        </>
      )}
    </FormDialog>
  );
}

// --------------------------------------------------------------------------- comunicações

function CommunicationFields({
  kit,
  initial,
}: {
  kit: DialogFieldKit;
  initial?: Record<string, string | null>;
}) {
  return (
    <>
      <KitSelect
        kit={kit}
        name="kind"
        label="Tipo"
        required
        options={COMMUNICATION_KINDS}
        initial={initial?.kind ?? 'solicitacao_esclarecimento'}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <KitInput
          kit={kit}
          name="recipientName"
          label="Destinatário"
          required
          initial={initial?.recipientName}
        />
        <KitInput
          kit={kit}
          name="recipientEmail"
          label="E-mail do destinatário"
          type="email"
          initial={initial?.recipientEmail}
        />
      </div>
      <KitInput kit={kit} name="subject" label="Assunto" required initial={initial?.subject} />
      <KitTextarea kit={kit} name="body" label="Texto" required initial={initial?.body} />
      <KitInput
        kit={kit}
        name="responseDays"
        label="Prazo de resposta (dias corridos)"
        type="number"
        hint="Contados do envio. Vazio: sem prazo."
        initial={initial?.responseDays}
      />
    </>
  );
}

export function CommunicationForm({
  action,
  hidden,
  initial,
}: {
  action: Action;
  hidden: Record<string, string>;
  initial?: Record<string, string | null>;
}) {
  return (
    <PageForm action={action} hidden={hidden} submitLabel="Salvar rascunho">
      {(kit) => <CommunicationFields kit={kit} {...(initial ? { initial } : {})} />}
    </PageForm>
  );
}

export function CommunicationEditDialog({
  action,
  id,
  initial,
}: {
  action: Action;
  id: string;
  initial: Record<string, string | null>;
}) {
  return (
    <FormDialog
      action={action}
      title="Editar comunicação"
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id }}
    >
      {(kit) => <CommunicationFields kit={kit} initial={initial} />}
    </FormDialog>
  );
}

export function SendDialog({
  action,
  id,
  hasEmail,
}: {
  action: Action;
  id: string;
  hasEmail: boolean;
}) {
  return (
    <FormDialog
      action={action}
      title="Registrar envio"
      description="Por e-mail ou pelo Portal do Contratado, o envio sai agora (pelo portal, só para quem tem acesso ao contrato). Por ofício ou protocolo, registre quando e como foi entregue."
      triggerLabel="Enviar"
      triggerVariant="primary"
      submitLabel="Confirmar envio"
      hidden={{ id, op: 'send' }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="channel"
            label="Meio"
            required
            options={SEND_CHANNELS}
            initial={hasEmail ? 'email_sistema' : 'oficio'}
          />
          <KitInput kit={kit} name="reference" label="Número do ofício ou protocolo" />
          <KitInput
            kit={kit}
            name="sentAt"
            label="Data e hora do envio (fora do sistema)"
            type="datetime-local"
            hint="Vazio: agora."
          />
        </>
      )}
    </FormDialog>
  );
}

export function ReceiptDialog({ action, id, now }: { action: Action; id: string; now: string }) {
  return (
    <FormDialog
      action={action}
      title="Registrar recebimento"
      triggerLabel="Registrar recebimento"
      submitLabel="Registrar"
      hidden={{ id, op: 'receipt' }}
    >
      {(kit) => (
        <KitInput
          kit={kit}
          name="receivedAt"
          label="Recebida pelo destinatário em"
          type="datetime-local"
          required
          initial={now}
        />
      )}
    </FormDialog>
  );
}

export function ResponseDialog({ action, id, now }: { action: Action; id: string; now: string }) {
  return (
    <FormDialog
      action={action}
      title="Registrar resposta"
      triggerLabel="Registrar resposta"
      triggerVariant="primary"
      submitLabel="Registrar"
      hidden={{ id, op: 'response' }}
    >
      {(kit) => (
        <>
          <KitTextarea kit={kit} name="responseText" label="Manifestação recebida" required />
          <KitInput
            kit={kit}
            name="responseReceivedAt"
            label="Recebida em"
            type="datetime-local"
            required
            initial={now}
          />
        </>
      )}
    </FormDialog>
  );
}

export function ReturnDialog({ action, id }: { action: Action; id: string }) {
  return (
    <FormDialog
      action={action}
      title="Devolver para ajustes"
      triggerLabel="Devolver"
      triggerVariant="danger"
      submitLabel="Devolver"
      hidden={{ id, op: 'return' }}
    >
      {(kit) => <KitReason kit={kit} />}
    </FormDialog>
  );
}
