'use client';

import {
  PR_DECISIONS,
  PR_DOCUMENT_KINDS,
  PR_OPINION_KINDS,
  PR_REQUEST_ACTIONS,
  PR_WORKFLOW_STEPS,
  type PrRequestAction,
  type PrRequestDetail,
} from '@nexmind/contracts';
import type { ButtonVariant } from '@nexmind/ui';
import { DatePicker, Input } from '@nexmind/ui/next';
import { FormField, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import { addRequestDocument, requestAction } from '../actions';

const VARIANT: Partial<Record<PrRequestAction, ButtonVariant>> = {
  decidir: 'primary',
  cancelar: 'ghost',
  encerrar: 'ghost',
};

const DESCRIPTION: Partial<Record<PrRequestAction, string>> = {
  encaminhar: 'Leva o pedido para a etapa escolhida do fluxo.',
  registrar_aceite:
    'Aceite prévio do gerenciador ou do fornecedor (art. 86, § 2º, III), ou a concordância de quem cede no remanejamento.',
  enviar_decisao: 'Conclui a instrução e envia o pedido à autoridade competente.',
  decidir: 'Decisão da autoridade competente, fundamentada. Fica registrada no histórico.',
  prorrogar_prazo:
    'Prorrogação excepcional do prazo para contratar (Decreto 11.462/2023, art. 31, § 3º).',
  registrar_notificacao: 'Data em que o fornecedor foi notificado para se defender.',
  registrar_defesa: 'Defesa apresentada pelo fornecedor (contraditório).',
};

/** Um botão por ação disponível no pedido, cada um com o diálogo dos campos da ação. */
export function RequestActions({ request, today }: { request: PrRequestDetail; today: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {request.availableActions.map((a) => (
        <ActionDialog key={a} action={a} request={request} today={today} />
      ))}
    </div>
  );
}

function ActionDialog({
  action,
  request: r,
  today,
}: {
  action: PrRequestAction;
  request: PrRequestDetail;
  today: string;
}) {
  const stepOptions = Object.fromEntries(
    (r.workflow.length
      ? r.workflow.map((w) => w.stepCode)
      : (Object.keys(PR_WORKFLOW_STEPS) as (keyof typeof PR_WORKFLOW_STEPS)[])
    ).map((s) => [s, PR_WORKFLOW_STEPS[s]]),
  );
  const cedentes = [
    ...new Map(r.lines.filter((l) => l.fromParty).map((l) => [l.fromParty!.id, l.fromParty!])),
  ].map(([, p]) => p);
  const isRevision = r.track === 'revisao_preco';
  const hasQuantities = r.track !== 'revisao_preco' && r.track !== 'cancelamento';
  const label = PR_REQUEST_ACTIONS[action];
  return (
    <FormDialog
      action={requestAction}
      title={label}
      {...(DESCRIPTION[action] ? { description: DESCRIPTION[action] } : {})}
      triggerLabel={label}
      triggerVariant={VARIANT[action] ?? 'secondary'}
      submitLabel={action === 'decidir' ? 'Registrar decisão' : label}
      hidden={{ requestId: r.id, action }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          {action === 'encaminhar' ? (
            <div className="sm:col-span-2">
              <KitSelect
                kit={kit}
                name="stepCode"
                label="Etapa"
                required
                options={stepOptions}
                initial={r.workflow.find((w) => w.stepCode !== r.currentStep)?.stepCode ?? null}
              />
            </div>
          ) : null}
          {action === 'manifestar' ? (
            <div className="sm:col-span-2">
              <KitSelect
                kit={kit}
                name="opinionKind"
                label="Tipo de manifestação"
                required
                options={PR_OPINION_KINDS}
                initial="juridica"
              />
            </div>
          ) : null}
          {action === 'registrar_aceite' ? (
            <>
              <KitSelect
                kit={kit}
                name="party"
                label="Quem aceita"
                required
                options={{
                  ...(r.track === 'remanejamento' && cedentes.length
                    ? { orgao_cedente: 'Órgão que cede' }
                    : {}),
                  fornecedor: 'Fornecedor',
                  gerenciador: 'Órgão gerenciador',
                }}
              />
              {cedentes.length > 1 ? (
                <KitSelect
                  kit={kit}
                  name="partyId"
                  label="Órgão que cede"
                  options={Object.fromEntries(cedentes.map((c) => [c.id, c.name]))}
                />
              ) : null}
            </>
          ) : null}
          {['registrar_aceite', 'registrar_notificacao', 'registrar_defesa'].includes(action) ? (
            <FormField label="Data" name={kit.id('on')} required error={kit.err('on')}>
              <DatePicker id={kit.id('on')} name="on" defaultValue={kit.v('on', today)} />
            </FormField>
          ) : null}
          {action === 'prorrogar_prazo' ? (
            <FormField
              label="Novo prazo para contratar"
              name={kit.id('expiresOn')}
              required
              error={kit.err('expiresOn')}
            >
              <DatePicker
                id={kit.id('expiresOn')}
                name="expiresOn"
                defaultValue={kit.v('expiresOn', r.expiresOn)}
              />
            </FormField>
          ) : null}
          {action === 'decidir' ? (
            <>
              <div className="sm:col-span-2">
                <KitSelect
                  kit={kit}
                  name="decision"
                  label="Decisão"
                  required
                  options={PR_DECISIONS}
                  initial="autorizado"
                />
              </div>
              {hasQuantities || isRevision ? (
                <fieldset className="space-y-3 sm:col-span-2">
                  <legend className="text-sm font-medium text-fg">
                    {isRevision ? 'Preço aprovado por item' : 'Quantidade autorizada por item'}
                  </legend>
                  <p className="text-xs text-fg-subtle">
                    {isRevision
                      ? 'Em branco, vale o preço pedido.'
                      : 'Em branco, vale a quantidade pedida. Obrigatório na autorização parcial.'}
                  </p>
                  {r.lines.map((l) => {
                    const name = `${isRevision ? 'price' : 'approved'}:${l.id}`;
                    return (
                      <FormField
                        key={l.id}
                        label={`Item ${l.item.number}: ${isRevision ? 'preço (R$)' : 'quantidade'}`}
                        name={kit.id(name)}
                        hint={`Pedido: ${isRevision ? (l.requestedUnitPrice ?? '—') : (l.requestedQuantity ?? '—')}`}
                      >
                        <Input
                          id={kit.id(name)}
                          name={name}
                          inputMode="decimal"
                          defaultValue={kit.v(name)}
                        />
                      </FormField>
                    );
                  })}
                </fieldset>
              ) : null}
              {isRevision ? (
                <FormField
                  label="Preço novo vale a partir de"
                  name={kit.id('effectiveOn')}
                  error={kit.err('effectiveOn')}
                >
                  <DatePicker
                    id={kit.id('effectiveOn')}
                    name="effectiveOn"
                    defaultValue={kit.v('effectiveOn', today)}
                  />
                </FormField>
              ) : null}
              {r.impedimentList.length > 0 ? (
                <div className="sm:col-span-2">
                  <KitTextarea
                    kit={kit}
                    name="overrideReason"
                    label="Fundamentação para decidir apesar dos impedimentos"
                    hint="Obrigatória para autorizar com impedimento aparente. Mínimo de 20 caracteres."
                  />
                </div>
              ) : null}
            </>
          ) : null}
          <div className="sm:col-span-2">
            <KitTextarea
              kit={kit}
              name="text"
              label={action === 'decidir' ? 'Fundamentação da decisão' : 'Despacho'}
              required
              hint="Mínimo de 10 caracteres."
            />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Anexa documento ao procedimento (aceite, parecer, notificação, decisão). */
export function RequestDocumentDialog({
  requestId,
  priceRegistrationId,
}: {
  requestId: string;
  priceRegistrationId: string;
}) {
  return (
    <FormDialog
      action={addRequestDocument}
      title="Anexar documento ao pedido"
      description="PDF, PNG ou JPEG de até 10 MB. Também aparece nos documentos da ata."
      triggerLabel="Anexar documento"
      submitLabel="Enviar"
      hidden={{ requestId, priceRegistrationId }}
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitSelect
            kit={kit}
            name="kind"
            label="Tipo"
            required
            options={PR_DOCUMENT_KINDS}
            initial="pedido_adesao"
          />
          <KitInput kit={kit} name="title" label="Título" required />
          <FormField label="Data do documento" name={kit.id('documentDate')}>
            <DatePicker id={kit.id('documentDate')} name="documentDate" />
          </FormField>
          <FormField
            label="Arquivo"
            name={kit.id('arquivo')}
            required
            error={kit.err('arquivo')}
            className="space-y-1.5 sm:col-span-2"
          >
            <input
              id={kit.id('arquivo')}
              name="arquivo"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              className="block w-full text-sm"
              {...invalid(kit.id('arquivo'), kit.err('arquivo'))}
            />
          </FormField>
        </div>
      )}
    </FormDialog>
  );
}
