import {
  CONTACT_KINDS,
  type ContractDetail,
  type ContractPortalWork,
  type InvoiceSummary,
  PORTAL_ACCOUNT_STATUS_LABELS,
  PORTAL_PROFILE_LABELS,
  PORTAL_SHARE_RESOURCE_LABELS,
  REQUEST_KINDS,
  REQUEST_STATUS,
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
import { formatDay, formatMoney } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { REQUEST_TONE, requestDecisions } from '@/lib/portal-ui';
import { ContractorDocsList } from './contractor-docs-list';
import { GrantDialog, InviteDialog, UpdateGrantDialog } from './portal-forms';
import { InvoiceLinkDialog, RequestDecisionDialog, RequestDialog } from './work-forms';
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
  const [grants, accounts, sharing, supplier, work] = await Promise.all([
    load(() => api<{ items: PortalGrant[] }>(`/v1/contracts/${c.id}/portal-grants`)),
    load(() => api<{ items: PortalAccount[] }>(`/v1/portal-accounts?fornecedor=${c.supplier.id}`)),
    load(() => api<PortalContractSharing>(`/v1/contracts/${c.id}/portal-sharing`)),
    canManage && canReadSupplier
      ? load(() => api<SupplierDetail>(`/v1/suppliers/${c.supplier.id}`))
      : Promise.resolve(null),
    load(() => api<ContractPortalWork>(`/v1/contracts/${c.id}/portal-work`)),
  ]);
  const pendingLink = work.data?.invoiceSubmissions.some((s) => !s.invoice) ?? false;
  const registered =
    work.data?.can.linkInvoices && pendingLink
      ? await load(() =>
          api<{ items: InvoiceSummary[] }>(
            `/v1/invoices?contractId=${encodeURIComponent(c.id)}&limit=200`,
          ),
        )
      : null;
  const linkedIds = new Set(
    (work.data?.invoiceSubmissions ?? []).flatMap((s) => (s.invoice ? [s.invoice.id] : [])),
  );
  const invoiceOptions = (registered?.data?.items ?? [])
    .filter((i) => !linkedIds.has(i.id))
    .map((i) => ({
      id: i.id,
      label: `Nota ${i.number}${i.series ? `/${i.series}` : ''} · ${formatDay(i.issuedOn)} · ${formatMoney(i.grossAmount)}`,
    }));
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
          title="Solicitações à contratada"
          description="Pedidos de documento, esclarecimento ou comprovação, com prazo. A contratada responde pelo portal; atender ou não é decisão do órgão."
          action={
            work.data?.can.manageRequests && writable ? (
              <RequestDialog
                contractId={c.id}
                obligations={work.data.obligations.map((o) => ({
                  id: o.id,
                  label: `${o.code} · ${o.title}`,
                }))}
              />
            ) : null
          }
        />
        {work.error ? (
          <Problem error={work.error} />
        ) : work.data.requests.length === 0 ? (
          <EmptyState title="Nenhuma solicitação feita" />
        ) : (
          <ul className="divide-y divide-line">
            {work.data.requests.map((r) => {
              const decisions = requestDecisions(r.status);
              return (
                <li
                  key={r.id}
                  className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/contratos/${c.id}/solicitacoes/${r.id}`}
                      className="font-medium underline"
                    >
                      {r.code} · {r.title}
                    </Link>
                    <p className="text-xs text-fg-muted">
                      {REQUEST_KINDS[r.kind]} · prazo {formatDay(r.dueOn)}
                      {r.respondedAt ? ` · respondida em ${formatDateTime(r.respondedAt)}` : ''}
                      {r.statusReason ? ` · ${r.statusReason}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS[r.status]}</Badge>
                    {r.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
                    {work.data.can.manageRequests && decisions.length ? (
                      <RequestDecisionDialog
                        contractId={c.id}
                        id={r.id}
                        code={r.code}
                        decisions={decisions}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Documentos enviados pela contratada"
          description="Entram “aguardando análise”. Envio não é aprovação; nova versão volta para análise."
        />
        {work.error ? null : (
          <ContractorDocsList
            contractId={c.id}
            documents={work.data.documents}
            canReview={work.data.can.review}
            empty="A contratada ainda não enviou documentos."
          />
        )}
      </Card>

      <Card>
        <CardHeader
          title="Notas fiscais enviadas pela contratada"
          description="A nota enviada pelo portal não entra no financeiro sozinha. O financeiro registra a nota e depois vincula ao envio; a contratada só vê que foi registrada."
          action={
            work.data?.can.linkInvoices && pendingLink ? (
              <Link href={`/financeiro/notas/nova?contrato=${c.id}`} className="text-sm underline">
                Registrar nota no financeiro
              </Link>
            ) : null
          }
        />
        {work.error ? null : work.data.invoiceSubmissions.length === 0 ? (
          <EmptyState title="A contratada ainda não enviou notas fiscais pelo portal." />
        ) : (
          <ul className="divide-y divide-line">
            {work.data.invoiceSubmissions.map((n) => (
              <li
                key={n.id}
                className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
              >
                <div className="min-w-0">
                  <a
                    href={`/contratos/documentos/${n.documentId}/arquivo`}
                    className="font-medium underline"
                  >
                    Nota {n.number}
                    {n.series ? `/${n.series}` : ''} · {formatMoney(n.declaredAmount)}
                  </a>
                  <p className="text-xs text-fg-muted">
                    Emitida em {formatDay(n.issuedOn)} · enviada por {n.sentBy ?? 'contratada'} em{' '}
                    {formatDateTime(n.sentAt)}
                    {n.measurement ? ` · ${n.measurement.code}` : ''}
                    {n.fileStatus !== 'stored' ? ' · em verificação antivírus' : ''}
                  </p>
                  {n.invoice ? (
                    <p className="mt-1 text-xs text-fg-muted">
                      Vinculada à{' '}
                      <Link href={`/financeiro/notas/${n.invoice.id}`} className="underline">
                        nota {n.invoice.number}
                      </Link>{' '}
                      por {n.linkedBy ?? '—'}
                      {n.linkedAt ? ` em ${formatDateTime(n.linkedAt)}` : ''}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {n.invoice ? (
                    <Badge tone="ok">Registrada</Badge>
                  ) : (
                    <Badge tone="warn">Aguardando registro</Badge>
                  )}
                  {!n.invoice && work.data.can.linkInvoices && invoiceOptions.length > 0 ? (
                    <InvoiceLinkDialog
                      contractId={c.id}
                      id={n.id}
                      number={n.number}
                      invoices={invoiceOptions}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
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
