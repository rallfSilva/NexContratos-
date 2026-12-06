import {
  PNCP_ENVIRONMENT_LABELS,
  PNCP_IMPORT_STATUSES,
  type Organization,
  type PncpEnvironmentName,
  type PncpImportCandidate,
  type PncpPublishedList,
  type PncpPurchaseLookup,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { formatCnpj, formatDate } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { IMPORT_TONE } from '@/lib/pncp-ui';
import { contractFormOptions } from '../../../contratos/form-data';
import { importContracts } from '../actions';

export const metadata = { title: 'Consulta ao PNCP · NexContratos' };

interface Search {
  modo?: string;
  cnpj?: string;
  ano?: string;
  seq?: string;
  organizationId?: string;
  from?: string;
  to?: string;
  page?: string;
}

/**
 * Consulta ao PNCP para vincular ou importar contratos já publicados: por contratação (número da
 * compra) ou por período de publicação de uma entidade do cliente (API de Consultas).
 */
export default async function PncpConsultaPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:pncp:consult') || !me.modules.includes('contracts.pncp')) {
    return <Denied />;
  }
  const mode = sp.modo === 'periodo' ? 'periodo' : 'contratacao';
  const orgs = await load(() => api<{ items: Organization[] }>('/v1/organizations'));
  if (orgs.error) return <Problem error={orgs.error} />;
  const active = orgs.data.items.filter((o) => o.status === 'active');

  return (
    <>
      <PageHeader
        title="Consulta ao PNCP"
        description="Encontre contratos já publicados no PNCP para vincular a um contrato existente ou importar como rascunho."
        action={
          <Link href="/integracoes/pncp/publicacoes" className={buttonClass('secondary')}>
            Central de publicações
          </Link>
        }
      />
      <nav className="mb-4 flex gap-2" aria-label="Forma de consulta">
        <Link
          href="/integracoes/pncp/consulta"
          className={buttonClass(mode === 'contratacao' ? 'primary' : 'secondary')}
        >
          Por contratação
        </Link>
        <Link
          href="/integracoes/pncp/consulta?modo=periodo"
          className={buttonClass(mode === 'periodo' ? 'primary' : 'secondary')}
        >
          Por período
        </Link>
      </nav>
      <div className="space-y-6">
        {mode === 'contratacao' ? (
          <PurchaseSearch sp={sp} orgs={active} />
        ) : (
          <PeriodSearch sp={sp} orgs={active} />
        )}
      </div>
    </>
  );
}

async function PurchaseSearch({ sp, orgs }: { sp: Search; orgs: Organization[] }) {
  const ready = sp.cnpj && sp.ano && sp.seq;
  const result = ready
    ? await load(() =>
        api<PncpPurchaseLookup>(
          `/v1/pncp/purchases/${encodeURIComponent(sp.cnpj!.replace(/\D/g, ''))}/${encodeURIComponent(sp.ano!)}/${encodeURIComponent(sp.seq!)}`,
        ),
      )
    : null;
  return (
    <>
      <Card>
        <CardHeader
          title="Contratação"
          description="Informe o CNPJ do órgão, o ano e o número sequencial da compra (parte do número de controle, como 00000000000000-1-000123/2026)."
        />
        <form className="grid gap-4 p-5 sm:grid-cols-4" method="get">
          <Field label="CNPJ do órgão" htmlFor="cnpj">
            <input
              id="cnpj"
              name="cnpj"
              list="pncp-orgs"
              defaultValue={sp.cnpj ?? ''}
              className={inputClass}
              required
            />
            <datalist id="pncp-orgs">
              {orgs.map((o) => (
                <option key={o.id} value={o.cnpj}>
                  {o.name}
                </option>
              ))}
            </datalist>
          </Field>
          <Field label="Ano" htmlFor="ano">
            <input
              id="ano"
              name="ano"
              inputMode="numeric"
              defaultValue={sp.ano ?? ''}
              className={inputClass}
              required
            />
          </Field>
          <Field label="Sequencial" htmlFor="seq">
            <input
              id="seq"
              name="seq"
              inputMode="numeric"
              defaultValue={sp.seq ?? ''}
              className={inputClass}
              required
            />
          </Field>
          <div className="flex items-end">
            <button type="submit" className={buttonClass('primary')}>
              Consultar
            </button>
          </div>
        </form>
      </Card>
      {result?.error ? <Problem error={result.error} /> : null}
      {result?.data ? (
        <>
          <Card>
            <CardHeader
              title={result.data.purchase.object ?? 'Contratação'}
              description={`${result.data.purchase.controlNumber} · ${PNCP_ENVIRONMENT_LABELS[result.data.environment]}`}
            />
            <dl className="grid gap-4 p-5 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-fg-muted">Órgão</dt>
                <dd>
                  {result.data.purchase.organizationName ?? formatCnpj(result.data.purchase.cnpj)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-fg-muted">Modalidade</dt>
                <dd>{result.data.purchase.modalityName ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-fg-muted">Processo</dt>
                <dd>{result.data.purchase.process ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-fg-muted">Situação</dt>
                <dd>
                  {result.data.purchase.situation ?? '—'}
                  {result.data.purchase.srp ? ' · registro de preços' : ''}
                </dd>
              </div>
            </dl>
            <p className="border-t border-line px-5 py-3 text-sm">
              <a
                href={result.data.purchase.portalUrl}
                className="text-primary underline"
                rel="noreferrer"
                target="_blank"
              >
                ver a contratação no portal do PNCP
              </a>
            </p>
          </Card>
          <Candidates items={result.data.contracts} environment={result.data.environment} />
        </>
      ) : null}
    </>
  );
}

async function PeriodSearch({ sp, orgs }: { sp: Search; orgs: Organization[] }) {
  const ready = sp.organizationId && sp.from && sp.to;
  const page = Number(sp.page) || 1;
  const result = ready
    ? await load(() =>
        api<PncpPublishedList>(
          `/v1/pncp/published-contracts?${new URLSearchParams({
            organizationId: sp.organizationId!,
            from: sp.from!,
            to: sp.to!,
            page: String(page),
          }).toString()}`,
        ),
      )
    : null;
  const pageHref = (n: number) =>
    `/integracoes/pncp/consulta?${new URLSearchParams({
      modo: 'periodo',
      organizationId: sp.organizationId ?? '',
      from: sp.from ?? '',
      to: sp.to ?? '',
      page: String(n),
    }).toString()}`;
  return (
    <>
      <Card>
        <CardHeader
          title="Publicações de uma entidade"
          description="Consulta pública do PNCP (produção), pela data de publicação. No máximo um ano por consulta."
        />
        <form className="grid gap-4 p-5 sm:grid-cols-4" method="get">
          <input type="hidden" name="modo" value="periodo" />
          <Field label="Entidade" htmlFor="organizationId">
            <select
              id="organizationId"
              name="organizationId"
              defaultValue={sp.organizationId ?? ''}
              className={inputClass}
              required
            >
              <option value="">Selecione</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Publicados de" htmlFor="from">
            <input
              id="from"
              name="from"
              type="date"
              defaultValue={sp.from ?? ''}
              className={inputClass}
              required
            />
          </Field>
          <Field label="até" htmlFor="to">
            <input
              id="to"
              name="to"
              type="date"
              defaultValue={sp.to ?? ''}
              className={inputClass}
              required
            />
          </Field>
          <div className="flex items-end">
            <button type="submit" className={buttonClass('primary')}>
              Consultar
            </button>
          </div>
        </form>
      </Card>
      {result?.error ? <Problem error={result.error} /> : null}
      {result?.data ? (
        <>
          <p className="text-sm text-fg-muted">
            {result.data.total} contrato(s) publicado(s) · página {result.data.page} de{' '}
            {Math.max(result.data.totalPages, 1)}
          </p>
          <Candidates items={result.data.items} environment={result.data.environment} />
          {result.data.totalPages > 1 ? (
            <nav className="flex gap-2" aria-label="Páginas">
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className={buttonClass('secondary')}>
                  Anterior
                </Link>
              ) : null}
              {page < result.data.totalPages ? (
                <Link href={pageHref(page + 1)} className={buttonClass('secondary')}>
                  Próxima
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** Lista de contratos encontrados, com a escolha do que vincular ou importar. */
async function Candidates({
  items,
  environment,
}: {
  items: PncpImportCandidate[];
  environment: PncpEnvironmentName;
}) {
  const me = await getMe();
  const canImport = can(me, 'contracts:pncp:import');
  if (items.length === 0) {
    return (
      <Card>
        <EmptyState title="Nenhum contrato publicado encontrado" />
      </Card>
    );
  }
  const selectable = items.some((i) => i.status === 'correspondente' || i.status === 'novo');
  const needsCategory = items.some((i) => i.status === 'novo');
  const categories =
    canImport && needsCategory
      ? await load(contractFormOptions).then((r) => r.data?.categories ?? [])
      : [];

  const table = (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            {canImport && selectable ? <Th>Selecionar</Th> : null}
            <Th>Contrato no PNCP</Th>
            <Th>Fornecedor</Th>
            <Th>Valor global</Th>
            <Th>Vigência</Th>
            <Th>No NexContratos</Th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const c = i.contract;
            const value =
              i.status === 'correspondente' && i.localContractId
                ? `${c.controlNumber}|link|${i.localContractId}`
                : i.status === 'novo'
                  ? `${c.controlNumber}|create`
                  : null;
            return (
              <tr key={c.controlNumber}>
                {canImport && selectable ? (
                  <Td>
                    {value ? (
                      <input
                        type="checkbox"
                        name="item"
                        value={value}
                        aria-label={`Selecionar ${c.controlNumber}`}
                      />
                    ) : null}
                  </Td>
                ) : null}
                <Td>
                  <a
                    href={c.portalUrl}
                    className="text-primary underline"
                    rel="noreferrer"
                    target="_blank"
                  >
                    {c.number}
                  </a>
                  <p className="text-xs text-fg-muted">{c.controlNumber}</p>
                  <p className="text-xs">{c.object}</p>
                </Td>
                <Td>
                  {c.supplierName ?? '—'}
                  {c.supplierDocument ? (
                    <p className="text-xs text-fg-muted">{c.supplierDocument}</p>
                  ) : null}
                </Td>
                <Td>{formatMoney(c.globalValue)}</Td>
                <Td>
                  {formatDate(c.startsOn)} a {formatDate(c.endsOn)}
                </Td>
                <Td>
                  <Badge tone={IMPORT_TONE[i.status]}>{PNCP_IMPORT_STATUSES[i.status]}</Badge>
                  {i.localContractId ? (
                    <p className="text-xs">
                      <Link
                        href={`/contratos/${i.localContractId}`}
                        className="text-primary underline"
                      >
                        {i.localContractNumber ?? 'abrir contrato'}
                      </Link>
                    </p>
                  ) : null}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );

  if (!canImport || !selectable) return <Card>{table}</Card>;
  return (
    <Card>
      <CardHeader
        title="Vincular ou importar"
        description="Os correspondentes são vinculados ao contrato local; os novos entram como rascunho, com o fornecedor cadastrado se ainda não existir. Os dados são relidos no PNCP na hora da importação."
      />
      <ActionForm
        action={importContracts}
        hidden={{ environment }}
        submitLabel="Vincular ou importar os selecionados"
        className="space-y-4 pb-5"
      >
        {table}
        {needsCategory ? (
          <div className="px-5">
            <Field label="Categoria dos rascunhos importados" htmlFor="categoryId">
              <select id="categoryId" name="categoryId" className={inputClass}>
                <option value="">Selecione</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        ) : null}
      </ActionForm>
    </Card>
  );
}
