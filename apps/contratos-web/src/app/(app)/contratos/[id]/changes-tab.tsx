import {
  CHANGE_STATUSES,
  type ChangeListResult,
  type ContractAsOf,
  type ContractChangeLimits,
  type ContractDetail,
  type ContractTermHistory,
  INSTRUMENT_STATUSES,
  type InstrumentSummary,
  LEGAL_REGIMES,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import {
  CHANGE_STATUS_TONE,
  INSTRUMENT_STATUS_TONE,
  changeLabel,
  formatPct,
  money,
} from '@/lib/changes-ui';
import { formatDay, formatQuantity } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, type Me } from '@/lib/me';
import { correctTerm, createInstrument } from '../alteracoes/actions';
import { InstrumentCreateDialog, TermCorrectionDialog } from '../instrumentos/instrument-dialogs';

const TERM_KIND: Record<string, string> = {
  original: 'Original',
  prorrogacao: 'Prorrogação',
  prorrogacao_automatica: 'Prorrogação automática',
  reducao: 'Redução',
  correcao: 'Correção',
};

const MANAGE = [
  'contracts:amendment:manage',
  'contracts:apostille:manage',
  'contracts:price_adjustment:manage',
  'contracts:rebalancing:manage',
];

const enc = encodeURIComponent;

/** Aba Alterações do contrato: pedidos, instrumentos, vigência, limites e o contrato numa data. */
export async function ChangesTab({
  c,
  me,
  asOfDate,
}: {
  c: ContractDetail;
  me: Me;
  asOfDate: string | undefined;
}) {
  const [changes, instruments, terms, limits, asOf] = await Promise.all([
    load(() => api<ChangeListResult>(`/v1/contract-changes?contractId=${c.id}&pageSize=200`)),
    load(() => api<{ items: InstrumentSummary[] }>(`/v1/contracts/${c.id}/instruments`)),
    load(() => api<ContractTermHistory>(`/v1/contracts/${c.id}/terms`)),
    c.can.viewValues
      ? load(() => api<ContractChangeLimits>(`/v1/contracts/${c.id}/change-limits`))
      : Promise.resolve(null),
    asOfDate
      ? load(() => api<ContractAsOf>(`/v1/contracts/${c.id}/as-of?date=${enc(asOfDate)}`))
      : Promise.resolve(null),
  ]);
  if (changes.error) return <Problem error={changes.error} />;
  const running = c.status === 'active' || c.status === 'suspended';
  const deferred = changes.data.items.filter(
    (x) => ['deferida', 'deferida_parcialmente'].includes(x.status) && !x.instrumentId,
  );
  const canPrepare = running && deferred.length > 0 && MANAGE.some((p) => can(me, p));
  const formalize = can(me, 'contracts:change:formalize');
  const l = limits?.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {running && can(me, 'contracts:change:request') ? (
          <Link
            href={`/contratos/alteracoes/novo?contrato=${c.id}`}
            className={buttonClass('primary')}
          >
            Novo pedido de alteração
          </Link>
        ) : null}
        {canPrepare ? (
          <InstrumentCreateDialog
            action={createInstrument}
            contractId={c.id}
            today={todayIso()}
            changes={deferred.map((x) => ({
              id: x.id,
              label: `${changeLabel(x)} · ${x.type.name}${x.approvedAmount ? ` · ${money(x.approvedAmount)}` : ''}`,
              instrument: x.plannedInstrument,
            }))}
          />
        ) : null}
        <Link href={`/contratos/${c.id}/planilhas`} className={buttonClass('secondary')}>
          Planilhas de custo
        </Link>
        <Link href={`/contratos/alteracoes?contrato=${c.id}`} className={buttonClass('ghost')}>
          Abrir na central
        </Link>
      </div>

      {l ? (
        <Card>
          <CardHeader
            title="Limites de acréscimos e supressões"
            description={`Acumulado sobre o valor inicial atualizado (art. 125). Regime: ${LEGAL_REGIMES[l.legalRegime as keyof typeof LEGAL_REGIMES] ?? l.legalRegime}.`}
          />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-fg-muted">Valor inicial atualizado</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{money(l.initialUpdatedValue)}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Acréscimos</dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {money(l.additions)} ({formatPct(l.additionsPct)} de{' '}
                {formatPct(l.standardAdditionsLimit)})
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">Supressões</dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {money(l.suppressions)} ({formatPct(l.suppressionsPct)} de{' '}
                {formatPct(l.standardSuppressionsLimit)})
              </dd>
            </div>
            {l.renovationAdditionsLimit ? (
              <div>
                <dt className="text-fg-muted">Reforma de edifício ou equipamento</dt>
                <dd className="mt-0.5 font-medium">
                  até {formatPct(l.renovationAdditionsLimit)} de acréscimo
                </dd>
              </div>
            ) : null}
          </dl>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Pedidos de alteração"
          description="Do registro à formalização. O contrato só muda com o instrumento formalizado."
        />
        {changes.data.items.length === 0 ? (
          <EmptyState title="Nenhum pedido de alteração" />
        ) : (
          <Table>
            <caption className="sr-only">Pedidos de alteração do contrato</caption>
            <thead>
              <tr>
                <Th>Pedido</Th>
                <Th>Tipo</Th>
                <Th className="text-right">Valor</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {changes.data.items.map((x) => (
                <tr key={x.id}>
                  <Td>
                    <Link
                      href={`/contratos/alteracoes/${x.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {changeLabel(x)}
                    </Link>
                    <span className="block text-xs text-fg-muted">{formatDay(x.requestedOn)}</span>
                  </Td>
                  <Td>
                    {x.type.name}
                    <span className="block max-w-96 truncate text-xs text-fg-muted">
                      {x.description}
                    </span>
                  </Td>
                  <Td className="text-right tabular-nums">
                    {money(x.approvedAmount ?? x.requestedAmount)}
                  </Td>
                  <Td>
                    <Badge tone={CHANGE_STATUS_TONE[x.status]}>{CHANGE_STATUSES[x.status]}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Instrumentos"
          description="Termos aditivos, apostilas e registros, com assinatura e publicação."
        />
        {instruments.error ? (
          <Problem error={instruments.error} />
        ) : instruments.data.items.length === 0 ? (
          <EmptyState title="Nenhum instrumento" />
        ) : (
          <Table>
            <caption className="sr-only">Instrumentos do contrato</caption>
            <thead>
              <tr>
                <Th>Instrumento</Th>
                <Th>Efeitos</Th>
                <Th>Assinatura</Th>
                <Th>Publicação</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {instruments.data.items.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <Link
                      href={`/contratos/instrumentos/${i.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {i.label}
                    </Link>
                    <span className="block text-xs text-fg-muted">
                      {i.changeCount} pedido{i.changeCount === 1 ? '' : 's'}
                    </span>
                  </Td>
                  <Td>{formatDay(i.effectsStartOn)}</Td>
                  <Td>{formatDay(i.signedOn)}</Td>
                  <Td>
                    {!i.publicationRequired ? (
                      'Não exigida'
                    ) : i.publishedOn ? (
                      formatDay(i.publishedOn)
                    ) : i.awaitingPublication ? (
                      <Badge tone="warn">Pendente</Badge>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td>
                    <Badge tone={INSTRUMENT_STATUS_TONE[i.status]}>
                      {INSTRUMENT_STATUSES[i.status]}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Histórico da vigência"
          description="Lançamentos somente de inclusão: um erro é corrigido por novo lançamento, com motivo."
          action={
            formalize && terms.data?.entries.length ? (
              <TermCorrectionDialog action={correctTerm} contractId={c.id} />
            ) : undefined
          }
        />
        {terms.error ? (
          <Problem error={terms.error} />
        ) : (
          <>
            {terms.data.warnings.length ? (
              <ul
                role="status"
                className="mx-5 mt-4 list-disc rounded-lg border border-warn-line bg-warn-soft py-2 pl-8 pr-3 text-sm text-warn-fg"
              >
                {terms.data.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
            <Table>
              <caption className="sr-only">Lançamentos de vigência</caption>
              <thead>
                <tr>
                  <Th>Lançamento</Th>
                  <Th>Fim</Th>
                  <Th>Efeitos</Th>
                  <Th>Origem</Th>
                  <Th>Registrado</Th>
                </tr>
              </thead>
              <tbody>
                {terms.data.entries.map((e) => (
                  <tr key={e.id}>
                    <Td>{TERM_KIND[e.kind] ?? e.kind}</Td>
                    <Td className="tabular-nums">{formatDay(e.endsOn)}</Td>
                    <Td className="tabular-nums">{formatDay(e.effectiveOn)}</Td>
                    <Td>
                      {e.instrument ? (
                        <Link
                          href={`/contratos/instrumentos/${e.instrument.id}`}
                          className="text-primary hover:underline"
                        >
                          {e.instrument.label}
                        </Link>
                      ) : (
                        (e.reason ?? '—')
                      )}
                    </Td>
                    <Td className="text-xs text-fg-muted">
                      {formatDateTime(e.createdAt)} · {e.createdBy ?? 'sistema'}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </Card>

      <Card>
        <CardHeader
          title="O contrato numa data"
          description="Vigência, valor e itens como estavam no dia escolhido, pelos livros do contrato."
        />
        <form method="get" className="flex flex-wrap items-end gap-3 p-5">
          <input type="hidden" name="aba" value="alteracoes" />
          <Field label="Data" htmlFor="em">
            <input
              id="em"
              name="em"
              type="date"
              defaultValue={asOfDate ?? ''}
              className={inputClass}
            />
          </Field>
          <button type="submit" className={buttonClass('secondary')}>
            Consultar
          </button>
        </form>
        {asOf?.error ? <Problem error={asOf.error} /> : null}
        {asOf?.data ? (
          <>
            <dl className="grid gap-4 border-t border-line p-5 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-fg-muted">Fim da vigência</dt>
                <dd className="mt-0.5 font-medium">{formatDay(asOf.data.endsOn)}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Valor vigente</dt>
                <dd className="mt-0.5 font-medium tabular-nums">{money(asOf.data.currentValue)}</dd>
              </div>
            </dl>
            {asOf.data.items.length ? (
              <Table>
                <caption className="sr-only">Itens na data</caption>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th className="text-right">Quantidade</Th>
                    <Th className="text-right">Preço unitário</Th>
                  </tr>
                </thead>
                <tbody>
                  {asOf.data.items.map((it) => (
                    <tr key={it.id}>
                      <Td>{it.description}</Td>
                      <Td className="text-right tabular-nums">
                        {formatQuantity(it.quantity)} {it.unit}
                      </Td>
                      <Td className="text-right tabular-nums">{money(it.unitPrice)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
