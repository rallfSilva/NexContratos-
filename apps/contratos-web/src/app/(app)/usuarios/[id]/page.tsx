import type { AccessHistoryItem, Page, UserDetail } from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { notFound } from 'next/navigation';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, MEMBERSHIP_STATUS } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { grantRole, resendInvite, revokeGrant, setUserStatus, updateUser } from '../actions';
import { accessOptions } from '../options';
import { GrantDialog } from './grant-dialog';
import { UserForm } from './user-form';

export const metadata = { title: 'Usuário · NexContratos' };

const OK: Record<string, string> = {
  'convite-sent':
    'Convite enviado. A pessoa recebe um e-mail para confirmar o endereço e criar a senha.',
  'convite-existing':
    'Vínculo criado. A pessoa já tinha conta e passa a ver este órgão no próximo acesso.',
  'convite-not_configured':
    'Vínculo criado, mas o envio de e-mails do provedor de identidade não está configurado. Avise a pessoa por outro meio.',
  'convite-reenviado': 'Convite reenviado.',
  salvo: 'Alterações salvas.',
  suspenso: 'Acesso suspenso.',
  reativado: 'Acesso reativado.',
  desligado: 'Vínculo encerrado.',
  'perfil-atribuido': 'Perfil atribuído.',
  'perfil-retirado': 'Perfil retirado.',
};

export default async function UserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<UserDetail>(`/v1/users/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const u = result.data;
  const status = MEMBERSHIP_STATUS[u.status] ?? { label: u.status, tone: 'neutral' as const };
  const canUpdate = can(me, 'core:user:update') && u.status !== 'revoked';
  const canAssign = can(me, 'core:role:assign');
  const canSuspend = can(me, 'core:user:suspend');
  const self = me.user.id === u.userId;

  const [options, history] = await Promise.all([
    canUpdate || canAssign ? load(accessOptions) : null,
    can(me, 'core:role:read')
      ? load(() =>
          api<Page<AccessHistoryItem>>(
            `/v1/roles/history?membershipId=${encodeURIComponent(u.membershipId)}&pageSize=20`,
          ),
        )
      : null,
  ]);

  const statusAction = (
    to: 'active' | 'suspended' | 'revoked',
    label: string,
    description: string,
  ) => (
    <ReasonAction
      key={to}
      action={setUserStatus}
      fields={{ id: u.membershipId, status: to }}
      label={label}
      title={`${label}: ${u.fullName}`}
      description={description}
      confirmLabel={label}
      variant={to === 'active' ? 'secondary' : 'danger'}
    />
  );

  return (
    <>
      <Breadcrumb items={[{ label: 'Usuários', href: '/usuarios' }, { label: u.fullName }]} />
      <PageHeader
        title={u.fullName}
        description={[u.jobTitle, u.unit].filter(Boolean).join(' · ') || u.email}
        action={
          <div className="flex flex-wrap gap-2">
            {u.status === 'invited' && can(me, 'core:user:invite') ? (
              <ReasonAction
                action={resendInvite}
                fields={{ id: u.membershipId }}
                label="Reenviar convite"
                title="Reenviar convite"
                description={`Um novo e-mail de ativação vai para ${u.email}.`}
                confirmLabel="Reenviar"
                needsReason={false}
              />
            ) : null}
            {canSuspend && !self
              ? [
                  u.status === 'active'
                    ? statusAction(
                        'suspended',
                        'Suspender',
                        'O acesso fica bloqueado até ser reativado. Perfis e histórico são mantidos.',
                      )
                    : null,
                  u.status === 'suspended' || u.status === 'revoked'
                    ? statusAction(
                        'active',
                        'Reativar',
                        'O servidor volta a acessar o órgão com os perfis que tem.',
                      )
                    : null,
                  u.status !== 'revoked'
                    ? statusAction(
                        'revoked',
                        u.status === 'invited' ? 'Cancelar convite' : 'Desligar',
                        'Encerra o vínculo com o órgão. O histórico é mantido; para voltar, reative.',
                      )
                    : null,
                ]
              : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Dados" />
          <dl className="grid gap-3 p-5 text-sm">
            <DetailItem label="Situação" value={<Badge tone={status.tone}>{status.label}</Badge>} />
            <DetailItem label="E-mail" value={u.email} />
            <DetailItem label="CPF" value={u.cpf ?? '—'} />
            <DetailItem label="Telefone" value={u.phone ?? '—'} />
            <DetailItem label="Matrícula" value={u.registrationNumber ?? '—'} />
            <DetailItem label="Lotação" value={u.unit ?? '—'} />
            <DetailItem
              label="Vigência do acesso"
              value={`${formatDate(u.validFrom)} a ${u.validUntil ? formatDate(u.validUntil) : 'sem prazo'}`}
            />
            <DetailItem
              label="Convidado em"
              value={u.invitedAt ? formatDateTime(u.invitedAt) : '—'}
            />
            <DetailItem
              label="Ativado em"
              value={u.activatedAt ? formatDateTime(u.activatedAt) : '—'}
            />
            <DetailItem
              label="Conta de acesso"
              value={u.linkedToIdentityProvider ? 'Vinculada' : 'Aguardando o primeiro acesso'}
            />
          </dl>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Perfis e alcance"
              description="Quem atribui ou retira perfis não pode fazer isso para si mesmo."
              action={
                canAssign && !self && u.status !== 'revoked' && options?.data ? (
                  <GrantDialog
                    action={grantRole}
                    membershipId={u.membershipId}
                    options={options.data}
                  />
                ) : null
              }
            />
            {u.grants.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum perfil atribuído.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <caption className="sr-only">Perfis atribuídos</caption>
                  <thead>
                    <tr>
                      <Th>Perfil</Th>
                      <Th>Alcance</Th>
                      <Th>Validade</Th>
                      {canAssign && !self ? <Th className="text-right">Ações</Th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {u.grants.map((g) => (
                      <tr key={g.id}>
                        <Td className="font-medium">{g.roleName}</Td>
                        <Td className="text-sm">
                          {g.unit
                            ? `${g.unit}${g.includeSubunits ? ' e subunidades' : ''}`
                            : (g.organization ?? 'Órgão inteiro')}
                        </Td>
                        <Td className="text-sm whitespace-nowrap">
                          {g.validUntil ? `até ${formatDate(g.validUntil)}` : 'Sem prazo'}
                        </Td>
                        {canAssign && !self ? (
                          <Td className="text-right">
                            <ReasonAction
                              action={revokeGrant}
                              fields={{ id: u.membershipId, grantId: g.id }}
                              label="Retirar"
                              title={`Retirar o perfil ${g.roleName}`}
                              description="O servidor perde as permissões deste perfil neste alcance."
                              confirmLabel="Retirar perfil"
                              variant="danger"
                            />
                          </Td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </Card>

          {canUpdate && options ? (
            <Card>
              <CardHeader title="Editar dados" />
              <div className="p-5">
                {options.error ? (
                  <Problem error={options.error} />
                ) : (
                  <UserForm action={updateUser} user={u} lotacao={options.data.lotacao} />
                )}
              </div>
            </Card>
          ) : null}

          {history ? (
            <Card>
              <CardHeader
                title="Histórico de acesso"
                description="Convite, situação, lotação e perfis."
              />
              {history.error ? (
                <div className="p-5">
                  <Problem error={history.error} />
                </div>
              ) : history.data.items.length === 0 ? (
                <p className="p-5 text-sm text-fg-muted">Sem alterações registradas.</p>
              ) : (
                <ol className="divide-y divide-line text-sm">
                  {history.data.items.map((h) => (
                    <li key={h.sequence} className="px-5 py-3">
                      <p className="text-fg">{h.summary}</p>
                      <p className="text-xs text-fg-muted">
                        {formatDateTime(h.occurredAt)} · {h.actor ?? 'Sistema'}
                        {h.reason ? ` · Motivo: ${h.reason}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
