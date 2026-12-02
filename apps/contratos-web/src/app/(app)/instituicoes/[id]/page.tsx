import {
  ORGANIZATION_KINDS,
  POWERS,
  REGISTRY_STATUS,
  SPHERES,
  type Organization,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatAddress, formatCnpj, REGISTRY_TONE } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { setOrganizationStatus, updateOrganization } from '../actions';
import { OrganizationForm } from '../org-form';

export const metadata = { title: 'Entidade · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Entidade cadastrada.',
  salva: 'Alterações salvas.',
  inativada: 'Entidade inativada.',
  reativada: 'Entidade reativada.',
};

const label = <T extends Record<string, string>>(map: T, k: string | null) =>
  k ? (map[k as keyof T] ?? k) : '—';

export default async function OrganizationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<Organization>(`/v1/organizations/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const o = result.data;
  const manage = can(me, 'core:organization:manage');

  return (
    <>
      <Breadcrumb items={[{ label: 'Instituições', href: '/instituicoes' }, { label: o.name }]} />
      <PageHeader
        title={o.name}
        description={`${o.legalName} · CNPJ ${formatCnpj(o.cnpj)}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link href={`/unidades?entidade=${o.id}`} className={buttonClass('secondary')}>
              Ver estrutura ({o.unitCount})
            </Link>
            {manage && !o.isPrimary ? (
              o.status === 'active' ? (
                <ReasonAction
                  action={setOrganizationStatus}
                  fields={{ id: o.id, status: 'inactive' }}
                  label="Inativar"
                  title="Inativar entidade"
                  description="A entidade deixa de aparecer para novos contratos. Contratos e histórico existentes são mantidos."
                  confirmLabel="Inativar"
                  variant="danger"
                />
              ) : (
                <ReasonAction
                  action={setOrganizationStatus}
                  fields={{ id: o.id, status: 'active' }}
                  label="Reativar"
                  title="Reativar entidade"
                  description="A entidade volta a poder ser usada em novos contratos."
                  confirmLabel="Reativar"
                />
              )
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Dados" />
          <dl className="grid gap-3 p-5 text-sm">
            <DetailItem
              label="Situação"
              value={
                <span className="flex flex-wrap gap-1">
                  {o.isPrimary ? <Badge tone="info">Principal</Badge> : null}
                  <Badge tone={REGISTRY_TONE[o.status] ?? 'neutral'}>
                    {label(REGISTRY_STATUS, o.status)}
                  </Badge>
                </span>
              }
            />
            <DetailItem label="Natureza" value={label(ORGANIZATION_KINDS, o.kind)} />
            <DetailItem label="Poder" value={label(POWERS, o.power)} />
            <DetailItem label="Esfera" value={label(SPHERES, o.sphere)} />
            <DetailItem label="Código PNCP" value={o.pncpUnitCode ?? '—'} />
            <DetailItem label="Endereço" value={formatAddress(o) ?? '—'} />
            <DetailItem label="Código IBGE" value={o.ibgeCode ?? '—'} />
            <DetailItem label="Telefone" value={o.phone ?? '—'} />
            <DetailItem label="E-mail" value={o.email ?? '—'} />
            <DetailItem
              label="Representante legal"
              value={
                o.legalRepresentative
                  ? `${o.legalRepresentative}${o.legalRepresentativeTitle ? ` (${o.legalRepresentativeTitle})` : ''}`
                  : '—'
              }
            />
          </dl>
        </Card>

        {manage ? (
          <Card className="lg:col-span-2">
            <CardHeader
              title="Editar cadastro"
              description="O CNPJ não muda. Para outro CNPJ, cadastre uma nova entidade."
            />
            <div className="p-5">
              <OrganizationForm action={updateOrganization} initial={o} mode="edit" />
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
