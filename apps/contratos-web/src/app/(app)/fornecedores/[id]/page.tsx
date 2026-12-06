import {
  AUDIT_ACTION_LABELS,
  BANK_ACCOUNT_TYPES,
  CONTACT_KINDS,
  DOCUMENT_SITUATIONS,
  PERSON_TYPES,
  SUPPLIER_DOCUMENT_KINDS,
  SUPPLIER_STATUS,
  type SupplierBankAccount,
  type SupplierDetail,
  type SupplierDocument,
  type SupplierHistoryItem,
} from '@nexmind/contracts';
import {
  Badge,
  type BadgeTone,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ContractTable } from '@/components/contract-table';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatAddress, formatDate, formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { AskAiButton } from '@/components/ask-ai-button';
import { supplierChildAction, updateSupplier } from '../actions';
import { SupplierForm } from '../supplier-form';
import { BankDialog, ContactDialog, DocumentDialog } from './registry-dialogs';

export const metadata = { title: 'Fornecedor · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Fornecedor cadastrado.',
  salvo: 'Alterações salvas.',
  'contato-incluido': 'Contato incluído.',
  'contato-salvo': 'Contato alterado.',
  'contact-excluido': 'Contato excluído.',
  'conta-incluida': 'Dados bancários incluídos.',
  'conta-principal': 'Conta principal definida.',
  'bank-excluido': 'Dados bancários excluídos.',
  'documento-incluido': 'Documento incluído.',
  'documento-salvo': 'Documento alterado.',
  'document-excluido': 'Documento excluído.',
};

const SITUATION_TONE: Record<string, BadgeTone> = {
  valid: 'ok',
  expiring: 'warn',
  expired: 'critical',
  no_expiry: 'neutral',
  superseded: 'neutral',
};

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; revelar?: string }>;
}) {
  const [{ id }, { ok, revelar }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<SupplierDetail>(`/v1/suppliers/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const s = result.data;

  const canUpdate = can(me, 'contracts:supplier:update');
  const canDocs = can(me, 'contracts:supplier_document:manage');
  const canBankRead = can(me, 'contracts:supplier_bank:read');
  const canBankManage = can(me, 'contracts:supplier_bank:manage');
  const reveal = revelar === 'contas' && canBankRead;
  // a consulta dos números completos é auditada; o histórico vem depois para já mostrá-la
  const accounts = reveal
    ? await load(() =>
        api<{ items: SupplierBankAccount[] }>(
          `/v1/suppliers/${encodeURIComponent(id)}/bank-accounts?revelar=true`,
        ),
      )
    : null;
  const history = await load(() =>
    api<{ items: SupplierHistoryItem[] }>(`/v1/suppliers/${encodeURIComponent(id)}/history`),
  );
  const bankAccounts = accounts?.data?.items ?? s.bankAccounts;
  const current = s.documents.filter((d) => d.situation !== 'superseded');
  const superseded = s.documents.filter((d) => d.situation === 'superseded');

  const remove = (kind: 'contact' | 'bank' | 'document', childId: string, what: string) => (
    <ReasonAction
      action={supplierChildAction}
      fields={{ supplierId: s.id, kind, childId, op: 'remove' }}
      label="Excluir"
      title={`Excluir ${what}`}
      description="O registro sai do cadastro e fica no histórico do fornecedor."
      confirmLabel="Excluir"
      variant="danger"
    />
  );

  return (
    <>
      <PageHeader
        title={s.name}
        description={s.tradeName ?? PERSON_TYPES[s.personType]}
        action={<AskAiButton me={me} contextType="fornecedor" contextId={s.id} />}
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      {s.documentAlerts.expired + s.documentAlerts.expiring > 0 ? (
        <p
          role="status"
          className="mb-4 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-fg"
        >
          {s.documentAlerts.expired > 0
            ? `${s.documentAlerts.expired} certidão(ões) vencida(s). `
            : ''}
          {s.documentAlerts.expiring > 0
            ? `${s.documentAlerts.expiring} certidão(ões) a vencer. `
            : ''}
          <a href="#documentos" className="font-medium underline">
            Ver documentos
          </a>
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Dados" />
          <dl className="grid gap-3 p-5 text-sm">
            <DetailItem
              label="Documento"
              value={<span className="tabular-nums">{s.document}</span>}
            />
            <DetailItem
              label="Situação"
              value={
                <Badge tone={s.status === 'active' ? 'ok' : 'neutral'}>
                  {SUPPLIER_STATUS[s.status]}
                </Badge>
              }
            />
            <DetailItem label="Inscrição estadual" value={s.stateRegistration ?? '—'} />
            <DetailItem label="Inscrição municipal" value={s.municipalRegistration ?? '—'} />
            <DetailItem label="E-mail" value={s.email ?? '—'} />
            <DetailItem label="Telefone" value={s.phone ?? '—'} />
            <DetailItem label="Endereço" value={formatAddress(s) ?? '—'} />
            {s.notes ? <DetailItem label="Observações" value={s.notes} /> : null}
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

      <Card className="mt-6" id="documentos">
        <CardHeader
          title="Documentos e certidões"
          description="Certidões vencidas ou a vencer entram nos alertas do painel."
          action={canDocs ? <DocumentDialog supplierId={s.id} /> : null}
        />
        {current.length === 0 ? (
          <EmptyState title="Nenhum documento" />
        ) : (
          <DocumentTable docs={current} supplierId={s.id} canDocs={canDocs} remove={remove} />
        )}
        {superseded.length > 0 ? (
          <details className="border-t border-line">
            <summary className="cursor-pointer px-5 py-3 text-sm text-fg-muted">
              Documentos substituídos ({superseded.length})
            </summary>
            <DocumentTable docs={superseded} supplierId={s.id} canDocs={false} remove={remove} />
          </details>
        ) : null}
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card id="contatos">
          <CardHeader
            title="Contatos e representantes"
            action={canUpdate ? <ContactDialog supplierId={s.id} /> : null}
          />
          {s.contacts.length === 0 ? (
            <EmptyState title="Nenhum contato" />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {s.contacts.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-start justify-between gap-2 px-5 py-3"
                >
                  <div>
                    <p className="font-medium text-fg">
                      {c.name}
                      {c.jobTitle ? (
                        <span className="font-normal text-fg-muted"> · {c.jobTitle}</span>
                      ) : null}
                    </p>
                    <p className="text-xs text-fg-muted">
                      {[CONTACT_KINDS[c.kind], c.email, c.phone].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {canUpdate ? (
                    <div className="flex gap-1">
                      <ContactDialog supplierId={s.id} contact={c} />
                      {remove('contact', c.id, `o contato ${c.name}`)}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card id="contas">
          <CardHeader
            title="Dados bancários"
            description={
              reveal
                ? 'Números completos. Esta consulta foi registrada na auditoria.'
                : 'Números mascarados.'
            }
            action={
              <div className="flex flex-wrap gap-2">
                {canBankRead && bankAccounts.length > 0 ? (
                  <Link
                    href={
                      reveal
                        ? `/fornecedores/${s.id}#contas`
                        : `/fornecedores/${s.id}?revelar=contas#contas`
                    }
                    className="inline-flex h-9 items-center rounded-lg px-3 text-sm text-fg-muted hover:bg-hover"
                  >
                    {reveal ? 'Ocultar números' : 'Mostrar números'}
                  </Link>
                ) : null}
                {canBankManage ? <BankDialog supplierId={s.id} /> : null}
              </div>
            }
          />
          {accounts?.error ? (
            <div className="p-5">
              <Problem error={accounts.error} />
            </div>
          ) : bankAccounts.length === 0 ? (
            <EmptyState title="Nenhuma conta cadastrada" />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {bankAccounts.map((b) => (
                <li
                  key={b.id}
                  className="flex flex-wrap items-start justify-between gap-2 px-5 py-3"
                >
                  <div>
                    <p className="font-medium text-fg">
                      {b.bankCode}
                      {b.bankName ? ` · ${b.bankName}` : ''}
                      {b.isPrimary ? (
                        <span className="ml-2">
                          <Badge tone="info">Principal</Badge>
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-fg-muted tabular-nums">
                      {BANK_ACCOUNT_TYPES[b.accountType]} · Agência {b.branch} · Conta {b.account}
                      {b.pixKey ? ` · Pix ${b.pixKey}` : ''}
                    </p>
                  </div>
                  {canBankManage ? (
                    <div className="flex gap-1">
                      {b.isPrimary ? null : (
                        <ReasonAction
                          action={supplierChildAction}
                          fields={{ supplierId: s.id, kind: 'bank', childId: b.id, op: 'primary' }}
                          label="Tornar principal"
                          title="Tornar esta a conta principal"
                          description="Os pagamentos passam a usar esta conta."
                          confirmLabel="Confirmar"
                          variant="ghost"
                        />
                      )}
                      {remove('bank', b.id, 'os dados bancários')}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Histórico do cadastro" />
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
                <p className="text-fg">{AUDIT_ACTION_LABELS[h.action] ?? h.action}</p>
                <p className="text-xs text-fg-muted">
                  {formatDateTime(h.occurredAt)} · {h.actor ?? 'Sistema'}
                  {h.reason ? ` · Motivo: ${h.reason}` : ''}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {canUpdate ? (
        <Card className="mt-6">
          <CardHeader
            title="Editar fornecedor"
            description="O documento não muda depois do cadastro."
          />
          <div className="p-5">
            <SupplierForm action={updateSupplier} mode="edit" initial={s} />
          </div>
        </Card>
      ) : null}
    </>
  );
}

function DocumentTable({
  docs,
  supplierId,
  canDocs,
  remove,
}: {
  docs: SupplierDocument[];
  supplierId: string;
  canDocs: boolean;
  remove: (kind: 'document', id: string, what: string) => React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">Documentos do fornecedor</caption>
        <thead>
          <tr>
            <Th>Documento</Th>
            <Th>Validade</Th>
            <Th>Situação</Th>
            <Th>Arquivo</Th>
            {canDocs ? <Th className="text-right">Ações</Th> : null}
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <Td>
                <p className="font-medium">{SUPPLIER_DOCUMENT_KINDS[d.kind]}</p>
                <p className="text-xs text-fg-muted">
                  {[d.number && `nº ${d.number}`, d.issuer, d.description]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </p>
              </Td>
              <Td className="text-sm whitespace-nowrap">
                {d.validUntil ? formatDate(d.validUntil) : 'Sem validade'}
                {d.daysToExpire !== null && d.situation !== 'superseded' ? (
                  <p className="text-xs text-fg-muted">
                    {d.daysToExpire < 0
                      ? `vencida há ${-d.daysToExpire} dia(s)`
                      : `faltam ${d.daysToExpire} dia(s)`}
                  </p>
                ) : null}
              </Td>
              <Td>
                <Badge tone={SITUATION_TONE[d.situation] ?? 'neutral'}>
                  {DOCUMENT_SITUATIONS[d.situation]}
                </Badge>
              </Td>
              <Td className="text-sm">
                {d.file ? (
                  <a
                    href={`/fornecedores/documentos/${d.id}/arquivo`}
                    className="text-heading underline-offset-2 hover:underline"
                  >
                    {d.file.name}
                  </a>
                ) : (
                  <span className="text-fg-muted">Sem arquivo</span>
                )}
                {d.file ? (
                  <p className="text-xs text-fg-muted">{fileSize(d.file.sizeBytes)}</p>
                ) : null}
              </Td>
              {canDocs ? (
                <Td className="text-right">
                  <div className="flex justify-end gap-1">
                    <DocumentDialog supplierId={supplierId} document={d} />
                    {remove('document', d.id, SUPPLIER_DOCUMENT_KINDS[d.kind].toLowerCase())}
                  </div>
                </Td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
