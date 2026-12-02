import { UNIT_KINDS, UNIT_STATUS, type OrgUnit } from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { archiveOrRestoreUnit, updateUnit } from '../actions';
import { unitFormOptions } from '../form-options';
import { UnitForm } from '../unit-form';

export const metadata = { title: 'Unidade · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Unidade cadastrada.',
  salva: 'Alterações salvas.',
  arquivada: 'Unidade arquivada.',
  reativada: 'Unidade reativada.',
};

export default async function UnitPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() =>
      Promise.all([
        api<OrgUnit>(`/v1/org-units/${encodeURIComponent(id)}`),
        api<{ items: OrgUnit[] }>('/v1/org-units'),
      ]),
    ),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const [u, all] = result.data;
  const parent = all.items.find((x) => x.id === u.parentId);
  const children = all.items.filter((x) => x.parentId === u.id);
  const canUpdate = can(me, 'core:org_unit:update') && u.status === 'active';
  const canArchive = can(me, 'core:org_unit:archive');
  const options = canUpdate ? await load(unitFormOptions) : null;

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Estrutura organizacional', href: '/unidades' }, { label: u.name }]}
      />
      <PageHeader
        title={u.acronym ? `${u.name} (${u.acronym})` : u.name}
        description={`${UNIT_KINDS[u.kind as keyof typeof UNIT_KINDS] ?? u.kind} · ${u.organization}`}
        action={
          <div className="flex flex-wrap gap-2">
            {can(me, 'core:org_unit:create') && u.status === 'active' ? (
              <Link href={`/unidades/nova?superior=${u.id}`} className={buttonClass('secondary')}>
                Nova subunidade
              </Link>
            ) : null}
            {canArchive ? (
              u.status === 'active' ? (
                <ReasonAction
                  action={archiveOrRestoreUnit}
                  fields={{ id: u.id, op: 'archive' }}
                  label="Arquivar"
                  title="Arquivar unidade"
                  description="Só é possível arquivar uma unidade sem subunidades ativas e sem servidores lotados. O histórico é mantido."
                  confirmLabel="Arquivar"
                  variant="danger"
                />
              ) : (
                <ReasonAction
                  action={archiveOrRestoreUnit}
                  fields={{ id: u.id, op: 'restore' }}
                  label="Reativar"
                  title="Reativar unidade"
                  description="A unidade volta a aparecer na estrutura e pode receber lotações e perfis."
                  confirmLabel="Reativar"
                />
              )
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-3 p-5 text-sm">
              <DetailItem
                label="Situação"
                value={
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={u.status === 'active' ? 'ok' : 'neutral'}>
                      {UNIT_STATUS[u.status as keyof typeof UNIT_STATUS] ?? u.status}
                    </Badge>
                    {u.isManagingUnit ? <Badge tone="info">Unidade gestora</Badge> : null}
                  </span>
                }
              />
              <DetailItem
                label="Unidade superior"
                value={
                  parent ? (
                    <Link
                      href={`/unidades/${parent.id}`}
                      className="underline-offset-2 hover:underline"
                    >
                      {parent.name}
                    </Link>
                  ) : (
                    'Primeiro nível da entidade'
                  )
                }
              />
              <DetailItem label="Servidores lotados" value={u.memberCount} />
              <DetailItem label="UASG" value={u.uasgCode ?? '—'} />
              <DetailItem label="SIAFI / SIAFEM" value={u.siafiCode ?? '—'} />
              <DetailItem label="Telefone" value={u.phone ?? '—'} />
              <DetailItem label="E-mail" value={u.email ?? '—'} />
            </dl>
          </Card>
          <Card>
            <CardHeader title="Subunidades" />
            {children.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhuma subunidade.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {children.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-5 py-2.5">
                    <Link href={`/unidades/${c.id}`} className="underline-offset-2 hover:underline">
                      {c.name}
                    </Link>
                    {c.status !== 'active' ? <Badge tone="neutral">Arquivada</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {u.memberCount > 0 && can(me, 'core:user:read') ? (
            <Link href={`/usuarios?unidade=${u.id}`} className={buttonClass('secondary', 'w-full')}>
              Ver servidores lotados
            </Link>
          ) : null}
        </div>

        {canUpdate && options ? (
          <Card className="lg:col-span-2">
            <CardHeader title="Editar unidade" />
            <div className="p-5">
              {options.error ? (
                <Problem error={options.error} />
              ) : (
                <UnitForm action={updateUnit} mode="edit" initial={u} {...options.data} />
              )}
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
