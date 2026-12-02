import {
  ADMIN_LOCKED_PERMISSIONS,
  type AccessHistoryItem,
  type Page,
  type Permission,
  type RoleDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { archiveRole, updateRole } from '../actions';
import { HistoryList } from '../history-list';
import { RoleForm } from '../role-form';

export const metadata = { title: 'Perfil · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Perfil criado.',
  salvo: 'Perfil salvo.',
  arquivado: 'Perfil arquivado.',
};

export default async function RolePage({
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
        api<RoleDetail>(`/v1/roles/${encodeURIComponent(id)}`),
        api<{ items: Permission[] }>('/v1/roles/permissions'),
        api<Page<AccessHistoryItem>>(
          `/v1/roles/history?roleId=${encodeURIComponent(id)}&pageSize=30`,
        ),
      ]),
    ),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const [role, catalog, history] = result.data;
  const manage = can(me, 'core:role:manage') && !role.archived;

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Perfis e permissões', href: '/perfis' }, { label: role.name }]}
      />
      <PageHeader
        title={role.name}
        description={role.description ?? undefined}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={role.isSystem ? 'info' : 'neutral'}>
              {role.isSystem ? 'Padrão do sistema' : 'Do órgão'}
            </Badge>
            {role.archived ? <Badge tone="warn">Arquivado</Badge> : null}
            {manage && !role.isSystem ? (
              <ReasonAction
                action={archiveRole}
                fields={{ id: role.id }}
                label="Arquivar"
                title="Arquivar perfil"
                description="Só é possível arquivar um perfil sem servidores. Ele deixa de ser oferecido nas atribuições; o histórico é mantido."
                confirmLabel="Arquivar"
                variant="danger"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title={manage ? 'Permissões do perfil' : 'Permissões'}
            description={
              role.code === 'tenant_admin'
                ? 'O administrador mantém as permissões de gestão de acesso, para o órgão não ficar sem quem administre.'
                : undefined
            }
          />
          <div className="p-5">
            <RoleForm
              action={updateRole}
              catalog={catalog.items}
              initial={role}
              locked={role.code === 'tenant_admin' ? [...ADMIN_LOCKED_PERMISSIONS] : []}
              readOnly={!manage}
            />
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title={`Servidores com este perfil (${role.members.length})`} />
            {role.members.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum servidor.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {role.members.map((m, i) => (
                  <li key={`${m.membershipId}-${i}`} className="px-5 py-2.5">
                    {can(me, 'core:user:read') ? (
                      <Link
                        href={`/usuarios/${m.membershipId}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {m.fullName}
                      </Link>
                    ) : (
                      m.fullName
                    )}
                    <span className="block text-xs text-fg-muted">
                      {m.scope ?? 'Órgão inteiro'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Histórico" />
            <HistoryList items={history.items} />
          </Card>
        </div>
      </div>
    </>
  );
}
