import type { PortalContractDetail, PortalSentDocument } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DocumentForm } from '@/components/action-forms';
import { api, ApiError } from '@/lib/api';
import { sendDocument } from '../../../pendencias/actions';

export const metadata = { title: 'Enviar documento · Portal do Contratado' };

export default async function SendDocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ substitui?: string }>;
}) {
  const { id } = await params;
  const { substitui } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let c: PortalContractDetail;
  let sent: PortalSentDocument[];
  try {
    [c, { items: sent }] = await Promise.all([
      api<PortalContractDetail>(`/v1/portal/contracts/${id}`),
      api<{ items: PortalSentDocument[] }>(`/v1/portal/contracts/${id}/sent-documents`),
    ]);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  const replaces = sent.find((d) => d.id === substitui && d.canReplace);
  return (
    <div className="space-y-4">
      <Link href={`/contratos/${c.id}`} className="text-sm underline">
        Voltar ao contrato {c.number}
      </Link>
      <PageHeader
        title={replaces ? 'Enviar nova versão' : 'Enviar documento'}
        description={
          replaces
            ? `Nova versão de "${replaces.title}", devolvido pelo órgão${replaces.reviewReason ? `: ${replaces.reviewReason}` : '.'}`
            : `Documento para o órgão no contrato ${c.number}.`
        }
      />
      <Card className="p-5">
        {c.profile === 'atuacao' ? (
          <DocumentForm
            action={sendDocument}
            contractId={c.id}
            replaces={replaces ? { id: replaces.id, title: replaces.title } : undefined}
          />
        ) : (
          <p className="text-sm">
            O seu perfil neste contrato é de consulta. Para enviar documentos, peça ao gestor do
            contrato o perfil de atuação.
          </p>
        )}
      </Card>
    </div>
  );
}
