import {
  PR_CANCELLATION_REASONS,
  PR_DECISIONS,
  PR_DOCUMENT_KINDS,
  PR_OPINION_KINDS,
  PR_REQUEST_ACTIONS,
  PR_REQUEST_STATUSES,
  PR_REQUEST_TRACKS,
  PR_WORKFLOW_STEPS,
  type PrDocument,
  type PrRequestDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Flash } from '@/components/flash';
import { Warnings } from '@/components/finance-notes';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { PR_REQUEST_STATUS_TONE } from '@/lib/atas-ui';
import { formatDay, formatMoney, formatQuantity } from '@/lib/contracts-ui';
import { warningList } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { RequestActions, RequestDocumentDialog } from './request-actions';

export const metadata = { title: 'Pedido da ata · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Pedido registrado.',
  documento: 'Documento anexado ao pedido.',
  decidir: 'Decisão registrada.',
};

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words whitespace-pre-line text-fg">{children}</dd>
    </div>
  );
}

const q = (v: string | null) => (v === null ? '—' : formatQuantity(v));

export default async function RequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<PrRequestDetail>(`/v1/pr-requests/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const r = result.data;
  const docs = await load(() =>
    api<{ items: PrDocument[] }>(
      `/v1/price-registrations/${r.priceRegistration.id}/documents?todas=true&requestId=${r.id}`,
    ),
  );
  const today = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
  const ok = query.ok
    ? (OK[query.ok] ??
      (query.ok in PR_REQUEST_ACTIONS
        ? `${PR_REQUEST_ACTIONS[query.ok as keyof typeof PR_REQUEST_ACTIONS]}: registrado.`
        : null))
    : null;
  const isRevision = r.track === 'revisao_preco';
  const isAccession = r.track === 'adesao_recebida' || r.track === 'adesao_solicitada';

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Atas de registro de preços', href: '/atas' },
          { label: 'Pedidos', href: '/atas/pedidos' },
          { label: `${r.number}/${r.year}` },
        ]}
      />
      <PageHeader
        title={`${PR_REQUEST_TRACKS[r.track]} ${r.number}/${r.year}`}
        description={`Ata ${r.priceRegistration.number}/${r.priceRegistration.year} · ${r.priceRegistration.object}`}
        action={<RequestActions request={r} today={today} />}
      />
      <Flash message={ok} />
      <Warnings items={warningList(query.aviso)} />

      <div className="mb-5 flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={PR_REQUEST_STATUS_TONE[r.status]}>{PR_REQUEST_STATUSES[r.status]}</Badge>
        {r.currentStep ? (
          <span className="text-fg-muted" data-testid="current-step">
            Etapa: {PR_WORKFLOW_STEPS[r.currentStep]}
            {r.stepDueOn ? ` · prazo ${formatDay(r.stepDueOn)}` : ''}
            {r.overdue ? ' (atrasado)' : ''}
          </span>
        ) : null}
        {r.expiresOn ? (
          <span className="text-fg-muted">Contratar até {formatDay(r.expiresOn)}</span>
        ) : null}
        <Link href={`/atas/${r.priceRegistration.id}`} className="text-primary hover:underline">
          Abrir a ata
        </Link>
      </div>

      {r.impedimentList.length > 0 ? (
        <div
          role="status"
          className="mb-5 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-fg"
          data-testid="impediments"
        >
          <p className="font-medium">Impedimentos aparentes</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {r.impedimentList.map((i) => (
              <li key={`${i.code}-${i.itemNumber ?? ''}`}>{i.message}</li>
            ))}
          </ul>
          <p className="mt-1">Autorizar exige fundamentação da autoridade.</p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Pedido" />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <Item label="Órgão">{r.party?.name ?? r.partyName ?? '—'}</Item>
            <Item label="Data do pedido">{formatDay(r.requestedOn)}</Item>
            {r.registrationSupplier ? (
              <Item label="Fornecedor">{r.registrationSupplier.name}</Item>
            ) : null}
            {r.cancellationReason ? (
              <Item label="Hipótese">{PR_CANCELLATION_REASONS[r.cancellationReason]}</Item>
            ) : null}
            <Item label="Descrição">{r.description}</Item>
            <Item label="Justificativa">{r.justification}</Item>
            {isAccession ? (
              <>
                <Item label="Vantagem da adesão">{r.advantageJustification ?? '—'}</Item>
                <Item label="Compatibilidade com o mercado">{r.marketCompatibility ?? '—'}</Item>
                <Item label="Anuência do gerenciador">{formatDay(r.managerConsentOn)}</Item>
                <Item label="Aceite do fornecedor">{formatDay(r.supplierConsentOn)}</Item>
              </>
            ) : null}
            {r.track === 'cancelamento' ? (
              <>
                <Item label="Notificação">{formatDay(r.noticeOn)}</Item>
                <Item label="Defesa">{formatDay(r.defenseOn)}</Item>
              </>
            ) : null}
            {r.legalBasis ? <Item label="Fundamento">{r.legalBasis}</Item> : null}
            {r.rule ? <Item label="Regra aplicada">{r.rule.name}</Item> : null}
          </dl>
        </Card>
        <Card>
          <CardHeader title="Decisão" />
          <dl className="grid gap-4 p-5 text-sm">
            <Item label="Decisão">{r.decision ? PR_DECISIONS[r.decision] : 'Pendente'}</Item>
            {r.decidedAt ? <Item label="Em">{formatDateTime(r.decidedAt)}</Item> : null}
            {r.decisionBasis ? <Item label="Fundamentação">{r.decisionBasis}</Item> : null}
            {r.overrideReason ? (
              <Item label="Fundamentação dos impedimentos">{r.overrideReason}</Item>
            ) : null}
            {r.statusReason ? <Item label="Motivo">{r.statusReason}</Item> : null}
          </dl>
          {r.workflow.length ? (
            <div className="border-t border-line p-5 text-sm">
              <p className="mb-2 font-medium text-fg">Fluxo</p>
              <ol className="list-decimal space-y-0.5 pl-5 text-fg-muted">
                {r.workflow.map((w) => (
                  <li
                    key={w.stepCode}
                    className={w.stepCode === r.currentStep ? 'font-medium text-fg' : ''}
                  >
                    {PR_WORKFLOW_STEPS[w.stepCode]}
                    {w.required ? '' : ' (opcional)'}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Itens do pedido" />
        <div className="overflow-x-auto">
          <Table data-testid="request-lines">
            <caption className="sr-only">Itens do pedido</caption>
            <thead>
              <tr>
                <Th>Item</Th>
                {r.track === 'remanejamento' ? (
                  <>
                    <Th>Quem cede</Th>
                    <Th>Quem recebe</Th>
                  </>
                ) : null}
                {isRevision ? (
                  <>
                    <Th className="text-right">Preço atual</Th>
                    <Th className="text-right">Pedido</Th>
                    <Th className="text-right">Mercado</Th>
                    <Th className="text-right">Aprovado</Th>
                  </>
                ) : (
                  <>
                    <Th className="text-right">Pedida</Th>
                    <Th className="text-right">Autorizada</Th>
                    {isAccession ? <Th className="text-right">Reserva aberta</Th> : null}
                    {isAccession ? <Th className="text-right">Limite por órgão</Th> : null}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.id}>
                  <Td>
                    {l.item.number}. {l.item.description}
                    <p className="text-xs text-fg-subtle">{l.item.unit}</p>
                  </Td>
                  {r.track === 'remanejamento' ? (
                    <>
                      <Td>
                        {l.fromParty?.name ?? '—'}
                        {l.fromPartyConsentOn ? (
                          <p className="text-xs text-fg-subtle">
                            concordou em {formatDay(l.fromPartyConsentOn)}
                          </p>
                        ) : null}
                      </Td>
                      <Td>{l.toParty?.name ?? '—'}</Td>
                    </>
                  ) : null}
                  {isRevision ? (
                    <>
                      <Td className="text-right tabular-nums">{formatMoney(l.currentUnitPrice)}</Td>
                      <Td className="text-right tabular-nums">
                        {formatMoney(l.requestedUnitPrice)}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {l.marketUnitPrice ? formatMoney(l.marketUnitPrice) : '—'}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {l.approvedUnitPrice ? formatMoney(l.approvedUnitPrice) : '—'}
                      </Td>
                    </>
                  ) : (
                    <>
                      <Td className="text-right tabular-nums">{q(l.requestedQuantity)}</Td>
                      <Td className="text-right tabular-nums">{q(l.approvedQuantity)}</Td>
                      {isAccession ? (
                        <Td className="text-right tabular-nums">{q(l.openReserve)}</Td>
                      ) : null}
                      {isAccession ? (
                        <Td className="text-right tabular-nums">
                          {l.limits.perAgencyLimit ? q(l.limits.perAgencyLimit) : 'sem limite'}
                        </Td>
                      ) : null}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Tramitação" description="Despachos, manifestações e decisões." />
          {r.steps.length === 0 ? (
            <EmptyState title="Sem registros" />
          ) : (
            <ol className="space-y-3 p-5 text-sm" data-testid="request-steps">
              {r.steps.map((s) => (
                <li key={s.id}>
                  <p className="font-medium text-fg">
                    {PR_REQUEST_ACTIONS[s.action as keyof typeof PR_REQUEST_ACTIONS] ?? s.action}
                    {s.opinionKind ? ` · ${PR_OPINION_KINDS[s.opinionKind]}` : ''}
                    {s.stepCode ? ` · ${PR_WORKFLOW_STEPS[s.stepCode]}` : ''}
                  </p>
                  <p className="whitespace-pre-line text-fg">{s.text}</p>
                  <p className="text-xs text-fg-muted">
                    {formatDateTime(s.createdAt)} · {s.actor ?? 'sistema'}
                    {s.toStatus && s.toStatus !== s.fromStatus
                      ? ` · ${PR_REQUEST_STATUSES[s.toStatus]}`
                      : ''}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card>
          <CardHeader
            title="Documentos do pedido"
            {...(can(me, 'contracts:document:manage')
              ? {
                  action: (
                    <RequestDocumentDialog
                      requestId={r.id}
                      priceRegistrationId={r.priceRegistration.id}
                    />
                  ),
                }
              : {})}
          />
          {docs.error ? (
            <Problem error={docs.error} />
          ) : docs.data.items.length === 0 ? (
            <EmptyState title="Nenhum documento" />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {docs.data.items.map((d) => (
                <li key={d.id} className="p-4">
                  <a
                    href={`/atas/documentos/${d.id}/arquivo`}
                    className="font-medium text-primary hover:underline"
                  >
                    {d.title}
                  </a>
                  <p className="text-xs text-fg-subtle">
                    {PR_DOCUMENT_KINDS[d.kind]} · {formatDateTime(d.createdAt)}
                    {d.status !== 'current'
                      ? ` · ${d.status === 'cancelled' ? 'cancelado' : 'substituído'}`
                      : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
