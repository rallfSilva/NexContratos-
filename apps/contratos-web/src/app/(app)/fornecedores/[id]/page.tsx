import { PERSON_TYPES, SUPPLIER_STATUS, type SupplierDetail } from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { notFound } from 'next/navigation';
import { ContractTable } from '@/components/contract-table';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { updateSupplier } from '../actions';
import { SupplierForm } from '../supplier-form';

export const metadata = { title: 'Fornecedor · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Fornecedor cadastrado.',
  salvo: 'Alterações salvas.',
};

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<SupplierDetail>(`/v1/suppliers/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const s = result.data;

  return (
    <>
      <PageHeader title={s.name} description={s.tradeName ?? PERSON_TYPES[s.personType]} />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Dados" />
          <dl className="grid gap-3 p-5 text-sm">
            <Item label="Documento" value={<span className="tabular-nums">{s.document}</span>} />
            <Item
              label="Situação"
              value={
                <Badge tone={s.status === 'active' ? 'ok' : 'neutral'}>
                  {SUPPLIER_STATUS[s.status]}
                </Badge>
              }
            />
            <Item label="E-mail" value={s.email ?? '—'} />
            <Item label="Telefone" value={s.phone ?? '—'} />
            <Item label="Município" value={s.city ? `${s.city}${s.uf ? `/${s.uf}` : ''}` : '—'} />
            {s.notes ? <Item label="Observações" value={s.notes} /> : null}
          </dl>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Contratos"
            description="Contratos deste fornecedor que o seu perfil pode ver."
          />
          {s.contracts.length === 0 ? (
            <EmptyState title="Nenhum contrato visível" />
          ) : (
            <ContractTable
              items={s.contracts}
              caption="Contratos do fornecedor"
              showSupplier={false}
            />
          )}
        </Card>
      </div>

      {can(me, 'contracts:supplier:update') ? (
        <Card className="mt-6">
          <CardHeader
            title="Editar fornecedor"
            description="O documento não muda depois do cadastro."
          />
          <div className="p-5">
            <SupplierForm
              action={updateSupplier}
              mode="edit"
              initial={{
                id: s.id,
                name: s.name,
                tradeName: s.tradeName,
                email: s.email,
                phone: s.phone,
                city: s.city,
                uf: s.uf,
                notes: s.notes,
                status: s.status,
              }}
            />
          </div>
        </Card>
      ) : null}
    </>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium text-fg">{value}</dd>
    </div>
  );
}
