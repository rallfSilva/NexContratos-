import {
  type ContractDetail,
  PNCP_ENVIRONMENT_LABELS,
  PNCP_OPERATION_KIND_LABELS,
  PNCP_OPERATION_STATUS_LABELS,
  PNCP_RECORD_TYPE_LABELS,
  type PncpContractPublication,
  type PncpPublishable,
  type PncpRecordView,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/action-form';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { OPERATION_TONE } from '@/lib/pncp-ui';
import { prepareOperation } from '../../../integracoes/pncp/actions';

export const metadata = { title: 'PNCP do contrato · NexContratos' };

/**
 * O contrato no PNCP: o que já está publicado, as operações e o preparo de novas publicações
 * (contrato, termos, documentos e notas fiscais). Preparar não envia nada: o envio depende de
 * autorização na tela da operação.
 */
export default async function ContractPncpPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  if (!can(me, 'contracts:pncp:read') || !me.modules.includes('contracts.pncp')) return <Denied />;
  const [contract, pub] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`)),
    load(() => api<PncpContractPublication>(`/v1/pncp/contracts/${encodeURIComponent(id)}`)),
  ]);
  if (contract.error?.problem.status === 404 || contract.error?.problem.status === 400) notFound();
  if (contract.error) return <Problem error={contract.error} />;
  if (pub.error) return <Problem error={pub.error} />;
  const c = contract.data;
  const p = pub.data;
  const prepare = can(me, 'contracts:pncp:prepare');
  const remove = can(me, 'contracts:pncp:delete');
  const active = p.records.filter((r) => r.status === 'ativo' && r.environment === p.environment);
  const contractRecord = active.find((r) => r.recordType === 'contrato');
  const published = (pred: (r: PncpRecordView) => boolean) => active.some(pred);

  return (
    <>
      <PageHeader
        title={`Contrato ${c.number} no PNCP`}
        description={`Ambiente atual: ${PNCP_ENVIRONMENT_LABELS[p.environment]}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link href={`/contratos/${c.id}`} className={buttonClass('secondary')}>
              Voltar ao contrato
            </Link>
            <Link href="/integracoes/pncp/publicacoes" className={buttonClass('secondary')}>
              Central de publicações
            </Link>
          </div>
        }
      />
      <div className="space-y-6">
        <Card>
          <CardHeader title="Publicado no PNCP" />
          {p.records.length === 0 ? (
            <EmptyState title="Nada publicado ainda" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    <Th>Registro</Th>
                    <Th>Número de controle</Th>
                    <Th>Ambiente</Th>
                    <Th>Publicado</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {p.records.map((r) => (
                    <tr key={r.id}>
                      <Td>
                        {PNCP_RECORD_TYPE_LABELS[r.recordType]}
                        {r.childSequence !== null ? ` nº ${r.childSequence}` : ''}
                        {r.imported ? <p className="text-xs text-fg-muted">importado</p> : null}
                      </Td>
                      <Td>
                        {r.url ? (
                          <a
                            href={r.url}
                            className="text-primary underline"
                            rel="noreferrer"
                            target="_blank"
                          >
                            {r.controlNumber ?? 'ver no portal'}
                          </a>
                        ) : (
                          (r.controlNumber ?? '—')
                        )}
                      </Td>
                      <Td>{PNCP_ENVIRONMENT_LABELS[r.environment]}</Td>
                      <Td>{formatDateTime(r.publishedAt)}</Td>
                      <Td>
                        <Badge tone={r.status === 'ativo' ? 'ok' : 'neutral'}>
                          {r.status === 'ativo' ? 'Publicado' : 'Excluído'}
                        </Badge>
                        {r.divergent ? <Badge tone="warn">Divergente</Badge> : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>

        {prepare ? (
          <Card>
            <CardHeader
              title="Preparar publicação"
              description="A plataforma monta o conteúdo a partir do cadastro e mostra as pendências. Nada é enviado antes da autorização."
            />
            <div className="space-y-5 p-5">
              {!contractRecord ? (
                <PrepareButton
                  label="Preparar publicação do contrato"
                  fields={{ recordType: 'contrato', contractId: c.id }}
                />
              ) : (
                <p className="text-sm">
                  Contrato publicado ({contractRecord.controlNumber}). Para corrigir dados, prepare
                  uma retificação.
                </p>
              )}
              {contractRecord ? (
                <ReasonPrepare
                  label="Preparar retificação do contrato"
                  fields={{ recordType: 'contrato', kind: 'retificar', contractId: c.id }}
                />
              ) : null}
              {contractRecord ? (
                <ItemPrepare
                  title="Termos aditivos e apostilas"
                  items={p.publishable.instruments}
                  done={(i) =>
                    published((r) => r.recordType === 'termo' && r.instrumentId === i.id)
                  }
                  fields={(i) => ({ recordType: 'termo', contractId: c.id, instrumentId: i.id })}
                />
              ) : null}
              {contractRecord ? (
                <ItemPrepare
                  title="Documentos (além do contrato assinado, que segue com o contrato)"
                  items={p.publishable.documents}
                  done={(d) => published((r) => r.contractDocumentId === d.id)}
                  fields={(d): Record<string, string> =>
                    d.instrumentId
                      ? {
                          recordType: 'documento_termo',
                          contractId: c.id,
                          instrumentId: d.instrumentId,
                          contractDocumentId: d.id,
                        }
                      : {
                          recordType: 'documento_contrato',
                          contractId: c.id,
                          contractDocumentId: d.id,
                        }
                  }
                />
              ) : null}
              {contractRecord ? (
                <ItemPrepare
                  title="Notas fiscais (instrumentos de cobrança)"
                  items={p.publishable.invoices}
                  done={(v) =>
                    published(
                      (r) => r.recordType === 'instrumento_cobranca' && r.invoiceId === v.id,
                    )
                  }
                  fields={(v) => ({
                    recordType: 'instrumento_cobranca',
                    contractId: c.id,
                    invoiceId: v.id,
                  })}
                />
              ) : null}
              {!contractRecord ? (
                <p className="text-sm text-fg-muted">
                  Termos, documentos e notas fiscais só podem ser publicados depois do contrato.
                </p>
              ) : null}
            </div>
          </Card>
        ) : null}

        {remove && contractRecord ? (
          <Card>
            <CardHeader
              title="Excluir do PNCP"
              description="Use só quando o registro foi publicado por engano. A exclusão é pública e exige justificativa."
            />
            <div className="p-5">
              <ReasonPrepare
                label="Preparar exclusão do contrato"
                fields={{ recordType: 'contrato', kind: 'excluir', contractId: c.id }}
              />
            </div>
          </Card>
        ) : null}

        <Card>
          <CardHeader title="Operações" />
          {p.operations.length === 0 ? (
            <EmptyState title="Nenhuma operação" />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {p.operations.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                  <span>
                    <Link
                      href={`/integracoes/pncp/publicacoes/${o.id}`}
                      className="text-primary underline"
                    >
                      {PNCP_OPERATION_KIND_LABELS[o.kind]} · {o.label}
                    </Link>
                    <span className="block text-xs text-fg-muted">
                      {PNCP_ENVIRONMENT_LABELS[o.environment]} · {formatDateTime(o.preparedAt)}
                    </span>
                  </span>
                  <Badge tone={OPERATION_TONE[o.status]}>
                    {PNCP_OPERATION_STATUS_LABELS[o.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function PrepareButton({ label, fields }: { label: string; fields: Record<string, string> }) {
  return (
    <ActionForm
      action={prepareOperation}
      hidden={fields}
      submitLabel={label}
      variant="secondary"
      className="flex flex-wrap items-center gap-2"
    />
  );
}

function ReasonPrepare({ label, fields }: { label: string; fields: Record<string, string> }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">{label}</summary>
      <ActionForm
        action={prepareOperation}
        hidden={fields}
        submitLabel={label}
        className="mt-3 space-y-3"
      >
        <Field label="Justificativa (vai ao PNCP)" htmlFor={`j-${fields.kind}`}>
          <input
            id={`j-${fields.kind}`}
            name="justification"
            maxLength={255}
            className={inputClass}
          />
        </Field>
      </ActionForm>
    </details>
  );
}

function ItemPrepare({
  title,
  items,
  done,
  fields,
}: {
  title: string;
  items: PncpPublishable[];
  done: (i: PncpPublishable) => boolean;
  fields: (i: PncpPublishable) => Record<string, string>;
}) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-fg-muted">Nenhum.</p>
      ) : (
        <ul className="divide-y divide-line rounded border border-line text-sm">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span>{i.label}</span>
              {done(i) ? (
                <Badge tone="ok">Publicado</Badge>
              ) : (
                <PrepareButton label="Preparar" fields={fields(i)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
