import { type ContractorRequestDetail, REQUEST_KINDS, REQUEST_STATUS } from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DetailItem } from '@/components/detail-item';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { REQUEST_TONE, requestDecisions } from '@/lib/portal-ui';
import { ContractorDocsList } from '../../contractor-docs-list';
import { HistoryList } from '../../history-list';
import { RequestDecisionDialog } from '../../work-forms';

export const metadata = { title: 'Solicitação à contratada' };

export default async function RequestPage({
  params,
}: {
  params: Promise<{ id: string; requestId: string }>;
}) {
  const { id, requestId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) notFound();
  const res = await load(() =>
    api<ContractorRequestDetail>(`/v1/contractor-requests/${requestId}`),
  );
  if (res.error?.problem.status === 404) notFound();
  if (res.error) return <Problem error={res.error} />;
  const r = res.data;
  if (r.contractId !== id) notFound();
  const decisions = requestDecisions(r.status);
  return (
    <div className="space-y-6">
      <Link href={`/contratos/${id}?aba=portal`} className="text-sm underline">
        Voltar ao portal do contrato {r.contractNumber}
      </Link>
      <PageHeader
        title={`${r.code} · ${r.title}`}
        description={REQUEST_KINDS[r.kind]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS[r.status]}</Badge>
            {r.can.decide && decisions.length ? (
              <RequestDecisionDialog
                contractId={id}
                id={r.id}
                code={r.code}
                decisions={decisions}
              />
            ) : null}
          </div>
        }
      />
      <Card className="p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailItem
            label="Prazo"
            value={`${formatDay(r.dueOn)}${r.overdue ? ' (vencido)' : ''}`}
          />
          <DetailItem
            label="Pedida por"
            value={`${r.createdBy ?? '—'}, ${formatDateTime(r.createdAt)}`}
          />
          <DetailItem
            label="Obrigação"
            value={r.obligation ? `${r.obligation.code} · ${r.obligation.title}` : '—'}
          />
          <DetailItem
            label="Resposta"
            value={
              r.respondedAt ? `${r.respondedBy ?? '—'}, ${formatDateTime(r.respondedAt)}` : '—'
            }
          />
        </dl>
        <p className="mt-4 whitespace-pre-line text-sm">{r.description}</p>
        {r.responseText ? (
          <div className="mt-4 border-t border-line pt-4">
            <h2 className="text-sm font-semibold text-heading">Resposta da contratada</h2>
            <p className="mt-1 whitespace-pre-line text-sm">{r.responseText}</p>
          </div>
        ) : null}
      </Card>
      <Card>
        <CardHeader title="Documentos enviados" />
        <ContractorDocsList
          contractId={id}
          documents={r.documents}
          canReview={r.can.review}
          empty="Nada enviado ainda."
        />
      </Card>
      <HistoryList events={r.events} labels={REQUEST_STATUS} />
    </div>
  );
}
