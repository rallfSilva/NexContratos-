import {
  PORTAL_PROFILE_LABELS,
  type PortalCommunication,
  type PortalContractDetail,
  type PortalInvoiceSubmission,
  type PortalObligation,
  type PortalRequest,
  type PortalSentDocument,
} from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CommunicationBadges } from '@/components/communication-badges';
import {
  InvoiceList,
  ObligationList,
  RequestList,
  SentDocumentList,
} from '@/components/work-items';
import { api, ApiError } from '@/lib/api';
import {
  communicationKind,
  contractStatus,
  documentKind,
  formatDate,
  formatDateTime,
  formatMoney,
  instrumentKind,
  measurementStatus,
  occurrenceStatus,
  occurrenceType,
} from '@/lib/format';

export const metadata = { title: 'Contrato · Portal do Contratado' };

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

const OK: Record<string, string> = {
  documento: 'Documento enviado. Ele fica aguardando análise do órgão.',
  nota: 'Nota fiscal enviada. O órgão registra a nota no financeiro depois de conferir.',
};

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

function Section({
  id,
  title,
  empty,
  count,
  children,
}: {
  id: string;
  title: string;
  empty: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold text-heading">
        {title}
      </h2>
      <Card>{count === 0 ? <EmptyState title={empty} /> : children}</Card>
    </section>
  );
}

export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!isUuid(id)) notFound();
  let c: PortalContractDetail;
  try {
    c = await api<PortalContractDetail>(`/v1/portal/contracts/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  const [
    { items: communications },
    { items: requests },
    { items: obligations },
    { items: sent },
    { items: invoices },
  ] = await Promise.all([
    api<{ items: PortalCommunication[] }>(`/v1/portal/communications?contractId=${c.id}`),
    api<{ items: PortalRequest[] }>(`/v1/portal/requests?contractId=${c.id}`),
    api<{ items: PortalObligation[] }>(`/v1/portal/obligations?contractId=${c.id}`),
    api<{ items: PortalSentDocument[] }>(`/v1/portal/contracts/${c.id}/sent-documents`),
    api<{ items: PortalInvoiceSubmission[] }>(`/v1/portal/contracts/${c.id}/invoices`),
  ]);
  const canAct = c.profile === 'atuacao';

  return (
    <div className="space-y-8">
      <div>
        <Link href="/contratos" className="text-sm underline">
          Voltar aos contratos
        </Link>
        <PageHeader
          title={`Contrato ${c.number}`}
          description={c.object}
          action={
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>
                {contractStatus(c.status)}
              </Badge>
              {canAct ? (
                <Link
                  href={`/contratos/${c.id}/enviar-documento`}
                  className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-hover"
                >
                  Enviar documento
                </Link>
              ) : null}
              {canAct ? (
                <Link
                  href={`/contratos/${c.id}/manifestacao`}
                  className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-fg hover:opacity-90"
                >
                  Nova manifestação
                </Link>
              ) : null}
            </div>
          }
        />
        <Card className="p-5">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Item label="Órgão">{c.tenantName}</Item>
            <Item label="Entidade contratante">{c.organizationName}</Item>
            <Item label="Contratada">{c.supplierName}</Item>
            <Item label="Processo">{c.processNumber ?? '—'}</Item>
            <Item label="Vigência">
              {formatDate(c.startsOn)} a {formatDate(c.endsOn)}
            </Item>
            <Item label="Seu perfil">
              {PORTAL_PROFILE_LABELS[c.profile]}
              {c.grantValidUntil ? ` (até ${formatDate(c.grantValidUntil)})` : ''}
            </Item>
            {c.globalValue !== undefined ? (
              <Item label="Valor global">{formatMoney(c.globalValue)}</Item>
            ) : null}
            {c.managingUnit !== undefined ? (
              <Item label="Unidade gestora">{c.managingUnit ?? '—'}</Item>
            ) : null}
            {c.manager !== undefined ? (
              <Item label="Gestor do contrato">{c.manager ?? 'Não designado'}</Item>
            ) : null}
            {c.inspectors !== undefined ? (
              <Item label="Fiscais">
                {c.inspectors.length ? c.inspectors.join(', ') : 'Não designados'}
              </Item>
            ) : null}
          </dl>
        </Card>
        <p className="mt-3 text-xs text-fg-muted">
          Aqui aparece só o que o órgão disponibilizou para a contratada. A disponibilização no
          portal não substitui intimação ou notificação formal quando o procedimento exigir outro
          meio.
        </p>
      </div>

      {ok && OK[ok] ? (
        <p
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
        >
          {OK[ok]}
        </p>
      ) : null}

      <section aria-labelledby="solicitacoes" className="space-y-3">
        <h2 id="solicitacoes" className="text-lg font-semibold text-heading">
          Solicitações do órgão
        </h2>
        <Card>
          <RequestList items={requests} empty="Nenhuma solicitação neste contrato." />
        </Card>
      </section>

      <section aria-labelledby="obrigacoes" className="space-y-3">
        <h2 id="obrigacoes" className="text-lg font-semibold text-heading">
          Obrigações
        </h2>
        <Card>
          <ObligationList items={obligations} empty="Nenhuma obrigação cadastrada pelo órgão." />
        </Card>
      </section>

      <section aria-labelledby="documentos-enviados" className="space-y-3">
        <h2 id="documentos-enviados" className="text-lg font-semibold text-heading">
          Documentos enviados pela empresa
        </h2>
        <Card>
          <SentDocumentList items={sent} empty="A empresa ainda não enviou documentos." />
        </Card>
      </section>

      <section aria-labelledby="notas-fiscais" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="notas-fiscais" className="text-lg font-semibold text-heading">
            Notas fiscais enviadas
          </h2>
          {canAct ? (
            <Link
              href={`/contratos/${c.id}/nota-fiscal`}
              className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-hover"
            >
              Enviar nota fiscal
            </Link>
          ) : null}
        </div>
        <Card>
          <InvoiceList items={invoices} empty="A empresa ainda não enviou notas fiscais." />
        </Card>
      </section>

      <Section
        id="comunicacoes"
        title="Comunicações"
        empty="Nenhuma comunicação pelo portal neste contrato."
        count={communications.length}
      >
        <ul className="divide-y divide-line">
          {communications.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm"
            >
              <p>
                <Link href={`/comunicacoes/${m.id}`} className="font-medium underline">
                  {m.code} · {m.subject}
                </Link>
                <span className="block text-xs text-fg-muted">
                  {communicationKind(m.kind, m.origin)}
                  {m.sentAt ? ` · ${formatDateTime(m.sentAt)}` : ''}
                  {m.responseDueOn ? ` · prazo ${formatDate(m.responseDueOn)}` : ''}
                </span>
              </p>
              <CommunicationBadges c={m} />
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="alteracoes"
        title="Alterações formalizadas"
        empty="Nenhuma alteração disponibilizada."
        count={c.instruments.length}
      >
        <ul className="divide-y divide-line">
          {c.instruments.map((i) => (
            <li key={i.id} className="p-4 text-sm">
              <p className="font-medium text-heading">
                {instrumentKind(i.kind)}
                {i.number ? ` nº ${i.number}` : ''}
              </p>
              {i.summary ? <p className="mt-1 text-fg-muted">{i.summary}</p> : null}
              <p className="mt-1 text-xs text-fg-subtle">
                Assinado em {formatDate(i.signedOn)} · efeitos a partir de{' '}
                {formatDate(i.effectsStartOn)}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="documentos"
        title="Documentos"
        empty="Nenhum documento disponibilizado."
        count={c.documents.length}
      >
        <div className="overflow-x-auto">
          <Table>
            <thead>
              <tr>
                <Th>Documento</Th>
                <Th>Tipo</Th>
                <Th>Data</Th>
                <Th>Disponibilizado em</Th>
                <Th>
                  <span className="sr-only">Baixar</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {c.documents.map((d) => (
                <tr key={d.id}>
                  <Td>
                    {d.title}
                    {d.version > 1 ? (
                      <span className="text-xs text-fg-muted"> (versão {d.version})</span>
                    ) : null}
                    {!d.current ? (
                      <span className="block text-xs text-fg-muted">
                        Substituído por versão mais nova
                      </span>
                    ) : null}
                  </Td>
                  <Td>{documentKind(d.kind)}</Td>
                  <Td className="whitespace-nowrap">{formatDate(d.documentDate)}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(d.sharedAt)}</Td>
                  <Td>
                    <a
                      href={`/contratos/${c.id}/documentos/${d.id}`}
                      className="font-medium underline"
                    >
                      Baixar
                    </a>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Section>

      <Section
        id="ocorrencias"
        title="Ocorrências"
        empty="Nenhuma ocorrência disponibilizada."
        count={c.occurrences.length}
      >
        <ul className="divide-y divide-line">
          {c.occurrences.map((o) => (
            <li key={o.id} className="p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-heading">
                  Ocorrência {o.code} · {occurrenceType(o.type)}
                </p>
                <Badge tone="info">{occurrenceStatus(o.status)}</Badge>
              </div>
              <p className="mt-1 whitespace-pre-line text-fg-muted">{o.description}</p>
              <p className="mt-1 text-xs text-fg-subtle">
                Identificada em {formatDate(o.identifiedOn)}
                {o.dueOn ? ` · prazo ${formatDate(o.dueOn)}` : ''}
              </p>
              {canAct ? (
                <Link
                  href={`/contratos/${c.id}/manifestacao?ocorrencia=${o.id}`}
                  className="mt-2 inline-block text-xs font-medium underline"
                >
                  Manifestar-se sobre esta ocorrência
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="medicoes"
        title="Medições"
        empty="Nenhuma medição disponibilizada."
        count={c.measurements.length}
      >
        <ul className="divide-y divide-line">
          {c.measurements.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm"
            >
              <div>
                <Link href={`/medicoes/${m.id}`} className="font-medium underline">
                  Medição {m.code}
                </Link>{' '}
                <span className="text-fg-muted">
                  · {formatDate(m.periodStart)} a {formatDate(m.periodEnd)}
                </span>
                {m.returnReason ? (
                  <p className="mt-1 text-xs text-fg">Motivo da devolução: {m.returnReason}</p>
                ) : null}
              </div>
              <Badge tone="info">{measurementStatus(m.status)}</Badge>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
