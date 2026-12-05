import type {
  ExternalAgency,
  Organization,
  PrAccessionLimit,
  PriceRegistrationDetail,
} from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { notFound } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatQuantity } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { RequestForm, type Track } from './request-form';

export const metadata = { title: 'Novo pedido da ata · NexContratos' };

const TITLES: Record<Track, { title: string; description: string }> = {
  adesao: {
    title: 'Pedido de adesão',
    description:
      'Adesão de órgão não participante (art. 86 da Lei 14.133/2021): vantagem, preço compatível com o mercado e aceites do gerenciador e do fornecedor.',
  },
  remanejamento: {
    title: 'Remanejamento de quantidades',
    description:
      'Entre gerenciador e participantes, com a concordância de quem cede (Decreto 11.462/2023, art. 30).',
  },
  revisao: {
    title: 'Revisão de preço',
    description:
      'Redução quando o preço fica acima do mercado, ou aumento por fato superveniente, com planilha de custos (arts. 25 a 27).',
  },
  cancelamento: {
    title: 'Cancelamento do registro do fornecedor',
    description: 'Com notificação e defesa do fornecedor antes da decisão (arts. 28 e 29).',
  },
};

export default async function NewRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tipo?: string }>;
}) {
  const [{ id }, { tipo }] = await Promise.all([params, searchParams]);
  const track: Track = tipo && tipo in TITLES ? (tipo as Track) : 'adesao';
  const me = await getMe();
  if (!can(me, 'contracts:pr_request:create')) return <Denied />;
  const result = await load(() =>
    api<PriceRegistrationDetail>(`/v1/price-registrations/${encodeURIComponent(id)}`),
  );
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const pr = result.data;

  const receives = track === 'adesao' && pr.role === 'gerenciador';
  const [limits, orgs, agencies] = await Promise.all([
    track === 'adesao'
      ? load(() =>
          api<{ items: PrAccessionLimit[] }>(`/v1/price-registrations/${pr.id}/accession-limits`),
        )
      : Promise.resolve(null),
    receives
      ? load(() => api<{ items: Organization[] }>('/v1/organizations'))
      : Promise.resolve(null),
    receives
      ? load(() => api<{ items: ExternalAgency[] }>('/v1/external-agencies?active=true'))
      : Promise.resolve(null),
  ]);
  const limitOf = new Map(
    (limits?.data?.items ?? []).map((l) => [
      l.itemId,
      l.totalAvailable === null ? null : formatQuantity(l.totalAvailable),
    ]),
  );
  const adherents = receives
    ? [
        ...(agencies?.data?.items ?? []).map((a) => ({
          value: `ext:${a.id}`,
          label: `${a.name} (externo)`,
        })),
        ...(orgs?.data?.items ?? [])
          .filter((o) => o.status === 'active' && o.id !== pr.organization.id)
          .map((o) => ({ value: `org:${o.id}`, label: o.name })),
      ]
    : [];
  const today = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Atas de registro de preços', href: '/atas' },
          { label: `Ata ${pr.number}`, href: `/atas/${pr.id}` },
          { label: TITLES[track].title },
        ]}
      />
      <PageHeader
        title={`${TITLES[track].title}: ata ${pr.number}`}
        description={TITLES[track].description}
      />
      <Card className="p-5">
        <RequestForm
          track={track}
          priceRegistrationId={pr.id}
          items={pr.items
            .filter((i) => i.status !== 'cancelado')
            .map((i) => ({
              id: i.id,
              number: i.number,
              description: i.description,
              unit: i.unit,
              supplierId: i.registrationSupplierId,
              unitPrice: i.unitPrice,
              limit: limitOf.get(i.id) ?? null,
            }))}
          parties={pr.parties
            .filter((p) => p.active && p.kind !== 'nao_participante')
            .map((p) => ({ id: p.id, name: p.name }))}
          suppliers={pr.suppliers
            .filter((s) => s.position === 'titular')
            .map((s) => ({ id: s.id, name: s.name }))}
          adherents={adherents}
          today={today}
        />
      </Card>
    </>
  );
}
