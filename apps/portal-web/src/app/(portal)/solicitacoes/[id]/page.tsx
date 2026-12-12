import type { PortalRequestDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { RequestResponseForm } from '@/components/action-forms';
import { RequestBadges, SentDocumentList } from '@/components/work-items';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatDateTime, requestKind } from '@/lib/format';
import { respondRequest } from '../../pendencias/actions';

export const metadata = { title: 'Solicitação · Portal do Contratado' };

export default async function RequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let r: PortalRequestDetail;
  try {
    r = await api<PortalRequestDetail>(`/v1/portal/requests/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  return (
    <div className="space-y-6">
      <Link href="/pendencias" className="text-sm underline">
        Voltar às pendências
      </Link>
      <PageHeader
        title={`${r.code} · ${r.title}`}
        description={`${requestKind(r.kind)} · contrato ${r.contractNumber} · prazo ${formatDate(r.dueOn)}`}
        action={<RequestBadges r={r} />}
      />
      {ok === 'resposta' ? (
        <p
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
        >
          Resposta enviada ao órgão. Os arquivos ficam aguardando análise.
        </p>
      ) : null}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-heading">O que o órgão pede</h2>
        <p className="mt-2 whitespace-pre-line text-sm">{r.description}</p>
        {r.obligation ? (
          <p className="mt-2 text-sm">
            Obrigação:{' '}
            <Link href={`/obrigacoes/${r.obligation.id}`} className="underline">
              {r.obligation.code} · {r.obligation.title}
            </Link>
          </p>
        ) : null}
        {r.statusReason ? (
          <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-fg">
            Motivo do órgão: {r.statusReason}
          </p>
        ) : null}
        {r.responseText ? (
          <div className="mt-4 border-t border-line pt-4">
            <h2 className="text-sm font-semibold text-heading">Sua resposta</h2>
            <p className="text-xs text-fg-muted">
              {r.respondedAt ? formatDateTime(r.respondedAt) : ''}
            </p>
            <p className="mt-1 whitespace-pre-line text-sm">{r.responseText}</p>
          </div>
        ) : null}
      </Card>
      {r.documents.length > 0 ? (
        <Card>
          <SentDocumentList items={r.documents} empty="" />
        </Card>
      ) : null}
      {r.can.respond ? (
        <Card className="p-5">
          <h2 className="mb-3 text-lg font-semibold text-heading">Responder</h2>
          <RequestResponseForm
            action={respondRequest}
            id={r.id}
            needsFile={r.kind !== 'esclarecimento'}
          />
        </Card>
      ) : null}
    </div>
  );
}
