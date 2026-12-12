import type { PortalMeasurementDetail } from '@nexmind/contracts';
import { Badge, Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MeasurementDocsForm } from '@/components/action-forms';
import { InvoiceList, SentDocumentList } from '@/components/work-items';
import { api, ApiError } from '@/lib/api';
import { formatDate, measurementStatus } from '@/lib/format';
import { sendMeasurementDocuments } from '../../pendencias/actions';

export const metadata = { title: 'Medição · Portal do Contratado' };

const OK: Record<string, string> = {
  documentos: 'Documentos enviados. Eles ficam aguardando análise do órgão.',
  nota: 'Nota fiscal enviada. O órgão registra a nota no financeiro depois de conferir.',
};

export default async function MeasurementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let m: PortalMeasurementDetail;
  try {
    m = await api<PortalMeasurementDetail>(`/v1/portal/measurements/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  return (
    <div className="space-y-6">
      <Link href={`/contratos/${m.contractId}#medicoes`} className="text-sm underline">
        Voltar ao contrato {m.contractNumber}
      </Link>
      <PageHeader
        title={`Medição ${m.code}`}
        description={`Período de ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}.`}
        action={<Badge tone="info">{measurementStatus(m.status)}</Badge>}
      />
      {ok && OK[ok] ? (
        <p
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
        >
          {OK[ok]}
        </p>
      ) : null}
      {m.returnReason ? (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-heading">Motivo da devolução</h2>
          <p className="mt-1 whitespace-pre-line text-sm text-fg">{m.returnReason}</p>
        </Card>
      ) : null}

      <section aria-labelledby="docs-medicao" className="space-y-3">
        <h2 id="docs-medicao" className="text-lg font-semibold text-heading">
          Documentos da medição
        </h2>
        <Card>
          <SentDocumentList items={m.documents} empty="A empresa ainda não enviou documentos." />
        </Card>
        {m.can.send ? (
          <Card className="p-5">
            <MeasurementDocsForm action={sendMeasurementDocuments} id={m.id} />
          </Card>
        ) : null}
      </section>

      <section aria-labelledby="notas-medicao" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="notas-medicao" className="text-lg font-semibold text-heading">
            Notas fiscais desta medição
          </h2>
          {m.can.send ? (
            <Link
              href={`/contratos/${m.contractId}/nota-fiscal?medicao=${m.id}`}
              className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-hover"
            >
              Enviar nota fiscal
            </Link>
          ) : null}
        </div>
        <Card>
          <InvoiceList items={m.invoices} empty="Nenhuma nota enviada para esta medição." />
        </Card>
      </section>
      {!m.can.send ? (
        <p className="text-sm text-fg-muted">
          O seu perfil neste contrato é de consulta. Para enviar documentos e notas, peça ao gestor
          do contrato o perfil de atuação.
        </p>
      ) : null}
    </div>
  );
}
