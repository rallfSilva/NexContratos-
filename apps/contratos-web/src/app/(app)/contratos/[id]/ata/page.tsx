import {
  type ContractDetail,
  type ContractPriceRegistrationLink,
  PR_STATUSES,
  type PriceRegistrationDetail,
  type PriceRegistrationListResult,
  type PrRequestListResult,
} from '@nexmind/contracts';
import { Card, CardHeader, Field, inputClass, PageHeader, buttonClass } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { Warnings } from '@/components/finance-notes';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { warningList } from '@/lib/finance-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { LinkForm } from './link-form';

export const metadata = { title: 'Ata do contrato · NexContratos' };

const OK: Record<string, string> = {
  ligado: 'Contrato ligado à ata. O saldo é consumido na aprovação do contrato.',
  desligado: 'Vínculo com a ata desfeito.',
};

export default async function ContractRegistrationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ata?: string; ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:read')) return <Denied />;
  const [contract, link] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`)),
    load(() =>
      api<ContractPriceRegistrationLink>(
        `/v1/contracts/${encodeURIComponent(id)}/price-registration`,
      ),
    ),
  ]);
  if (contract.error?.problem.status === 404 || contract.error?.problem.status === 400) notFound();
  if (contract.error) return <Problem error={contract.error} />;
  if (link.error) return <Problem error={link.error} />;
  const c = contract.data;
  const current = link.data;
  const editable = c.status === 'draft' && c.can.edit;
  const ataId =
    query.ata && /^[0-9a-f-]{36}$/i.test(query.ata)
      ? query.ata
      : (current.priceRegistration?.id ?? '');

  const [atas, ata, accessions] = await Promise.all([
    editable
      ? load(() =>
          api<PriceRegistrationListResult>(
            `/v1/price-registrations?status=vigente&supplierId=${c.supplier.id}&pageSize=200`,
          ),
        )
      : Promise.resolve(null),
    ataId
      ? load(() => api<PriceRegistrationDetail>(`/v1/price-registrations/${ataId}`))
      : Promise.resolve(null),
    ataId
      ? load(() =>
          api<PrRequestListResult>(
            `/v1/pr-requests?priceRegistrationId=${ataId}&group=autorizadas&pageSize=200`,
          ),
        )
      : Promise.resolve(null),
  ]);
  const accessionOptions = (accessions?.data?.items ?? []).filter(
    (r) => r.track === 'adesao_recebida' || r.track === 'adesao_solicitada',
  );
  if (current.requestId && !accessionOptions.some((r) => r.id === current.requestId)) {
    const r = await load(() =>
      api<PrRequestListResult>(`/v1/pr-requests?priceRegistrationId=${ataId}&pageSize=200`),
    );
    const found = r.data?.items.find((x) => x.id === current.requestId);
    if (found) accessionOptions.push(found);
  }

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Contratos', href: '/contratos' },
          { label: `Contrato ${c.number}`, href: `/contratos/${c.id}` },
          { label: 'Ata de registro de preços' },
        ]}
      />
      <PageHeader
        title={`Ata de registro de preços do contrato ${c.number}`}
        description="Contratação decorrente: liga o contrato à ata, à adesão autorizada e aos itens registrados. O saldo da ata é consumido quando o contrato é aprovado."
      />
      <Flash message={query.ok ? (OK[query.ok] ?? null) : null} />
      <Warnings items={warningList(query.aviso)} />

      <Card className="mb-6">
        <CardHeader title="Vínculo atual" />
        <div className="p-5 text-sm" data-testid="contract-ata-link">
          {current.priceRegistration ? (
            <p>
              Ligado à{' '}
              <Link
                href={`/atas/${current.priceRegistration.id}`}
                className="font-medium text-primary hover:underline"
              >
                ata {current.priceRegistration.number}/{current.priceRegistration.year}
              </Link>{' '}
              ({PR_STATUSES[current.priceRegistration.status]}), com {current.items.length} item(ns)
              ligado(s)
              {current.requestId ? (
                <>
                  {' '}
                  pela{' '}
                  <Link
                    href={`/atas/pedidos/${current.requestId}`}
                    className="text-primary hover:underline"
                  >
                    adesão autorizada
                  </Link>
                </>
              ) : null}
              .
            </p>
          ) : (
            <p className="text-fg-muted">O contrato não está ligado a nenhuma ata.</p>
          )}
          {!editable ? (
            <p className="mt-2 text-fg-muted">
              O vínculo só muda enquanto o contrato está em rascunho.
            </p>
          ) : null}
        </div>
      </Card>

      {editable ? (
        <Card>
          <CardHeader
            title="Ligar à ata"
            description={`Atas vigentes em que ${c.supplier.name} é fornecedor registrado.`}
          />
          <form method="get" className="flex flex-wrap items-end gap-3 border-b border-line p-5">
            <Field label="Ata" htmlFor="ata">
              <select id="ata" name="ata" defaultValue={ataId} className={inputClass}>
                <option value="">Selecione</option>
                {(atas?.data?.items ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    Ata {a.number}/{a.year} · {a.managerName}
                  </option>
                ))}
              </select>
            </Field>
            <button type="submit" className={buttonClass('secondary')}>
              Escolher ata
            </button>
          </form>
          {ata?.error ? <Problem error={ata.error} /> : null}
          {ata?.data ? (
            <LinkForm
              contractId={c.id}
              ata={{ id: ata.data.id, number: ata.data.number }}
              contractItems={c.items.map((i) => ({
                id: i.id,
                label: `${i.position}. ${i.description} (${i.quantity} ${i.unit})`,
              }))}
              ataItems={ata.data.items
                .filter((i) => i.status === 'ativo')
                .map((i) => ({ id: i.id, label: `${i.number}. ${i.description} (${i.unit})` }))}
              accessions={accessionOptions.map((r) => ({
                id: r.id,
                label: `Adesão ${r.number}/${r.year}${r.partyName ? ` · ${r.partyName}` : ''}`,
              }))}
              current={current.priceRegistration?.id === ata.data.id ? current : null}
            />
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
