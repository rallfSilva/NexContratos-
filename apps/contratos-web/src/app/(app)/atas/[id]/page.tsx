import {
  AGENCY_SPHERES,
  BIDDING_MODALITIES,
  LEGAL_REGIMES,
  PR_DOCUMENT_KINDS,
  PR_ITEM_STATUSES,
  PR_PARTY_KINDS,
  PR_PROCUREMENT_ORIGINS,
  PR_QUANTITY_ENTRY_KINDS,
  PR_RESERVE_KINDS,
  PR_ROLES,
  PR_STATUS_TRANSITIONS,
  PR_STATUSES,
  PR_SUPPLIER_POSITIONS,
  PR_SUPPLIER_STATUSES,
  PR_TERM_ENTRY_KINDS,
  type ExternalAgency,
  type Organization,
  type PrDerivedContract,
  type PrDocument,
  type PriceRegistrationDetail,
  type PrPartyBalance,
  type PrQuantityEntry,
  type PrRequestListResult,
  PR_REQUEST_STATUSES,
  PR_REQUEST_TRACKS,
  type SupplierList,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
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
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Warnings } from '@/components/finance-notes';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import {
  PR_ITEM_STATUS_TONE,
  PR_REQUEST_STATUS_TONE,
  PR_STATUS_ACTIONS,
  PR_STATUS_TONE,
  PR_SUPPLIER_STATUS_TONE,
  prEndsLabel,
} from '@/lib/atas-ui';
import { formatDay, formatMoney, formatQuantity } from '@/lib/contracts-ui';
import { warningList } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe, type Me } from '@/lib/me';
import { AskAiButton } from '@/components/ask-ai-button';
import { HistoryList } from '../../fiscalizacao/history-list';
import { prepareOperation } from '../../integracoes/pncp/actions';
import {
  cancelRegistrationDocument,
  changeRegistrationStatus,
  deleteRegistration,
  removeParty,
  removeRegistrationItem,
  removeRegistrationSupplier,
} from '../actions';
import {
  ExtensionDialog,
  ItemDialog,
  PartyDialog,
  RegistrationDocumentDialog,
  SupplierDialog,
} from './dialogs';

export const metadata = { title: 'Ata de registro de preços · NexContratos' };

const TABS = {
  dados: 'Dados da ata',
  participantes: 'Participantes',
  fornecedores: 'Fornecedores',
  itens: 'Itens e saldos',
  pedidos: 'Pedidos',
  contratacoes: 'Contratações',
  documentos: 'Documentos',
  historico: 'Histórico',
} as const;
type Tab = keyof typeof TABS;

const OK: Record<string, string> = {
  criada: 'Rascunho da ata registrado. Agora inclua participantes, fornecedores e itens.',
  salva: 'Alterações salvas.',
  prorrogada: 'Prorrogação registrada.',
  'situacao-vigente': 'A ata entrou em vigor.',
  'situacao-suspensa': 'Ata suspensa.',
  'situacao-encerrada': 'Ata encerrada.',
  'situacao-cancelada': 'Ata cancelada.',
  'parte-incluida': 'Órgão incluído na ata.',
  'parte-excluida': 'Órgão retirado da ata.',
  'fornecedor-incluido': 'Fornecedor incluído na ata.',
  'fornecedor-excluido': 'Fornecedor retirado da ata.',
  'item-incluido': 'Item incluído.',
  'item-salvo': 'Item alterado.',
  'item-excluido': 'Item excluído.',
  documento: 'Documento anexado.',
  versao: 'Nova versão do documento anexada.',
  'documento-cancelado': 'Documento cancelado.',
};

const okMessage = (ok?: string) => {
  if (!ok) return null;
  const imported = /^importados-(\d+)$/.exec(ok);
  if (imported) return `${imported[1]} item(ns) importado(s).`;
  return OK[ok] ?? null;
};

const dash = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : String(v);

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words text-fg">{children}</dd>
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>;
}

export default async function RegistrationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aba?: string; ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<PriceRegistrationDetail>(`/v1/price-registrations/${encodeURIComponent(id)}`)),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const pr = result.data;
  const tab: Tab = query.aba && query.aba in TABS ? (query.aba as Tab) : 'dados';
  const draft = pr.status === 'rascunho';
  const canUpdate = pr.permissions.update;
  const transitions = PR_STATUS_TRANSITIONS[pr.status];

  return (
    <>
      <PageHeader
        title={`Ata ${pr.number}`}
        description={`${PR_ROLES[pr.role]} · ${pr.managerAgency?.name ?? pr.organization.name}`}
        action={
          canUpdate ? (
            <div className="flex flex-wrap gap-2">
              <AskAiButton me={me} contextType="ata" contextId={pr.id} />
              <Link href={`/atas/${pr.id}/editar`} className={buttonClass('secondary')}>
                Editar dados
              </Link>
              {pr.status === 'vigente' || pr.status === 'suspensa' ? (
                <ExtensionDialog
                  registrationId={pr.id}
                  endsOn={pr.endsOn}
                  maxEndsOn={pr.maxEndsOn}
                />
              ) : null}
              {transitions.map((s) => (
                <ReasonAction
                  key={s}
                  action={changeRegistrationStatus}
                  fields={{ id: pr.id, status: s }}
                  label={PR_STATUS_ACTIONS[s]}
                  title={`${PR_STATUS_ACTIONS[s]}: ata ${pr.number}`}
                  description={
                    s === 'vigente' && draft
                      ? 'A ata passa a valer: quantidades e preços viram lançamentos dos livros de saldo.'
                      : 'Informe o motivo. A mudança fica no histórico da ata.'
                  }
                  confirmLabel={PR_STATUS_ACTIONS[s]}
                  variant={s === 'vigente' ? 'primary' : s === 'cancelada' ? 'danger' : 'secondary'}
                />
              ))}
              {draft ? (
                <ReasonAction
                  action={deleteRegistration}
                  fields={{ id: pr.id }}
                  label="Excluir rascunho"
                  title={`Excluir o rascunho da ata ${pr.number}`}
                  description="O rascunho sai da lista. Atas em vigor são encerradas ou canceladas."
                  confirmLabel="Excluir"
                  variant="ghost"
                  needsReason={false}
                />
              ) : null}
            </div>
          ) : (
            <AskAiButton me={me} contextType="ata" contextId={pr.id} />
          )
        }
      />
      <Flash message={okMessage(query.ok)} />
      <Warnings items={warningList(query.aviso)} />

      <div className="mb-5 flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={PR_STATUS_TONE[pr.status]}>{PR_STATUSES[pr.status]}</Badge>
        <span className="tabular-nums text-fg-muted">
          Vigência {formatDay(pr.startsOn)} a {formatDay(pr.endsOn)}
        </span>
        {pr.allowsAccession ? null : <Badge tone="neutral">Não admite adesão</Badge>}
      </div>

      {draft ? <DraftSteps pr={pr} /> : null}

      <nav aria-label="Seções da ata" className="mb-5 overflow-x-auto border-b border-line">
        <ul className="flex gap-1 text-sm">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <li key={t}>
              <Link
                href={t === 'dados' ? `/atas/${pr.id}` : `/atas/${pr.id}?aba=${t}`}
                aria-current={t === tab ? 'page' : undefined}
                className={`inline-block border-b-2 px-3 py-2 whitespace-nowrap ${
                  t === tab
                    ? 'border-primary font-medium text-fg'
                    : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {TABS[t]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === 'dados' ? (
        <DataTab
          pr={pr}
          pncpPrepare={
            can(me, 'contracts:pncp:prepare') &&
            me.modules.includes('contracts.pncp') &&
            pr.role === 'gerenciador' &&
            !pr.pncpControlNumber
          }
        />
      ) : null}
      {tab === 'participantes' ? <PartiesTab pr={pr} /> : null}
      {tab === 'fornecedores' ? <SuppliersTab pr={pr} /> : null}
      {tab === 'itens' ? <ItemsTab pr={pr} /> : null}
      {tab === 'pedidos' ? (
        <RequestsTab pr={pr} canCreate={can(me, 'contracts:pr_request:create')} />
      ) : null}
      {tab === 'contratacoes' ? <ContractsTab pr={pr} /> : null}
      {tab === 'documentos' ? <DocumentsTab pr={pr} me={me} /> : null}
      {tab === 'historico' ? (
        pr.history.length ? (
          <HistoryList entries={pr.history} labels={PR_STATUSES} createdLabel="Ata cadastrada" />
        ) : (
          <EmptyState title="Sem registros no histórico" />
        )
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ cadastro em etapas
function DraftSteps({ pr }: { pr: PriceRegistrationDetail }) {
  const titular = pr.suppliers.some((s) => s.position === 'titular');
  const steps: { label: string; done: boolean; href: string }[] = [
    { label: 'Dados gerais', done: true, href: `/atas/${pr.id}` },
    {
      label: 'Órgãos (gerenciador e participantes)',
      done: pr.parties.some((p) => p.kind === 'gerenciador'),
      href: `/atas/${pr.id}?aba=participantes`,
    },
    { label: 'Fornecedores', done: titular, href: `/atas/${pr.id}?aba=fornecedores` },
    {
      label: 'Itens e distribuição',
      done: pr.items.length > 0,
      href: `/atas/${pr.id}?aba=itens`,
    },
    { label: 'Entrada em vigor', done: false, href: `/atas/${pr.id}` },
  ];
  return (
    <Card className="mb-5" data-testid="draft-steps">
      <CardHeader
        title="Cadastro em etapas"
        description="A ata está em rascunho. Complete as etapas e use “Pôr em vigor”."
      />
      <ol className="grid gap-2 p-5 text-sm sm:grid-cols-5">
        {steps.map((s, i) => (
          <li key={s.label}>
            <Link
              href={s.href}
              className={`block rounded-lg border px-3 py-2 ${
                s.done ? 'border-ok-line bg-ok-soft text-ok-fg' : 'border-line text-fg-muted'
              }`}
            >
              {i + 1}. {s.label}
              <span className="sr-only">{s.done ? ' (concluída)' : ' (pendente)'}</span>
            </Link>
          </li>
        ))}
      </ol>
      {pr.activationIssues.length > 0 ? (
        <div className="border-t border-line p-5 text-sm">
          <p className="font-medium text-fg">Falta para entrar em vigor:</p>
          <ul
            className="mt-1 list-disc space-y-0.5 pl-5 text-fg-muted"
            data-testid="activation-issues"
          >
            {pr.activationIssues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="border-t border-line p-5 text-sm text-ok-fg">
          Tudo pronto: a ata já pode entrar em vigor.
        </p>
      )}
    </Card>
  );
}

// --------------------------------------------------------------------------- dados
function DataTab({ pr, pncpPrepare }: { pr: PriceRegistrationDetail; pncpPrepare: boolean }) {
  const items = pr.items;
  const total = (pick: (i: (typeof items)[number]) => string) =>
    items.reduce((t, i) => t + Number(pick(i)) * Number(i.unitPrice ?? 0), 0);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Identificação" />
        <Facts>
          <Item label="Número">{pr.number}</Item>
          <Item label="Ano">{pr.year}</Item>
          <Item label="Papel do órgão">{PR_ROLES[pr.role]}</Item>
          <Item label="Entidade">{pr.organization.name}</Item>
          <Item label="Órgão gerenciador">
            {pr.managerAgency
              ? `${pr.managerAgency.name} (${[AGENCY_SPHERES[pr.managerAgency.sphere], pr.managerAgency.uf].filter(Boolean).join(' · ')})`
              : pr.organization.name}
          </Item>
          <Item label="Processo">{dash(pr.processNumber)}</Item>
        </Facts>
        <div className="border-t border-line p-5 text-sm">
          <p className="text-fg-muted">Objeto</p>
          <p className="mt-0.5 font-medium whitespace-pre-line text-fg">{pr.object}</p>
        </div>
      </Card>
      <Card>
        <CardHeader title="Licitação e fundamento" />
        <Facts>
          <Item label="Origem">{PR_PROCUREMENT_ORIGINS[pr.procurementOrigin]}</Item>
          <Item label="Modalidade">
            {pr.biddingModality
              ? (BIDDING_MODALITIES[pr.biddingModality as keyof typeof BIDDING_MODALITIES] ??
                pr.biddingModality)
              : '—'}
          </Item>
          <Item label="Licitação">
            {pr.biddingNumber
              ? `${pr.biddingNumber}${pr.biddingYear ? `/${pr.biddingYear}` : ''}`
              : '—'}
          </Item>
          <Item label="Critério de julgamento">{dash(pr.judgmentCriterion)}</Item>
          <Item label="Regime jurídico">
            {LEGAL_REGIMES[pr.legalRegime as keyof typeof LEGAL_REGIMES] ?? pr.legalRegime}
          </Item>
          <Item label="Regulamento">{dash(pr.regulation)}</Item>
          <Item label="IRP">
            {pr.irpNumber ?? '—'}
            {pr.irpStartsOn ? (
              <span className="block text-xs text-fg-muted">
                {formatDay(pr.irpStartsOn)} a {formatDay(pr.irpEndsOn)}
              </span>
            ) : null}
          </Item>
        </Facts>
      </Card>
      <Card>
        <CardHeader title="Vigência e publicação" />
        <Facts>
          <Item label="Assinatura">{formatDay(pr.signedOn)}</Item>
          <Item label="Publicação no PNCP">{formatDay(pr.pncpPublishedOn)}</Item>
          <Item label="Vigência">
            <span className="tabular-nums">
              {formatDay(pr.startsOn)} a {formatDay(pr.endsOn)}
            </span>
            {pr.status === 'vigente' ? (
              <span className="block text-xs text-fg-muted">
                {prEndsLabel(
                  Math.round(
                    (Date.parse(`${pr.endsOn}T00:00:00Z`) -
                      Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) /
                      86_400_000,
                  ),
                )}
              </span>
            ) : null}
          </Item>
          <Item label="Prorrogação máxima">{formatDay(pr.maxEndsOn)}</Item>
          <Item label="Adesão de não participantes">
            {pr.allowsAccession ? 'Admite' : 'Não admite'}
          </Item>
          <Item label="PNCP">
            {pr.pncpUrl ? (
              <a
                href={pr.pncpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {pr.pncpControlNumber ?? 'Abrir no PNCP'}
              </a>
            ) : (
              dash(pr.pncpControlNumber)
            )}
            {pncpPrepare ? (
              <ActionForm
                action={prepareOperation}
                hidden={{ recordType: 'ata', priceRegistrationId: pr.id }}
                submitLabel="Preparar publicação no PNCP"
                variant="secondary"
                className="mt-2"
              />
            ) : null}
          </Item>
          {pr.showValues ? (
            <>
              <Item label="Valor registrado">
                <span className="tabular-nums">
                  {formatMoney(total((i) => i.registeredQuantity).toFixed(2))}
                </span>
              </Item>
              <Item label="Valor disponível">
                <span className="tabular-nums">
                  {formatMoney(total((i) => i.balance.available).toFixed(2))}
                </span>
              </Item>
            </>
          ) : null}
          {pr.statusReason && pr.status !== 'vigente' ? (
            <Item label="Motivo da situação">{pr.statusReason}</Item>
          ) : null}
          {pr.notes ? <Item label="Observações">{pr.notes}</Item> : null}
        </Facts>
        {pr.terms.length > 0 ? (
          <Table>
            <caption className="sr-only">Livro de vigência</caption>
            <thead>
              <tr>
                <Th>Lançamento</Th>
                <Th>Vigência até</Th>
                <Th>Data</Th>
                <Th>Justificativa</Th>
              </tr>
            </thead>
            <tbody>
              {pr.terms.map((t) => (
                <tr key={t.id}>
                  <Td>{PR_TERM_ENTRY_KINDS[t.kind]}</Td>
                  <Td className="tabular-nums">{formatDay(t.endsOn)}</Td>
                  <Td className="tabular-nums">{formatDay(t.effectiveOn)}</Td>
                  <Td>{t.justification ?? t.reason ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------- participantes
async function PartiesTab({ pr }: { pr: PriceRegistrationDetail }) {
  const canManage = pr.permissions.manageParties && pr.status === 'rascunho';
  let orgs: { id: string; name: string }[] = [];
  let agencies: { id: string; name: string }[] = [];
  if (canManage) {
    const [o, a] = await Promise.all([
      load(() => api<{ items: Organization[] }>('/v1/organizations')),
      load(() => api<{ items: ExternalAgency[] }>('/v1/external-agencies?active=true')),
    ]);
    orgs = (o.data?.items ?? [])
      .filter((x) => x.status === 'active')
      .map((x) => ({ id: x.id, name: x.name }));
    agencies = (a.data?.items ?? []).map((x) => ({ id: x.id, name: x.name }));
  }
  return (
    <Card>
      <CardHeader
        title="Órgãos da ata"
        description="Gerenciador, participantes da IRP e aderentes (não participantes)."
        {...(canManage
          ? { action: <PartyDialog registrationId={pr.id} orgs={orgs} agencies={agencies} /> }
          : {})}
      />
      {pr.parties.length === 0 ? (
        <EmptyState title="Nenhum órgão na ata" />
      ) : (
        <Table data-testid="parties">
          <caption className="sr-only">Órgãos da ata</caption>
          <thead>
            <tr>
              <Th>Órgão</Th>
              <Th>Participação</Th>
              <Th>Esfera</Th>
              <Th>Ingresso</Th>
              {canManage ? <Th className="sr-only">Ações</Th> : null}
            </tr>
          </thead>
          <tbody>
            {pr.parties.map((p) => (
              <tr key={p.id}>
                <Td>
                  <p className="font-medium text-fg">{p.name}</p>
                  <p className="text-xs text-fg-subtle">
                    {p.organizationId ? 'Entidade do órgão' : 'Órgão externo'}
                    {p.active ? '' : ' · inativo'}
                  </p>
                </Td>
                <Td>{PR_PARTY_KINDS[p.kind]}</Td>
                <Td>{p.sphere ? `${AGENCY_SPHERES[p.sphere]}${p.uf ? ` · ${p.uf}` : ''}` : '—'}</Td>
                <Td className="tabular-nums">{formatDay(p.joinedOn)}</Td>
                {canManage ? (
                  <Td>
                    <ReasonAction
                      action={removeParty}
                      fields={{ id: pr.id, partyId: p.id }}
                      label="Retirar"
                      title={`Retirar ${p.name} da ata`}
                      description="A distribuição de quantidades deste órgão também sai."
                      confirmLabel="Retirar"
                      variant="ghost"
                      needsReason={false}
                    />
                  </Td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

// -------------------------------------------------------------------- fornecedores
async function SuppliersTab({ pr }: { pr: PriceRegistrationDetail }) {
  const canManage = pr.permissions.manageItems && pr.status === 'rascunho';
  const suppliers = canManage
    ? ((await load(() => api<SupplierList>('/v1/suppliers?situacao=active&limit=200'))).data
        ?.items ?? [])
    : [];
  return (
    <Card>
      <CardHeader
        title="Fornecedores registrados"
        description="Titulares e cadastro de reserva, pela ordem de classificação."
        {...(canManage
          ? {
              action: (
                <SupplierDialog
                  registrationId={pr.id}
                  suppliers={suppliers.map((s) => ({
                    id: s.id,
                    name: s.name,
                    document: s.document,
                  }))}
                />
              ),
            }
          : {})}
      />
      {pr.suppliers.length === 0 ? (
        <EmptyState title="Nenhum fornecedor na ata" />
      ) : (
        <Table data-testid="registration-suppliers">
          <caption className="sr-only">Fornecedores da ata</caption>
          <thead>
            <tr>
              <Th>Fornecedor</Th>
              <Th>Posição</Th>
              <Th className="text-right">Classificação</Th>
              <Th>Assinatura</Th>
              <Th>Situação</Th>
              {canManage ? <Th className="sr-only">Ações</Th> : null}
            </tr>
          </thead>
          <tbody>
            {pr.suppliers.map((s) => (
              <tr key={s.id}>
                <Td>
                  <Link
                    href={`/fornecedores/${s.supplierId}`}
                    className="text-primary hover:underline"
                  >
                    {s.name}
                  </Link>
                  <p className="text-xs tabular-nums text-fg-subtle">{s.document}</p>
                </Td>
                <Td>
                  {PR_SUPPLIER_POSITIONS[s.position]}
                  {s.reserveKind ? (
                    <p className="text-xs text-fg-subtle">{PR_RESERVE_KINDS[s.reserveKind]}</p>
                  ) : null}
                </Td>
                <Td className="text-right tabular-nums">{s.classification}º</Td>
                <Td className="tabular-nums">{formatDay(s.signedOn)}</Td>
                <Td>
                  <Badge tone={PR_SUPPLIER_STATUS_TONE[s.status]}>
                    {PR_SUPPLIER_STATUSES[s.status]}
                  </Badge>
                  {s.statusReason ? (
                    <p className="text-xs text-fg-subtle">{s.statusReason}</p>
                  ) : null}
                </Td>
                {canManage ? (
                  <Td>
                    <ReasonAction
                      action={removeRegistrationSupplier}
                      fields={{ id: pr.id, rowId: s.id }}
                      label="Retirar"
                      title={`Retirar ${s.name} da ata`}
                      description="Só no rascunho e sem itens ligados ao fornecedor."
                      confirmLabel="Retirar"
                      variant="ghost"
                      needsReason={false}
                    />
                  </Td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

// --------------------------------------------------------------------- itens e saldos
async function ItemsTab({ pr }: { pr: PriceRegistrationDetail }) {
  const canManage = pr.permissions.manageItems && pr.status === 'rascunho';
  const [balances, entries] = await Promise.all([
    load(() => api<{ items: PrPartyBalance[] }>(`/v1/price-registrations/${pr.id}/balances`)),
    load(() =>
      api<{ items: PrQuantityEntry[] }>(`/v1/price-registrations/${pr.id}/quantity-entries`),
    ),
  ]);
  const itemNumber = new Map(pr.items.map((i) => [i.id, i.number]));
  const partyName = new Map(pr.parties.map((p) => [p.id, p.name]));
  const nextNumber = Math.max(0, ...pr.items.map((i) => i.number)) + 1;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Itens registrados"
          description={
            canManage
              ? 'No rascunho os itens podem ser incluídos, alterados, excluídos e importados.'
              : 'Quantidade e preço mudam só pelos procedimentos (remanejamento, revisão, cancelamento).'
          }
          {...(canManage
            ? {
                action: (
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/atas/${pr.id}/importar`} className={buttonClass('secondary')}>
                      Importar planilha
                    </Link>
                    <ItemDialog
                      registrationId={pr.id}
                      suppliers={pr.suppliers}
                      parties={pr.parties}
                      nextNumber={nextNumber}
                    />
                  </div>
                ),
              }
            : {})}
        />
        {pr.items.length === 0 ? (
          <EmptyState
            title="Ata sem itens"
            description="Inclua os itens um a um ou importe uma planilha CSV ou XLSX."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table data-testid="registration-items">
              <caption className="sr-only">Itens e saldos da ata</caption>
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>Descrição</Th>
                  <Th>Unidade</Th>
                  <Th className="text-right">Registrada</Th>
                  <Th className="text-right">Reservada</Th>
                  <Th className="text-right">Contratada</Th>
                  <Th className="text-right">Disponível</Th>
                  {pr.showValues ? <Th className="text-right">Preço unitário</Th> : null}
                  <Th>Situação</Th>
                  {canManage ? <Th className="sr-only">Ações</Th> : null}
                </tr>
              </thead>
              <tbody>
                {pr.items.map((i) => (
                  <tr key={i.id}>
                    <Td className="tabular-nums">
                      {i.number}
                      {i.lot ? <p className="text-xs text-fg-subtle">lote {i.lot}</p> : null}
                    </Td>
                    <Td className="max-w-md">
                      {i.description}
                      <p className="text-xs text-fg-subtle">
                        {[i.supplierName, i.brand, i.catalogCode].filter(Boolean).join(' · ')}
                      </p>
                    </Td>
                    <Td>{i.unit}</Td>
                    <Td className="text-right tabular-nums">
                      {formatQuantity(i.registeredQuantity)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatQuantity(i.balance.reserved)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatQuantity(i.balance.consumed)}
                    </Td>
                    <Td
                      className="text-right font-medium tabular-nums"
                      data-testid="item-available"
                    >
                      {formatQuantity(i.balance.available)}
                    </Td>
                    {pr.showValues ? (
                      <Td className="text-right tabular-nums">{formatMoney(i.unitPrice)}</Td>
                    ) : null}
                    <Td>
                      <Badge tone={PR_ITEM_STATUS_TONE[i.status]}>
                        {PR_ITEM_STATUSES[i.status]}
                      </Badge>
                    </Td>
                    {canManage ? (
                      <Td>
                        <div className="flex justify-end gap-1">
                          <ItemDialog
                            registrationId={pr.id}
                            suppliers={pr.suppliers}
                            parties={pr.parties}
                            item={i}
                            nextNumber={nextNumber}
                          />
                          <ReasonAction
                            action={removeRegistrationItem}
                            fields={{ id: pr.id, itemId: i.id }}
                            label="Excluir"
                            title={`Excluir o item ${i.number}`}
                            description="Só no rascunho. Depois da entrada em vigor, o item sai por cancelamento."
                            confirmLabel="Excluir item"
                            variant="ghost"
                            needsReason={false}
                          />
                        </div>
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Saldo por órgão"
          description="Quantidade distribuída a cada órgão, reservas de adesão e contratações."
        />
        {balances.error ? (
          <Problem error={balances.error} />
        ) : balances.data.items.length === 0 ? (
          <EmptyState
            title="Sem saldos lançados"
            description="Os saldos nascem quando a ata entra em vigor."
          />
        ) : (
          <Table data-testid="party-balances">
            <caption className="sr-only">Saldo de cada item por órgão</caption>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Órgão</Th>
                <Th className="text-right">Distribuída</Th>
                <Th className="text-right">Reservada</Th>
                <Th className="text-right">Contratada</Th>
                <Th className="text-right">Disponível</Th>
              </tr>
            </thead>
            <tbody>
              {balances.data.items.map((b) => (
                <tr key={`${b.itemId}-${b.partyId}`}>
                  <Td className="tabular-nums">{itemNumber.get(b.itemId) ?? '—'}</Td>
                  <Td>{partyName.get(b.partyId) ?? '—'}</Td>
                  <Td className="text-right tabular-nums">{formatQuantity(b.distributed)}</Td>
                  <Td className="text-right tabular-nums">{formatQuantity(b.reserved)}</Td>
                  <Td className="text-right tabular-nums">{formatQuantity(b.consumed)}</Td>
                  <Td className="text-right font-medium tabular-nums">
                    {formatQuantity(b.available)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Movimentações de quantidade"
          description="Livro somente de inserção: nenhum lançamento é editado ou apagado."
        />
        {entries.error ? (
          <Problem error={entries.error} />
        ) : entries.data.items.length === 0 ? (
          <EmptyState title="Nenhuma movimentação" />
        ) : (
          <Table data-testid="quantity-entries">
            <caption className="sr-only">Movimentações de quantidade</caption>
            <thead>
              <tr>
                <Th>Data</Th>
                <Th>Item</Th>
                <Th>Órgão</Th>
                <Th>Lançamento</Th>
                <Th className="text-right">Quantidade</Th>
                <Th>Origem</Th>
              </tr>
            </thead>
            <tbody>
              {entries.data.items.map((e) => (
                <tr key={e.id}>
                  <Td className="tabular-nums">{formatDay(e.effectiveOn)}</Td>
                  <Td className="tabular-nums">{e.itemNumber}</Td>
                  <Td>{e.partyName}</Td>
                  <Td>{PR_QUANTITY_ENTRY_KINDS[e.kind]}</Td>
                  <Td className="text-right tabular-nums">{formatQuantity(e.quantity)}</Td>
                  <Td>
                    {e.contractId ? (
                      <Link
                        href={`/contratos/${e.contractId}`}
                        className="text-primary hover:underline"
                      >
                        Contrato {e.contractNumber}
                      </Link>
                    ) : (
                      (e.reason ?? '—')
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------- pedidos
type Gate = (pr: PriceRegistrationDetail) => boolean;
const NEW_REQUESTS: { tipo: string; label: string; when: Gate }[] = [
  {
    tipo: 'adesao',
    label: 'Pedir adesão',
    when: (pr) => pr.role !== 'participante' && pr.allowsAccession,
  },
  { tipo: 'remanejamento', label: 'Remanejamento', when: (pr) => pr.role === 'gerenciador' },
  { tipo: 'revisao', label: 'Revisão de preço', when: (pr) => pr.role === 'gerenciador' },
  {
    tipo: 'cancelamento',
    label: 'Cancelamento de registro',
    when: (pr) => pr.role === 'gerenciador',
  },
];

async function RequestsTab({ pr, canCreate }: { pr: PriceRegistrationDetail; canCreate: boolean }) {
  const result = await load(() =>
    api<PrRequestListResult>(`/v1/pr-requests?priceRegistrationId=${pr.id}&pageSize=200`),
  );
  const open = pr.status === 'vigente';
  const actions = canCreate && open ? NEW_REQUESTS.filter((n) => n.when(pr)) : [];
  return (
    <Card>
      <CardHeader
        title="Pedidos da ata"
        description="Adesões, remanejamentos, revisões de preço e cancelamentos."
        {...(actions.length
          ? {
              action: (
                <div className="flex flex-wrap gap-2">
                  {actions.map((a) => (
                    <Link
                      key={a.tipo}
                      href={`/atas/${pr.id}/pedido?tipo=${a.tipo}`}
                      className={buttonClass('secondary')}
                    >
                      {a.label}
                    </Link>
                  ))}
                </div>
              ),
            }
          : {})}
      />
      {result.error ? (
        <Problem error={result.error} />
      ) : result.data.items.length === 0 ? (
        <EmptyState
          title="Nenhum pedido"
          {...(open ? {} : { description: 'Pedidos só se abrem com a ata vigente.' })}
        />
      ) : (
        <Table data-testid="registration-requests">
          <caption className="sr-only">Pedidos da ata</caption>
          <thead>
            <tr>
              <Th>Pedido</Th>
              <Th>Órgão</Th>
              <Th>Data</Th>
              <Th>Situação</Th>
            </tr>
          </thead>
          <tbody>
            {result.data.items.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link
                    href={`/atas/pedidos/${r.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {PR_REQUEST_TRACKS[r.track]} {r.number}/{r.year}
                  </Link>
                  <p className="line-clamp-1 text-xs text-fg-subtle">{r.description}</p>
                </Td>
                <Td>{r.partyName ?? '—'}</Td>
                <Td className="tabular-nums">{formatDay(r.requestedOn)}</Td>
                <Td>
                  <Badge tone={PR_REQUEST_STATUS_TONE[r.status]}>
                    {PR_REQUEST_STATUSES[r.status]}
                  </Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------- contratações
async function ContractsTab({ pr }: { pr: PriceRegistrationDetail }) {
  const result = await load(() =>
    api<{ items: PrDerivedContract[] }>(`/v1/price-registrations/${pr.id}/contracts`),
  );
  if (result.error) return <Problem error={result.error} />;
  const rows = result.data.items;
  return (
    <Card>
      <CardHeader
        title="Contratações decorrentes"
        description="Contratos ligados à ata, com o valor contratado, empenhado, liquidado e pago."
      />
      {rows.length === 0 ? (
        <EmptyState
          title="Nenhum contrato ligado à ata"
          description="Na página do contrato, ligue-o à ata e aos itens registrados."
        />
      ) : (
        <div className="overflow-x-auto">
          <Table data-testid="derived-contracts">
            <caption className="sr-only">Contratos decorrentes da ata</caption>
            <thead>
              <tr>
                <Th>Contrato</Th>
                <Th>Órgão</Th>
                <Th>Fornecedor</Th>
                <Th>Início</Th>
                {pr.showValues ? (
                  <>
                    <Th className="text-right">Contratado</Th>
                    <Th className="text-right">Empenhado</Th>
                    <Th className="text-right">Liquidado</Th>
                    <Th className="text-right">Pago</Th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link
                      href={`/contratos/${c.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {c.number}
                    </Link>
                    {c.warnings.map((w) => (
                      <p key={w} className="text-xs text-warn-fg">
                        {w}
                      </p>
                    ))}
                  </Td>
                  <Td>{c.partyName ?? c.organizationName}</Td>
                  <Td>{c.supplierName}</Td>
                  <Td className="tabular-nums">{formatDay(c.startsOn)}</Td>
                  {pr.showValues ? (
                    <>
                      <Td className="text-right tabular-nums">{formatMoney(c.contractedValue)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(c.committedValue)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(c.liquidatedValue)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(c.paidValue)}</Td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------- documentos
const DOC_TONE = { current: 'ok', superseded: 'neutral', cancelled: 'critical' } as const;
const DOC_STATUS = { current: 'Vigente', superseded: 'Substituído', cancelled: 'Cancelado' };

async function DocumentsTab({ pr, me }: { pr: PriceRegistrationDetail; me: Me }) {
  const result = await load(() =>
    api<{ items: PrDocument[] }>(`/v1/price-registrations/${pr.id}/documents?todas=true`),
  );
  if (result.error) return <Problem error={result.error} />;
  const canManage = can(me, 'contracts:document:manage');
  const docs = result.data.items;
  return (
    <Card>
      <CardHeader
        title="Documentos da ata"
        description="Ata assinada, edital, publicações e documentos dos procedimentos. Versões anteriores ficam guardadas."
        {...(canManage ? { action: <RegistrationDocumentDialog registrationId={pr.id} /> } : {})}
      />
      {docs.length === 0 ? (
        <EmptyState title="Nenhum documento anexado" />
      ) : (
        <Table data-testid="registration-documents">
          <caption className="sr-only">Documentos da ata</caption>
          <thead>
            <tr>
              <Th>Documento</Th>
              <Th>Tipo</Th>
              <Th>Data</Th>
              <Th>Situação</Th>
              <Th>Enviado</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <Td>
                  <a
                    href={`/atas/documentos/${d.id}/arquivo`}
                    className="font-medium text-primary hover:underline"
                  >
                    {d.title}
                  </a>
                  <p className="text-xs text-fg-subtle">
                    versão {d.version} · {d.file.name}
                    {d.publicationVehicle ? ` · ${d.publicationVehicle}` : ''}
                    {d.requestId ? ' · procedimento' : ''}
                  </p>
                </Td>
                <Td>{PR_DOCUMENT_KINDS[d.kind]}</Td>
                <Td className="tabular-nums">{formatDay(d.documentDate)}</Td>
                <Td>
                  <Badge tone={DOC_TONE[d.status]}>{DOC_STATUS[d.status]}</Badge>
                  {d.statusReason ? (
                    <p className="text-xs text-fg-subtle">{d.statusReason}</p>
                  ) : null}
                </Td>
                <Td>
                  {d.createdBy ?? '—'}
                  <p className="text-xs text-fg-subtle">{formatDateTime(d.createdAt)}</p>
                </Td>
                <Td>
                  {canManage && d.status === 'current' ? (
                    <div className="flex justify-end gap-1">
                      <RegistrationDocumentDialog registrationId={pr.id} replaces={d} />
                      <ReasonAction
                        action={cancelRegistrationDocument}
                        fields={{ id: pr.id, documentId: d.id }}
                        label="Cancelar"
                        title={`Cancelar "${d.title}"`}
                        description="Use para documento lançado por engano; a versão anterior volta a valer."
                        confirmLabel="Cancelar documento"
                        variant="ghost"
                      />
                    </div>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
