import type { PortalObligationDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ProofForm } from '@/components/action-forms';
import { ObligationBadges, SentDocumentList } from '@/components/work-items';
import { api, ApiError } from '@/lib/api';
import { formatDate, periodicity } from '@/lib/format';
import { sendProof } from '../../pendencias/actions';

export const metadata = { title: 'Obrigação · Portal do Contratado' };

export default async function ObligationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let o: PortalObligationDetail;
  try {
    o = await api<PortalObligationDetail>(`/v1/portal/obligations/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  return (
    <div className="space-y-6">
      <Link href={`/contratos/${o.contractId}`} className="text-sm underline">
        Voltar ao contrato {o.contractNumber}
      </Link>
      <PageHeader
        title={`${o.code} · ${o.title}`}
        description={`${periodicity(o.periodicity)} · prazo ${formatDate(o.dueOn)}`}
        action={<ObligationBadges o={o} />}
      />
      {ok === 'comprovacao' ? (
        <p
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
        >
          Comprovação enviada. A obrigação está em análise pelo órgão.
        </p>
      ) : null}
      <Card className="space-y-2 p-5 text-sm">
        <p>
          <span className="font-medium">Critério de cumprimento:</span> {o.criterion}
        </p>
        {o.evidenceRequired ? (
          <p>
            <span className="font-medium">Evidência exigida:</span> {o.evidenceRequired}
          </p>
        ) : null}
        {o.description ? <p className="whitespace-pre-line">{o.description}</p> : null}
        {o.statusReason ? (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-warn-fg">
            Motivo do órgão: {o.statusReason}
          </p>
        ) : null}
      </Card>
      {o.documents.length > 0 ? (
        <Card>
          <SentDocumentList items={o.documents} empty="" />
        </Card>
      ) : null}
      {o.can.submit ? (
        <Card className="p-5">
          <h2 className="mb-3 text-lg font-semibold text-heading">Enviar comprovação</h2>
          <ProofForm action={sendProof} id={o.id} />
        </Card>
      ) : null}
    </div>
  );
}
