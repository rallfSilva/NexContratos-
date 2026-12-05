'use client';

import {
  AGENCY_SPHERES,
  PR_REQUEST_TRACKS,
  PR_WORKFLOW_STEPS,
  type PrWorkflowTemplate,
} from '@nexmind/contracts';
import { DatePicker, Input } from '@nexmind/ui/next';
import { FormField } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitReason, KitSelect, KitTextarea } from '@/components/kit-field';
import { createAgency, createRule, updateWorkflowSteps } from './actions';

/** Cadastro de órgão externo (gerenciador de ata de outro ente ou órgão aderente). */
export function AgencyDialog() {
  return (
    <FormDialog
      action={createAgency}
      title="Cadastrar órgão externo"
      description="Órgão de outro ente que gerencia uma ata ou pede adesão a uma ata do órgão."
      triggerLabel="Cadastrar órgão externo"
      submitLabel="Cadastrar"
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <KitInput kit={kit} name="name" label="Nome do órgão" required />
          </div>
          <KitInput kit={kit} name="cnpj" label="CNPJ" required />
          <KitSelect
            kit={kit}
            name="sphere"
            label="Esfera"
            required
            options={AGENCY_SPHERES}
            initial="municipal"
          />
          <KitInput kit={kit} name="uf" label="UF" hint="Obrigatória fora da esfera federal" />
          <KitInput kit={kit} name="city" label="Município" />
          <KitInput kit={kit} name="unitCode" label="Código da unidade (UASG)" />
          <KitInput kit={kit} name="email" label="E-mail" type="email" />
          <KitInput kit={kit} name="phone" label="Telefone" type="tel" />
        </div>
      )}
    </FormDialog>
  );
}

/** Nova regra (regulamento) para limites de adesão e demais condições. */
export function RuleDialog() {
  return (
    <FormDialog
      action={createRule}
      title="Nova regra das atas"
      description="Limites e condições de adesão segundo o regulamento aplicável (ex.: decreto municipal)."
      triggerLabel="Nova regra"
      submitLabel="Cadastrar regra"
    >
      {(kit) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <KitInput
            kit={kit}
            name="code"
            label="Código"
            required
            hint="Letras minúsculas, números e _"
          />
          <KitInput kit={kit} name="name" label="Nome" required />
          <KitInput kit={kit} name="regulation" label="Regulamento" />
          <KitInput kit={kit} name="legalBasis" label="Fundamento normativo" required />
          <FormField
            label="Vale de"
            name={kit.id('validFrom')}
            required
            error={kit.err('validFrom')}
          >
            <DatePicker
              id={kit.id('validFrom')}
              name="validFrom"
              defaultValue={kit.v('validFrom')}
            />
          </FormField>
          <FormField label="Vale até" name={kit.id('validTo')} error={kit.err('validTo')}>
            <DatePicker id={kit.id('validTo')} name="validTo" defaultValue={kit.v('validTo')} />
          </FormField>
          <KitInput
            kit={kit}
            name="perAgencyLimitPct"
            label="Limite por órgão aderente (%)"
            hint="Ex.: 50 (art. 86, § 4º)"
          />
          <KitInput
            kit={kit}
            name="totalLimitMultiple"
            label="Limite total (múltiplo da quantidade)"
            hint="Ex.: 2 (art. 86, § 5º)"
          />
          <KitInput
            kit={kit}
            name="accessionContractDays"
            label="Prazo para contratar após autorização (dias)"
          />
          <fieldset className="space-y-2 text-sm sm:col-span-2">
            <legend className="font-medium text-fg">Condições</legend>
            {[
              [
                'federalBlockedFromSubnational',
                'Órgão federal não adere a ata estadual, distrital ou municipal',
                true,
              ],
              [
                'municipalRequiresBidding',
                'Ata municipal só admite adesão se veio de licitação',
                true,
              ],
              ['renewsQuantitiesOnExtension', 'Prorrogação renova as quantidades', false],
              ['additionsConsumeBalance', 'Acréscimos de contratos consomem o saldo da ata', false],
            ].map(([name, label, on]) => (
              <label key={String(name)} className="flex items-center gap-2">
                <input type="checkbox" name={String(name)} defaultChecked={Boolean(on)} />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="sm:col-span-2">
            <KitTextarea kit={kit} name="exceptions" label="Exceções" />
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Prazos (em dias) e obrigatoriedade de cada etapa do fluxo, com motivo. */
export function WorkflowDialog({ workflow }: { workflow: PrWorkflowTemplate }) {
  const hidden: Record<string, string> = { id: workflow.id, count: String(workflow.steps.length) };
  workflow.steps.forEach((s, i) => {
    hidden[`step${i}.code`] = s.stepCode;
    hidden[`step${i}.role`] = s.roleCode ?? '';
  });
  return (
    <FormDialog
      action={updateWorkflowSteps}
      title={`Prazos do fluxo: ${PR_REQUEST_TRACKS[workflow.track]}`}
      description="Prazo de cada etapa em dias e se ela é obrigatória. Vale para os pedidos novos."
      triggerLabel="Editar prazos"
      triggerVariant="ghost"
      submitLabel="Salvar fluxo"
      hidden={hidden}
    >
      {(kit) => (
        <div className="space-y-3">
          {workflow.steps.map((s, i) => (
            <div key={s.position} className="grid items-end gap-3 sm:grid-cols-3">
              <p className="text-sm font-medium text-fg sm:col-span-1">
                {i + 1}. {PR_WORKFLOW_STEPS[s.stepCode]}
              </p>
              <FormField label="Prazo (dias)" name={kit.id(`step${i}.dueDays`)}>
                <Input
                  id={kit.id(`step${i}.dueDays`)}
                  name={`step${i}.dueDays`}
                  inputMode="numeric"
                  defaultValue={kit.v(
                    `step${i}.dueDays`,
                    s.dueDays === null ? '' : String(s.dueDays),
                  )}
                />
              </FormField>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={`step${i}.required`} defaultChecked={s.required} />
                Obrigatória
              </label>
            </div>
          ))}
          <KitReason kit={kit} />
        </div>
      )}
    </FormDialog>
  );
}
