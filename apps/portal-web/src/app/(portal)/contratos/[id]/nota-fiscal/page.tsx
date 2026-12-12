import type { PortalContractDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { InvoiceForm } from '@/components/action-forms';
import { api, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { sendInvoice } from '../../../pendencias/actions';

export const metadata = { title: 'Enviar nota fiscal · Portal do Contratado' };

export default async function SendInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ medicao?: string }>;
}) {
  const { id } = await params;
  const { medicao } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let c: PortalContractDetail;
  try {
    c = await api<PortalContractDetail>(`/v1/portal/contracts/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  const measurements = c.measurements.map((m) => ({
    id: m.id,
    label: `Medição ${m.code} · ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}`,
  }));
  return (
    <div className="space-y-4">
      <Link href={`/contratos/${c.id}#notas-fiscais`} className="text-sm underline">
        Voltar ao contrato {c.number}
      </Link>
      <PageHeader
        title="Enviar nota fiscal"
        description={`Nota fiscal da empresa para o contrato ${c.number}.`}
      />
      <Card className="p-5">
        {c.profile === 'atuacao' ? (
          <InvoiceForm
            action={sendInvoice}
            contractId={c.id}
            measurements={measurements}
            measurementId={measurements.some((m) => m.id === medicao) ? medicao : undefined}
          />
        ) : (
          <p className="text-sm">
            O seu perfil neste contrato é de consulta. Para enviar notas fiscais, peça ao gestor do
            contrato o perfil de atuação.
          </p>
        )}
      </Card>
    </div>
  );
}
