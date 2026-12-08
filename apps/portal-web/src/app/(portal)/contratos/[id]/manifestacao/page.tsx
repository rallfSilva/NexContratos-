import type { PortalContractDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ManifestationForm } from '@/components/action-forms';
import { api, ApiError } from '@/lib/api';
import { occurrenceType } from '@/lib/format';
import { manifest } from '../../../comunicacoes/actions';

export const metadata = { title: 'Nova manifestação · Portal do Contratado' };

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export default async function ManifestationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ocorrencia?: string }>;
}) {
  const { id } = await params;
  const { ocorrencia } = await searchParams;
  if (!isUuid(id)) notFound();
  let c: PortalContractDetail;
  try {
    c = await api<PortalContractDetail>(`/v1/portal/contracts/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.problem.status === 404) notFound();
    throw error;
  }
  const occurrences = c.occurrences.map((o) => ({
    id: o.id,
    label: `Ocorrência ${o.code} · ${occurrenceType(o.type)}`,
  }));
  const initial = occurrences.some((o) => o.id === ocorrencia) ? ocorrencia : undefined;

  return (
    <div className="space-y-4">
      <Link href={`/contratos/${c.id}`} className="text-sm underline">
        Voltar ao contrato {c.number}
      </Link>
      <PageHeader
        title="Nova manifestação"
        description={`Envie um esclarecimento, justificativa ou informação ao gestor e aos fiscais do contrato ${c.number}.`}
      />
      <Card className="p-5">
        {c.profile === 'atuacao' ? (
          <ManifestationForm
            action={manifest}
            contractId={c.id}
            occurrences={occurrences}
            initialOccurrence={initial}
          />
        ) : (
          <p className="text-sm text-fg">
            O seu perfil neste contrato é de consulta. Para enviar manifestações, peça ao gestor do
            contrato o perfil de atuação.
          </p>
        )}
      </Card>
    </div>
  );
}
