import {
  CONTACT_KINDS,
  type ContractDetail,
  PORTAL_ACCOUNT_STATUS_LABELS,
  PORTAL_PROFILE_LABELS,
  PORTAL_SHARE_RESOURCE_LABELS,
  type PortalAccount,
  type PortalContractSharing,
  type PortalGrant,
  type PortalGrantState,
  type SupplierDetail,
} from '@nexmind/contracts';
import { Badge, type BadgeTone, Card, CardHeader, EmptyState, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { GrantDialog, InviteDialog, UpdateGrantDialog } from './portal-forms';
import { revokePortalGrant, sharePortalRecord, unsharePortalRecord } from './portal-actions';

const GRANT_STATE: Record<PortalGrantState, { label: string; tone: BadgeTone }> = {
  vigente: { label: 'Vigente', tone: 'ok' },
  futura: { label: 'A partir de', tone: 'info' },
  vencida: { label: 'Vencida', tone: 'neutral' },
  revogada: { label: 'Revogada', tone: 'neutral' },
};

/**
 * Aba "Portal da contratada" do contrato: quem da contratada tem acesso, com que perfil, e o que
 * foi disponibilizado (documentos, ocorrências, medições e alterações).
 */
export async function PortalTab({
  c,
  canManage,
  canShare,
  canReadSupplier,
}: {
  c: ContractDetail;
  canManage: boolean;
  canShare: boolean;
  canReadSupplier: boolean;
}) {
  const [grants, accounts, sharing, supplier] = await Promise.all([
    load(() => api<{ items: PortalGrant[] }>(`/v1/contracts/${c.id}/portal-grants`)),
    load(() => api<{ items: PortalAccount[] }>(`/v1/portal-accounts?fornecedor=${c.supplier.id}`)),
    load(() => api<PortalContractSharing>(`/v1/contracts/${c.id}/portal-sharing`)),
    canManage && canReadSupplier
      ? load(() => api<SupplierDetail>(`/v1/suppliers/${c.supplier.id}`))
      : Promise.resolve(null),
  ]);
  if (grants.error) return <Problem error={grants.error} />;
  if (sharing.error) return <Problem error={sharing.error} />;
  const accountList = accounts.data?.items ?? [];
  const activeGrantAccounts = new Set(
    grants.data.items.filter((g) => !g.revokedAt).map((g) => g.accountId),
  );
  const grantable = accountList
    .filter((a) => a.status !== 'revoked' && !activeGrantAccounts.has(a.id))
    .map((a) => ({
      id: a.id,
      label: `${a.fullName} · ${a.email} (${PORTAL_ACCOUNT_STATUS_LABELS[a.status]})`,
    }));
  const withAccount = new Set(
    accountList.filter((a) => a.status !== 'revoked').map((a) => a.contactId),
  );
  const invitable = (supplier?.data?.contacts ?? [])
    .filter((ct) => ct.email && !withAccount.has(ct.id))
    .map((ct) => ({
      id: ct.id,
      label: `${ct.name} · ${CONTACT_KINDS[ct.kind] ?? ct.kind} · ${ct.email}`,
    }));
  const writable = !['draft', 'cancelled'].includes(c.status);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Quem da contratada acessa este contrato"
          description="Acesso só por concessão explícita. Ser representante do fornecedor não dá acesso a nada."
          action={
            canManage && writable ? (
              <div className="flex flex-wrap gap-2">
                {invitable.length > 0 ? (
                  <InviteDialog contractId={c.id} contacts={invitable} />
                ) : null}
                {grantable.length > 0 ? (
                  <GrantDialog contractId={c.id} accounts={grantable} />
                ) : null}
              </div>
            ) : null
          }
        />
        {grants.data.items.length === 0 ? (
          <EmptyState
            title="Ninguém da contratada tem acesso"
            description={
              canManage
                ? accountList.length === 0
                  ? 'Convide um contato do fornecedor com e-mail cadastrado e depois conceda o acesso.'
                  : 'Conceda o acesso a uma das contas do fornecedor.'
                : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Pessoa</Th>
                  <Th>Perfil</Th>
                  <Th>Validade</Th>
                  <Th>Situação</Th>
                  <Th>Concedido por</Th>
                  {canManage ? (
                    <Th>
                      <span className="sr-only">Ações</span>
                    </Th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {grants.data.items.map((g) => {
                  const st = GRANT_STATE[g.state];
                  return (
                    <tr key={g.id}>
                      <Td>
                        <Link href={`/acessos-externos/${g.accountId}`} className="underline">
                          {g.accountName}
                        </Link>
                        <span className="block text-xs text-fg-muted">
                          {g.accountEmail} · conta{' '}
                          {PORTAL_ACCOUNT_STATUS_LABELS[g.accountStatus].toLowerCase()}
                        </span>
                      </Td>
                      <Td>{PORTAL_PROFILE_LABELS[g.profile]}</Td>
                      <Td className="whitespace-nowrap">
                        {formatDay(g.validFrom)} a{' '}
                        {g.validUntil ? formatDay(g.validUntil) : 'sem data'}
                      </Td>
                      <Td>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {g.revokeReason ? (
                          <span className="block text-xs text-fg-muted">{g.revokeReason}</span>
                        ) : null}
                      </Td>
                      <Td className="text-xs">
                        {g.grantedBy ?? '—'}
                        <span className="block text-fg-muted">{formatDateTime(g.grantedAt)}</span>
                      </Td>
                      {canManage ? (
                        <Td>
                          {!g.revokedAt ? (
                            <div className="flex flex-wrap gap-2">
                              <UpdateGrantDialog contractId={c.id} grant={g} />
                              <ReasonAction
                                action={revokePortalGrant}
                                fields={{ contractId: c.id, id: g.id }}
                                label="Revogar"
                                title={`Revogar o acesso de ${g.accountName}`}
                                description="A pessoa deixa de ver este contrato na hora. A conta continua existindo."
                                confirmLabel="Revogar acesso"
                                variant="danger"
                              />
                            </div>
                          ) : null}
                        </Td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Disponibilizado à contratada"
          description="Só aparece no portal o que for marcado aqui. Notas internas, análises e pontos de atenção nunca vão. A disponibilização não substitui intimação ou notificação formal."
        />
        {sharing.data.candidates.length === 0 ? (
          <EmptyState title="O contrato ainda não tem documentos, ocorrências, medições ou alterações." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Registro</Th>
                  <Th>Tipo</Th>
                  <Th>No portal</Th>
                  {canShare ? (
                    <Th>
                      <span className="sr-only">Ações</span>
                    </Th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {sharing.data.candidates.map((r) => (
                  <tr key={`${r.resourceType}-${r.resourceId}`}>
                    <Td>
                      {r.title}
                      {r.detail ? (
                        <span className="block max-w-md truncate text-xs text-fg-muted">
                          {r.detail}
                        </span>
                      ) : null}
                    </Td>
                    <Td>{PORTAL_SHARE_RESOURCE_LABELS[r.resourceType]}</Td>
                    <Td className="text-xs">
                      {r.share ? (
                        <>
                          <Badge tone="ok">Disponibilizado</Badge>
                          <span className="block text-fg-muted">
                            {r.share.sharedBy ?? '—'} · {formatDateTime(r.share.sharedAt)}
                          </span>
                        </>
                      ) : r.blockedReason ? (
                        <span className="text-fg-muted">{r.blockedReason}</span>
                      ) : (
                        <span className="text-fg-muted">Não disponibilizado</span>
                      )}
                    </Td>
                    {canShare ? (
                      <Td>
                        {r.share ? (
                          <ReasonAction
                            action={unsharePortalRecord}
                            fields={{ contractId: c.id, id: r.share.id }}
                            label="Desfazer"
                            title="Tirar do portal"
                            description="O registro deixa de aparecer para a contratada. Quem viu antes não é avisado."
                            confirmLabel="Tirar do portal"
                          />
                        ) : !r.blockedReason && writable ? (
                          <ReasonAction
                            action={sharePortalRecord}
                            fields={{
                              contractId: c.id,
                              resourceType: r.resourceType,
                              resourceId: r.resourceId,
                            }}
                            label="Disponibilizar"
                            title="Disponibilizar à contratada"
                            description={`"${r.title}" passa a aparecer no portal para quem tem acesso a este contrato. Fica registrado quem disponibilizou e quando.`}
                            confirmLabel="Disponibilizar"
                            needsReason={false}
                          />
                        ) : null}
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

      {sharing.data.history.some((h) => h.revokedAt) ? (
        <Card>
          <CardHeader title="Histórico de disponibilização" />
          <ul className="divide-y divide-line">
            {sharing.data.history.map((h) => (
              <li key={h.id} className="p-4 text-sm">
                <p className="font-medium">
                  {h.title}{' '}
                  <span className="text-xs text-fg-muted">
                    ({PORTAL_SHARE_RESOURCE_LABELS[h.resourceType]})
                  </span>
                </p>
                <p className="text-xs text-fg-muted">
                  Disponibilizado por {h.sharedBy ?? '—'} em {formatDateTime(h.sharedAt)}
                  {h.revokedAt
                    ? ` · retirado por ${h.revokedBy ?? '—'} em ${formatDateTime(h.revokedAt)}: ${h.revokeReason}`
                    : ''}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
