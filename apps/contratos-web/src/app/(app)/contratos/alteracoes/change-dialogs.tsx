'use client';

import {
  CHANGE_DECISIONS,
  CONTRACT_DOCUMENT_KINDS,
  type ChangeAction,
  type ChangeLineNature,
  OPINION_KINDS,
} from '@nexmind/contracts';
import { FormField, invalid } from '@/components/form-bits';
import { FileField } from '@/components/file-field';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';
import { DatePicker } from '@nexmind/ui/next';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export interface DecisionLine {
  id: string;
  label: string;
  nature: ChangeLineNature;
}

const TEXT_LABEL: Partial<Record<ChangeAction, string>> = {
  instruir: 'Despacho de abertura da instrução',
  encaminhar: 'Despacho de encaminhamento',
  devolver: 'Motivo da devolução',
  solicitar_documentos: 'Documentos pedidos',
  manifestar: 'Texto da manifestação',
  enviar_decisao: 'Despacho',
  decidir: 'Fundamentação da decisão',
  cancelar: 'Motivo do cancelamento',
  encerrar: 'Motivo do encerramento',
};

/** Um passo da tramitação do pedido. O texto fica no histórico e na auditoria. */
export function ChangeStepDialog({
  action,
  id,
  contractId,
  label,
  step,
  title,
  description,
  steps,
  opinions,
  lines,
  primary,
}: {
  action: Action;
  id: string;
  contractId: string;
  label: string;
  step: ChangeAction;
  title: string;
  description: string;
  /** Etapas para encaminhar ou devolver. */
  steps?: Record<string, string>;
  /** Manifestações que o usuário pode registrar. */
  opinions?: Record<string, string>;
  lines?: DecisionLine[];
  primary?: boolean;
}) {
  return (
    <FormDialog
      action={action}
      title={title}
      description={description}
      triggerLabel={label}
      triggerVariant={step === 'cancelar' ? 'danger' : primary ? 'primary' : 'secondary'}
      submitLabel="Confirmar"
      hidden={{ id, action: step, contractId, label }}
    >
      {(kit) => (
        <>
          {(step === 'encaminhar' || step === 'devolver') && steps ? (
            <KitSelect
              kit={kit}
              name="stepCode"
              label={step === 'devolver' ? 'Devolver para' : 'Encaminhar para'}
              required
              options={steps}
            />
          ) : null}
          {step === 'manifestar' ? (
            <KitSelect
              kit={kit}
              name="opinionKind"
              label="Tipo de manifestação"
              required
              options={opinions ?? OPINION_KINDS}
            />
          ) : null}
          {step === 'decidir' ? (
            <>
              <KitSelect
                kit={kit}
                name="decision"
                label="Decisão"
                required
                options={CHANGE_DECISIONS}
              />
              <div className="grid gap-4 sm:grid-cols-3">
                <FormField
                  label="Data da autorização"
                  name={kit.id('authorizedOn')}
                  error={kit.err('authorizedOn')}
                >
                  <DatePicker
                    id={kit.id('authorizedOn')}
                    name="authorizedOn"
                    defaultValue={kit.v('authorizedOn')}
                    {...invalid(kit.id('authorizedOn'), kit.err('authorizedOn'))}
                  />
                </FormField>
                <KitInput kit={kit} name="analyzedAmount" label="Valor analisado (R$)" />
                <KitInput kit={kit} name="approvedAmount" label="Valor aprovado (R$)" />
              </div>
              {lines?.length ? (
                <fieldset className="space-y-3 rounded-lg border border-line p-3">
                  <legend className="px-1 text-sm font-medium">
                    O que foi aprovado em cada alteração
                  </legend>
                  <p className="text-xs text-fg-muted">
                    Em branco, vale o que foi pedido. No deferimento parcial, informe o aprovado.
                  </p>
                  {lines.map((l) => (
                    <div key={l.id} className="grid gap-3 sm:grid-cols-2">
                      <input type="hidden" name="lineId" value={l.id} />
                      <p className="text-sm font-medium sm:col-span-2">{l.label}</p>
                      {l.nature === 'quantitativa' || l.nature === 'qualitativa' ? (
                        <KitInput
                          kit={kit}
                          name={`approvedQuantityDelta.${l.id}`}
                          label="Quantidade aprovada"
                          hint="Negativa para supressão."
                        />
                      ) : null}
                      {l.nature === 'preco' ? (
                        <KitInput
                          kit={kit}
                          name={`approvedUnitPrice.${l.id}`}
                          label="Preço unitário aprovado (R$)"
                        />
                      ) : null}
                      {l.nature === 'prazo' ? (
                        <KitInput
                          kit={kit}
                          type="date"
                          name={`approvedTermEnds.${l.id}`}
                          label="Novo fim aprovado"
                        />
                      ) : null}
                      <KitInput
                        kit={kit}
                        name={`approvedAmount.${l.id}`}
                        label="Valor aprovado (R$)"
                      />
                    </div>
                  ))}
                </fieldset>
              ) : null}
            </>
          ) : null}
          {step === 'encaminhar' || step === 'solicitar_documentos' ? (
            <KitInput
              kit={kit}
              type="date"
              name="dueOn"
              label={step === 'encaminhar' ? 'Prazo da etapa' : 'Prazo para entrega'}
              hint="Em branco, vale o prazo configurado no fluxo."
            />
          ) : null}
          <KitTextarea
            kit={kit}
            name="text"
            label={TEXT_LABEL[step] ?? 'Despacho'}
            required
            hint="Mínimo de 10 caracteres."
          />
          {step === 'manifestar' ? (
            <>
              <FileField
                id={kit.id('arquivo')}
                label="Arquivo da manifestação"
                error={kit.err('arquivo')}
                hint="Opcional. PDF, PNG ou JPEG de até 10 MB; vira documento do contrato."
              />
              <KitInput kit={kit} name="documentTitle" label="Título do arquivo" />
            </>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}

/** Anexa documento ao pedido (solicitação, justificativa, memória de cálculo, parecer). */
export function ChangeDocumentDialog({
  action,
  id,
  contractId,
}: {
  action: Action;
  id: string;
  contractId: string;
}) {
  const kinds = Object.fromEntries(
    (
      [
        'solicitacao_alteracao',
        'justificativa',
        'memoria_calculo',
        'planilha_custos',
        'convencao_coletiva',
        'parecer_tecnico',
        'manifestacao_financeira',
        'parecer_juridico',
        'autorizacao',
        'decisao',
        'proposta_comercial',
        'outro',
      ] as const
    ).map((k) => [k, CONTRACT_DOCUMENT_KINDS[k]]),
  );
  return (
    <FormDialog
      action={action}
      title="Anexar documento ao pedido"
      description="O arquivo fica também na aba Documentos do contrato, com o hash de integridade."
      triggerLabel="Anexar documento"
      submitLabel="Enviar"
      hidden={{ id, contractId }}
    >
      {(kit) => (
        <>
          <KitSelect kit={kit} name="kind" label="Tipo" required options={kinds} />
          <KitInput kit={kit} name="title" label="Título" required />
          <KitInput kit={kit} type="date" name="documentDate" label="Data do documento" />
          <FileField id={kit.id('arquivo')} label="Arquivo" required error={kit.err('arquivo')} />
        </>
      )}
    </FormDialog>
  );
}
