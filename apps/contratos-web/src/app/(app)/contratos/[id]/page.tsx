import {
  BIDDING_MODALITIES,
  PROCUREMENT_ORIGINS,
  CONTRACT_STATUS,
  type ContractDetail,
  DESIGNATION_ROLES,
  type DesignableMember,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import {
  CONTRACT_STATUS_TONE,
  endsLabel,
  formatDay,
  formatMoney,
  formatQuantity,
} from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { contractAction, designate, revokeDesignation } from '../actions';
import { DesignationForm } from './designation-form';
import { ReasonAction } from '@/components/reason-action';

export const metadata = { title: 'Contrato · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Rascunho registrado. Ele passa a vigente quando a autoridade competente aprovar.',
  salvo: 'Alterações salvas.',
  aprovado: 'Contrato aprovado e vigente.',
  suspenso: 'Contrato suspenso.',
  retomado: 'Execução retomada.',
  encerrado: 'Contrato encerrado.',
  cancelado: 'Situação atualizada.',
  designado: 'Designação registrada. O servidor foi avisado.',
  revogado: 'Designação revogada.',
};

export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const result = await load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`));
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const members = c.can.designate
    ? ((await load(() => api<{ items: DesignableMember[] }>('/v1/designations/members'))).data
        ?.items ?? [])
    : [];
  const fields = { id: c.id };
  const today = new Date().toISOString().slice(0, 10);
  const itemsDiffer = c.items.length > 0 && c.itemsTotal !== c.globalValue;

  return (
    <>
      <PageHeader
        title={`Contrato ${c.number}`}
        description={c.object}
        action={
          <div className="flex flex-wrap gap-2">
            {c.can.edit ? (
              <Link href={`/contratos/${c.id}/editar`} className={buttonClass('secondary')}>
                Editar
              </Link>
            ) : null}
            {c.can.approve ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'approve' }}
                label="Aprovar"
                title="Aprovar o contrato"
                description="O contrato passa a vigente. Quem registrou o rascunho não pode aprová-lo."
                confirmLabel="Aprovar contrato"
                variant="primary"
                needsReason={false}
              />
            ) : null}
            {c.can.changeStatus && c.status === 'active' ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'suspend' }}
                label="Suspender"
                title="Suspender a execução"
                description="Informe o motivo da suspensão."
                confirmLabel="Suspender"
              />
            ) : null}
            {c.can.changeStatus && c.status === 'suspended' ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'resume' }}
                label="Retomar"
                title="Retomar a execução"
                description="Informe o motivo da retomada."
                confirmLabel="Retomar"
              />
            ) : null}
            {c.can.changeStatus ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'close' }}
                label="Encerrar"
                title="Encerrar o contrato"
                description="Use ao fim da vigência ou com o objeto concluído."
                confirmLabel="Encerrar"
              />
            ) : null}
            {c.can.cancel ? (
              <ReasonAction
                action={contractAction}
                fields={{ ...fields, op: 'cancel' }}
                label={c.status === 'draft' ? 'Cancelar rascunho' : 'Rescindir'}
                title={c.status === 'draft' ? 'Cancelar o rascunho' : 'Rescindir o contrato'}
                description="Esta ação não pode ser desfeita."
                confirmLabel={c.status === 'draft' ? 'Cancelar rascunho' : 'Rescindir'}
                variant="danger"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Dados do contrato" />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <Item label="Situação">
              <span data-testid="contract-status">
                <Badge tone={CONTRACT_STATUS_TONE[c.status]}>{CONTRACT_STATUS[c.status]}</Badge>
              </span>
              {c.statusReason && c.status !== 'active' ? (
                <p className="mt-1 text-xs text-fg-muted">Motivo: {c.statusReason}</p>
              ) : null}
            </Item>
            <Item label="Fornecedor">
              <Link
                href={`/fornecedores/${c.supplier.id}`}
                className="text-primary hover:underline"
              >
                {c.supplier.name}
              </Link>
            </Item>
            <Item label="Entidade contratante">{c.organization.name}</Item>
            <Item label="Unidade gestora">{c.managingUnit?.name ?? 'Não informada'}</Item>
            <Item label="Categoria">{c.category.name}</Item>
            <Item label="Origem da contratação">
              {PROCUREMENT_ORIGINS[c.procurementOrigin]}
              {c.biddingModality ? ` · ${BIDDING_MODALITIES[c.biddingModality]}` : ''}
            </Item>
            <Item label="Processo">{c.processNumber ?? '—'}</Item>
            <Item label="Assinatura">{formatDay(c.signedOn)}</Item>
            <Item label="Vigência">
              <span className="tabular-nums">
                {formatDay(c.startsOn)} a {formatDay(c.endsOn)}
              </span>
              {c.status === 'active' ? (
                <p className="text-xs text-fg-muted">{endsLabel(c.daysToEnd)}</p>
              ) : null}
            </Item>
            <Item label="Valor global">
              <span className="tabular-nums">{formatMoney(c.globalValue)}</span>
            </Item>
            {c.approvedAt ? (
              <Item label="Aprovação">
                {c.approvedBy ?? '—'} em {formatDateTime(c.approvedAt)}
              </Item>
            ) : null}
            {c.notes ? <Item label="Observações">{c.notes}</Item> : null}
          </dl>
        </Card>

        <Card>
          <CardHeader title="Gestão e fiscalização" description="Designações do contrato." />
          <div className="p-5">
            {c.designations === null ? (
              <p className="text-sm text-fg-muted">Seu perfil não consulta as designações.</p>
            ) : c.designations.length === 0 ? (
              <p className="text-sm text-fg-muted" data-testid="no-designations">
                Nenhum gestor ou fiscal designado.
              </p>
            ) : (
              <ul className="space-y-3" data-testid="designations">
                {c.designations.map((d) => (
                  <li key={d.id} className="rounded-lg border border-line p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-fg">{d.person}</p>
                        <p className="text-fg-muted">
                          {DESIGNATION_ROLES[d.role]}
                          {d.isSubstitute ? ' (substituto)' : ''}
                        </p>
                      </div>
                      {d.revokedAt ? (
                        <Badge tone="neutral">Revogada</Badge>
                      ) : (
                        <Badge tone="ok">Vigente</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-fg-subtle">
                      {d.actNumber ? `${d.actNumber} · ` : ''}desde {formatDay(d.startsOn)}
                      {d.endsOn ? ` até ${formatDay(d.endsOn)}` : ''}
                    </p>
                    {d.revokeReason ? (
                      <p className="text-xs text-fg-subtle">
                        Motivo da revogação: {d.revokeReason}
                      </p>
                    ) : null}
                    {c.can.designate && !d.revokedAt ? (
                      <div className="mt-2">
                        <ReasonAction
                          action={revokeDesignation}
                          fields={{ id: d.id, contractId: c.id }}
                          label="Revogar"
                          title={`Revogar a designação de ${d.person}`}
                          description="Informe o motivo da revogação."
                          confirmLabel="Revogar"
                          variant="ghost"
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Itens"
          description={
            itemsDiffer
              ? `A soma dos itens (${formatMoney(c.itemsTotal)}) difere do valor global.`
              : undefined
          }
        />
        {c.items.length === 0 ? (
          <EmptyState title="Contrato sem itens cadastrados" />
        ) : (
          <Table>
            <caption className="sr-only">Itens do contrato</caption>
            <thead>
              <tr>
                <Th>#</Th>
                <Th>Descrição</Th>
                <Th>Unidade</Th>
                <Th className="text-right">Quantidade</Th>
                <Th className="text-right">Preço unitário</Th>
                <Th className="text-right">Total</Th>
              </tr>
            </thead>
            <tbody>
              {c.items.map((i) => (
                <tr key={i.id}>
                  <Td>{i.position}</Td>
                  <Td>{i.description}</Td>
                  <Td>{i.unit}</Td>
                  <Td className="text-right tabular-nums">{formatQuantity(i.quantity)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(i.unitPrice)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(i.total)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {c.can.designate ? (
        <Card className="mt-6">
          <CardHeader
            title="Designar gestor ou fiscal"
            description="O servidor recebe um aviso no sistema e passa a ver o contrato."
          />
          <div className="p-5">
            <DesignationForm action={designate} contractId={c.id} members={members} today={today} />
          </div>
        </Card>
      ) : null}
    </>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="mt-0.5 font-medium text-fg">{children}</dd>
    </div>
  );
}
