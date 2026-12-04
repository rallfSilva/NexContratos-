'use client';

import { INSTRUMENT_KINDS, type InstrumentKind } from '@nexmind/contracts';
import { FileField } from '@/components/file-field';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

function PublicationCheckbox({ id, initial }: { id: string; initial: boolean }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        name="publicationRequired"
        defaultChecked={initial}
        className="mt-0.5"
      />
      <span>
        Exige publicação (PNCP ou diário oficial, art. 94)
        <span className="block text-xs text-fg-muted">
          Desmarque só para o que a lei dispensa, como o registro sem instrumento.
        </span>
      </span>
    </label>
  );
}

/** Novo instrumento reunindo pedidos deferidos do contrato. */
export function InstrumentCreateDialog({
  action,
  contractId,
  changes,
  today,
}: {
  action: Action;
  contractId: string;
  changes: { id: string; label: string; instrument: InstrumentKind }[];
  today: string;
}) {
  const firstKind = changes[0]?.instrument ?? 'termo_aditivo';
  return (
    <FormDialog
      action={action}
      title="Preparar instrumento"
      description="Reúna os pedidos deferidos que o instrumento formaliza. O contrato só muda na formalização."
      triggerLabel="Preparar instrumento"
      triggerVariant="primary"
      submitLabel="Criar instrumento"
      hidden={{ contractId }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="kind"
            label="Instrumento"
            required
            initial={firstKind}
            options={INSTRUMENT_KINDS}
          />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Pedidos deferidos <span className="text-critical-fg">*</span>
            </legend>
            {changes.map((c, i) => (
              <label key={c.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="changeIds"
                  value={c.id}
                  defaultChecked={i === 0}
                  className="mt-0.5"
                />
                <span>{c.label}</span>
              </label>
            ))}
            {kit.err('changeIds') ? (
              <p className="text-xs font-medium text-critical-fg" role="alert">
                {kit.err('changeIds')}
              </p>
            ) : null}
          </fieldset>
          <KitInput
            kit={kit}
            type="date"
            name="effectsStartOn"
            label="Início dos efeitos"
            required
            initial={today}
          />
          <KitTextarea kit={kit} name="summary" label="Objeto do instrumento" />
          <KitInput kit={kit} name="legalBasis" label="Fundamento legal" />
          <PublicationCheckbox id={kit.id('publicationRequired')} initial />
        </>
      )}
    </FormDialog>
  );
}

export function InstrumentEditDialog({
  action,
  id,
  initial,
}: {
  action: Action;
  id: string;
  initial: {
    summary: string;
    legalBasis: string;
    effectsStartOn: string;
    publicationRequired: boolean;
  };
}) {
  return (
    <FormDialog
      action={action}
      title="Editar instrumento"
      triggerLabel="Editar"
      submitLabel="Salvar"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <KitTextarea
            kit={kit}
            name="summary"
            label="Objeto do instrumento"
            initial={initial.summary}
          />
          <KitInput
            kit={kit}
            name="legalBasis"
            label="Fundamento legal"
            initial={initial.legalBasis}
          />
          <KitInput
            kit={kit}
            type="date"
            name="effectsStartOn"
            label="Início dos efeitos"
            required
            initial={initial.effectsStartOn}
          />
          <PublicationCheckbox
            id={kit.id('publicationRequired')}
            initial={initial.publicationRequired}
          />
        </>
      )}
    </FormDialog>
  );
}

export function InstrumentSignDialog({
  action,
  id,
  contractId,
  label,
  documentKind,
  signedOn,
}: {
  action: Action;
  id: string;
  contractId: string;
  label: string;
  documentKind: string;
  signedOn: string | null;
}) {
  return (
    <FormDialog
      action={action}
      title="Registrar assinatura"
      description="Data em que as partes assinaram e, se quiser, o arquivo assinado."
      triggerLabel={signedOn ? 'Alterar assinatura' : 'Registrar assinatura'}
      submitLabel="Salvar"
      hidden={{ id, contractId, label, documentKind }}
    >
      {(kit) => (
        <>
          <KitInput
            kit={kit}
            type="date"
            name="signedOn"
            label="Data da assinatura"
            required
            initial={signedOn}
          />
          <FileField
            id={kit.id('arquivo')}
            label="Arquivo assinado"
            error={kit.err('arquivo')}
            hint="PDF, PNG ou JPEG de até 10 MB. Vira documento do contrato."
          />
        </>
      )}
    </FormDialog>
  );
}

export function InstrumentFormalizeDialog({
  action,
  id,
  contractId,
  limitExceeded,
}: {
  action: Action;
  id: string;
  contractId: string;
  limitExceeded: boolean;
}) {
  return (
    <FormDialog
      action={action}
      title="Formalizar instrumento"
      description="Grava a vigência, os itens e os valores no contrato. Lançamentos não são apagados: um erro depois exige correção ou estorno com motivo."
      triggerLabel="Formalizar"
      triggerVariant="primary"
      submitLabel="Formalizar"
      hidden={{ id, contractId }}
    >
      {(kit) =>
        limitExceeded ? (
          <KitTextarea
            kit={kit}
            name="limitOverrideReason"
            label="Fundamentação para passar do limite (art. 125)"
            required
            hint="Mínimo de 20 caracteres. Exige permissão própria e fica na auditoria."
          />
        ) : (
          <p className="text-sm text-fg">Confira a simulação dos efeitos antes de confirmar.</p>
        )
      }
    </FormDialog>
  );
}

export function InstrumentPublicationDialog({
  action,
  id,
  contractId,
  label,
}: {
  action: Action;
  id: string;
  contractId: string;
  label: string;
}) {
  return (
    <FormDialog
      action={action}
      title="Registrar publicação"
      description="A divulgação no PNCP é condição de eficácia (art. 94)."
      triggerLabel="Registrar publicação"
      triggerVariant="primary"
      submitLabel="Salvar"
      hidden={{ id, contractId, label }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} type="date" name="publishedOn" label="Data da publicação" required />
          <KitInput
            kit={kit}
            name="publicationReference"
            label="Onde foi publicado"
            required
            hint="Ex.: PNCP, número de controle; Diário Oficial, edição 1.234."
          />
          <FileField
            id={kit.id('arquivo')}
            label="Comprovante"
            error={kit.err('arquivo')}
            hint="Opcional."
          />
        </>
      )}
    </FormDialog>
  );
}

/** Correção do último lançamento de vigência (erro de registro, não substitui aditivo). */
export function TermCorrectionDialog({
  action,
  contractId,
}: {
  action: Action;
  contractId: string;
}) {
  return (
    <FormDialog
      action={action}
      title="Corrigir a vigência"
      description="Corrige o último lançamento por erro de registro. Não substitui um termo aditivo."
      triggerLabel="Corrigir"
      submitLabel="Registrar correção"
      hidden={{ contractId }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} type="date" name="endsOn" label="Fim correto da vigência" required />
          <KitTextarea
            kit={kit}
            name="reason"
            label="Motivo da correção"
            required
            hint="Mínimo de 10 caracteres. Fica na auditoria."
          />
        </>
      )}
    </FormDialog>
  );
}
