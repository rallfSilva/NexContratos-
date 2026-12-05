import type { ChangeDetail, ContractDetail } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { changeLabel } from '@/lib/changes-ui';
import { load } from '@/lib/load';
import { updateChange } from '../../actions';
import { ChangeForm } from '../../change-form';
import { changeFormOptions } from '../../form-options';
import { draftFromLine } from '../../line-draft';

export const metadata = { title: 'Editar pedido de alteração · NexContratos' };

const enc = encodeURIComponent;

export default async function EditChangePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() => api<ChangeDetail>(`/v1/contract-changes/${enc(id)}`));
  if (result.error) return <Problem error={result.error} />;
  const ch = result.data;
  const contract = await load(() => api<ContractDetail>(`/v1/contracts/${enc(ch.contract.id)}`));
  if (contract.error) return <Problem error={contract.error} />;
  const options = await changeFormOptions(contract.data);
  const label = changeLabel(ch);
  const br = (v: string | null) => (v ?? '').replace('.', ',');
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Gestão contratual' },
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label, href: `/contratos/alteracoes/${ch.id}` },
          { label: 'Editar' },
        ]}
      />
      <PageHeader
        title={`Editar pedido ${label}`}
        description={`${ch.type.name} · Contrato ${ch.contract.number}`}
      />
      {!ch.canEdit ? (
        <p className="text-sm text-fg-muted">
          O pedido não pode mais ser editado nesta situação, ou você não tem permissão.
        </p>
      ) : (
        <Card>
          <CardHeader
            title="Dados do pedido"
            description="As alterações identificadas enviadas aqui substituem as anteriores."
          />
          <ChangeForm
            action={updateChange}
            hidden={{ id: ch.id }}
            types={options.types}
            items={options.items}
            units={options.units}
            commitments={options.commitments}
            initial={{
              changeTypeId: ch.type.id,
              plannedInstrument: ch.plannedInstrument,
              origin: ch.origin ?? '',
              initiative: ch.initiative,
              requestedOn: ch.requestedOn,
              requestedAmount: br(ch.requestedAmount),
              orgUnitId: ch.orgUnit?.id ?? '',
              limitScope: ch.limitScope,
              description: ch.description,
              justification: ch.justification,
              legalBasis: ch.legalBasis ?? '',
              instrumentChoiceReason: ch.instrumentChoiceReason ?? '',
              facts: ch.facts ?? '',
              eventsStartOn: ch.eventsStartOn ?? '',
              eventsEndOn: ch.eventsEndOn ?? '',
            }}
            initialLines={ch.lines.map(draftFromLine)}
            submitLabel="Salvar pedido"
          />
        </Card>
      )}
    </>
  );
}
