import type { ContractDetail, FinanceMeasurement, InvoiceSummary } from '@nexmind/contracts';
import { INVOICE_STATUSES } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { formatDate } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../../fiscalizacao/contract-picker';
import { createGlosa } from '../actions';
import { GlosaForm } from '../glosa-form';

export const metadata = { title: 'Propor glosa · NexContratos' };

const enc = encodeURIComponent;

export default async function NewGlosaPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string; nota?: string; medicao?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:glosa:propose')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Financeiro' },
        { label: 'Glosas', href: '/financeiro/glosas' },
        { label: 'Propor' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader
          title="Propor glosa"
          description="Escolha o contrato. Só o gestor ou fiscal designado no contrato propõe glosa."
        />
        <ContractPicker />
      </>
    );
  }
  const [contract, measurements, invoices] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${enc(p.contrato!)}`)),
    load(() =>
      api<{ items: FinanceMeasurement[] }>(
        `/v1/finance/measurements?contractId=${enc(p.contrato!)}&limit=100`,
      ),
    ),
    load(() =>
      api<{ items: InvoiceSummary[] }>(`/v1/invoices?contractId=${enc(p.contrato!)}&limit=200`),
    ),
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  const c = contract.data;
  const targets: Record<string, string> = {};
  for (const n of invoices.data?.items ?? []) {
    if (n.status === 'cancelada' || n.status === 'rejeitada') continue;
    targets[`nota:${n.id}`] =
      `Nota ${n.number}${n.series ? `/${n.series}` : ''} · ${formatMoney(n.netAmount)} · ${INVOICE_STATUSES[n.status]}`;
  }
  for (const m of measurements.data?.items ?? []) {
    targets[`medicao:${m.id}`] =
      `Medição ${m.number}/${m.year} · ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)} · ${formatMoney(m.valuedAmount)}`;
  }
  const initialTarget =
    p.nota && isUuid(p.nota)
      ? `nota:${p.nota}`
      : p.medicao && isUuid(p.medicao)
        ? `medicao:${p.medicao}`
        : '';
  return (
    <>
      {crumbs}
      <PageHeader
        title="Propor glosa"
        description={`Contrato ${c.number} · ${c.supplier.name}`}
        action={
          <Link href="/financeiro/glosas/nova" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Dados da glosa"
          description="A proposta é analisada e decidida por outra pessoa. A contratada pode contestar a glosa efetivada."
        />
        {Object.keys(targets).length === 0 ? (
          <p className="p-5 text-sm text-fg-muted">
            O contrato não tem nota fiscal nem medição atestada para glosar.
          </p>
        ) : (
          <GlosaForm
            action={createGlosa}
            contractId={c.id}
            targets={targets}
            items={Object.fromEntries(
              (c.items ?? []).map((it) => [it.id, `${it.position}. ${it.description}`]),
            )}
            initial={{ target: initialTarget }}
          />
        )}
      </Card>
    </>
  );
}
