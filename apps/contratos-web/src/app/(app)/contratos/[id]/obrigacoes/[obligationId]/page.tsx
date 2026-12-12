import {
  OBLIGATION_PERIODICITY,
  OBLIGATION_STATUS,
  type ObligationDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DetailItem } from '@/components/detail-item';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { OBLIGATION_TONE } from '@/lib/portal-ui';
import { ContractorDocsList } from '../../contractor-docs-list';
import { HistoryList } from '../../history-list';

export const metadata = { title: 'Obrigação do contrato' };

export default async function ObligationPage({
  params,
}: {
  params: Promise<{ id: string; obligationId: string }>;
}) {
  const { id, obligationId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(obligationId)) notFound();
  const res = await load(() => api<ObligationDetail>(`/v1/obligations/${obligationId}`));
  if (res.error?.problem.status === 404) notFound();
  if (res.error) return <Problem error={res.error} />;
  const o = res.data;
  if (o.contractId !== id) notFound();
  return (
    <div className="space-y-6">
      <Link href={`/contratos/${id}?aba=obrigacoes`} className="text-sm underline">
        Voltar às obrigações do contrato {o.contractNumber}
      </Link>
      <PageHeader
        title={`${o.code} · ${o.title}`}
        description={o.criterion}
        action={<Badge tone={OBLIGATION_TONE[o.status]}>{OBLIGATION_STATUS[o.status]}</Badge>}
      />
      <Card className="p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailItem label="Periodicidade" value={OBLIGATION_PERIODICITY[o.periodicity]} />
          <DetailItem
            label="Prazo"
            value={`${formatDay(o.dueOn)}${o.overdue ? ' (vencido)' : ''}`}
          />
          <DetailItem label="Item" value={o.contractItem?.label ?? '—'} />
          <DetailItem label="Etapa" value={o.stage ?? '—'} />
          <DetailItem label="Evidência exigida" value={o.evidenceRequired ?? '—'} />
          <DetailItem
            label="Decisão"
            value={
              o.validatedAt
                ? `${o.validatedBy ?? '—'}, ${formatDay(o.validatedAt.slice(0, 10))}`
                : '—'
            }
          />
        </dl>
        {o.description ? <p className="mt-4 whitespace-pre-line text-sm">{o.description}</p> : null}
      </Card>
      <Card>
        <CardHeader
          title="Comprovações enviadas pela contratada"
          description="Enviar não é cumprir: a decisão é registrada pelo servidor."
        />
        <ContractorDocsList
          contractId={id}
          documents={o.documents}
          canReview={false}
          empty="Nenhuma comprovação enviada."
        />
      </Card>
      <HistoryList events={o.events} labels={OBLIGATION_STATUS} />
    </div>
  );
}
