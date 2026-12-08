import {
  PORTAL_ACCOUNT_STATUS_LABELS,
  PORTAL_PROFILE_LABELS,
  type PortalAccountDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ACCOUNT_TONE } from '@/lib/portal-ui';
import { portalAccountAction, resendPortalInvite } from '../actions';

export const metadata = { title: 'Conta externa · NexContratos' };

const OK: Record<string, string> = {
  suspensa: 'Conta suspensa. A pessoa perdeu o acesso a todos os contratos.',
  reativada: 'Conta reativada. As concessões em vigor voltam a valer.',
  revogada: 'Conta revogada, com todas as concessões. Para voltar, é preciso novo convite.',
  convite: 'Convite reenviado por e-mail.',
};

const EVENTS: Record<string, string> = {
  login: 'Entrou no portal',
  tenant_selected: 'Escolheu este órgão',
  access_denied: 'Acesso negado',
};

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export default async function ExternalAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; sessoes?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const me = await getMe();
  const result = await load(() => api<PortalAccountDetail>(`/v1/portal-accounts/${id}`));
  if (result.error?.problem.status === 404) notFound();
  if (result.error) return <Problem error={result.error} />;
  const a = result.data;
  const manage = can(me, 'contracts:portal:manage');
  const message = query.ok
    ? `${OK[query.ok] ?? ''}${
        query.sessoes === '0'
          ? ' As sessões abertas não puderam ser encerradas no provedor de identidade; o bloqueio na API já vale.'
          : ''
      }`
    : null;

  return (
    <>
      <Link href="/acessos-externos" className="text-sm underline">
        Voltar ao portal da contratada
      </Link>
      <PageHeader
        title={a.fullName}
        description={`${a.email} · ${a.supplierName}`}
        action={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {a.status === 'invited' ? (
                <ReasonAction
                  action={resendPortalInvite}
                  fields={{ id: a.id }}
                  label="Reenviar convite"
                  title="Reenviar o convite"
                  description="A pessoa recebe de novo o e-mail para criar a senha e o segundo fator."
                  confirmLabel="Reenviar"
                  needsReason={false}
                />
              ) : null}
              {a.status === 'invited' || a.status === 'active' ? (
                <ReasonAction
                  action={portalAccountAction}
                  fields={{ id: a.id, op: 'suspend' }}
                  label="Suspender"
                  title="Suspender a conta"
                  description="A pessoa perde na hora o acesso a todos os contratos deste órgão. As concessões ficam guardadas para a reativação."
                  confirmLabel="Suspender"
                />
              ) : null}
              {a.status === 'suspended' ? (
                <ReasonAction
                  action={portalAccountAction}
                  fields={{ id: a.id, op: 'reactivate' }}
                  label="Reativar"
                  title="Reativar a conta"
                  description="As concessões em vigor voltam a valer."
                  confirmLabel="Reativar"
                  variant="primary"
                />
              ) : null}
              {a.status !== 'revoked' ? (
                <ReasonAction
                  action={portalAccountAction}
                  fields={{ id: a.id, op: 'revoke' }}
                  label="Revogar"
                  title="Revogar a conta"
                  description="A conta e todas as concessões são revogadas de vez. Para voltar, só com novo convite."
                  confirmLabel="Revogar conta"
                  variant="danger"
                />
              ) : null}
            </div>
          ) : null
        }
      />
      <Flash message={message} />
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm text-fg-muted">
        <Badge tone={ACCOUNT_TONE[a.status]}>{PORTAL_ACCOUNT_STATUS_LABELS[a.status]}</Badge>
        <span>Convidada em {formatDateTime(a.invitedAt)}</span>
        {a.activatedAt ? <span>· primeiro acesso em {formatDateTime(a.activatedAt)}</span> : null}
        {a.lastAccessAt ? <span>· último acesso em {formatDateTime(a.lastAccessAt)}</span> : null}
        {a.statusReason ? <span>· motivo: {a.statusReason}</span> : null}
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Contratos"
            description="Concessões desta conta, vigentes e passadas."
          />
          {a.grants.length === 0 ? (
            <EmptyState title="Nenhuma concessão" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    <Th>Contrato</Th>
                    <Th>Perfil</Th>
                    <Th>Validade</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {a.grants.map((g) => (
                    <tr key={g.id}>
                      <Td>
                        <Link href={`/contratos/${g.contractId}?aba=portal`} className="underline">
                          {g.contractNumber}
                        </Link>
                      </Td>
                      <Td>{PORTAL_PROFILE_LABELS[g.profile]}</Td>
                      <Td className="whitespace-nowrap">
                        {formatDay(g.validFrom)} a{' '}
                        {g.validUntil ? formatDay(g.validUntil) : 'sem data'}
                      </Td>
                      <Td className="capitalize">
                        {g.state}
                        {g.revokeReason ? (
                          <span className="block text-xs normal-case text-fg-muted">
                            {g.revokeReason}
                          </span>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Atividade"
            description="Entradas no portal e tentativas negadas (as 50 mais recentes)."
          />
          {a.activity.length === 0 ? (
            <EmptyState title="Sem atividade registrada" />
          ) : (
            <ul className="divide-y divide-line">
              {a.activity.map((e, i) => (
                <li
                  key={`${e.at}-${i}`}
                  className="flex flex-wrap justify-between gap-2 px-5 py-3 text-sm"
                >
                  <span>
                    {EVENTS[e.event] ?? e.event}
                    {e.detail ? (
                      <span className="block text-xs text-fg-muted">{e.detail}</span>
                    ) : null}
                  </span>
                  <span className="text-fg-muted">{formatDateTime(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
