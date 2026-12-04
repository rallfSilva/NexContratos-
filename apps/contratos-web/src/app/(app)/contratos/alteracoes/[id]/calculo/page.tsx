import {
  ADJUSTMENT_METHODS,
  type AdjustmentIndex,
  type ChangeDetail,
  CHANGE_OPEN_STATUSES,
  COST_SHEET_VERSION_KINDS,
  type PriceAdjustmentResult,
  type RepactuationResult,
} from '@nexmind/contracts';
import {
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Stat,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { changeLabel, formatPct, money } from '@/lib/changes-ui';
import { formatDay, formatQuantity } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { saveAdjustment, saveRepactuation } from '../../calc-actions';

export const metadata = { title: 'Cálculo do pedido · Alterações contratuais · NexContratos' };

const enc = encodeURIComponent;
const month = (iso: string) => iso.slice(0, 7).split('-').reverse().join('/');
const price = (v: string) =>
  Number(v).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 4,
  });

type Params = {
  ok?: string;
  metodo?: string;
  indice?: string;
  database?: string;
  inicio?: string;
  fim?: string;
  efeitos?: string;
  percentual?: string;
  base?: string;
  justificativa?: string;
};

function AdjustmentView({ r }: { r: PriceAdjustmentResult }) {
  return (
    <div className="space-y-6">
      <Warnings items={r.warnings} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Percentual" value={formatPct(r.percentage)} hint={`Fator ${r.factor}`} />
        <Stat label="Impacto no saldo" value={money(r.adjustmentAmount)} />
        <Stat
          label="Retroativo estimado"
          value={money(r.retroactiveEstimate)}
          hint="Medições já valoradas desde os efeitos"
        />
        <Stat
          label="Efeitos a partir de"
          value={formatDay(r.effectsOn)}
          {...(r.rightAcquiredOn ? { hint: `Direito desde ${formatDay(r.rightAcquiredOn)}` } : {})}
        />
      </div>
      <Card>
        <CardHeader
          title="Memória de cálculo"
          description={`${ADJUSTMENT_METHODS[r.method]}${r.index ? `: ${r.index.name} (${r.index.source})` : ''} · período ${month(r.periodStartMonth)} a ${month(r.periodEndMonth)}${r.baseDate ? ` · data-base ${formatDay(r.baseDate)}` : ''}`}
        />
        <p className="border-b border-line px-5 py-3 font-mono text-sm">{r.formula}</p>
        {r.months.length ? (
          <Table>
            <caption className="sr-only">Valores do índice usados</caption>
            <thead>
              <tr>
                <Th>Mês</Th>
                <Th className="text-right">Variação</Th>
                <Th className="text-right">Número-índice</Th>
                <Th>Fonte</Th>
              </tr>
            </thead>
            <tbody>
              {r.months.map((m) => (
                <tr key={m.month}>
                  <Td>{month(m.month)}</Td>
                  <Td className="text-right tabular-nums">
                    {m.monthlyRate ? formatPct(m.monthlyRate) : '—'}
                  </Td>
                  <Td className="text-right tabular-nums">{m.indexNumber ?? '—'}</Td>
                  <Td className="text-xs text-fg-muted">{m.sourceReference}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
        {r.justification ? (
          <p className="border-t border-line p-4 text-sm">{r.justification}</p>
        ) : null}
      </Card>
      {r.items.length ? (
        <Card>
          <CardHeader
            title="Novos preços"
            description="O reajuste incide sobre o saldo a executar de cada item."
          />
          <Table>
            <caption className="sr-only">Itens reajustados</caption>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">Saldo</Th>
                <Th className="text-right">Preço atual</Th>
                <Th className="text-right">Novo preço</Th>
                <Th className="text-right">Impacto</Th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((it) => (
                <tr key={it.itemId}>
                  <Td>{it.description}</Td>
                  <Td className="text-right tabular-nums">
                    {formatQuantity(it.remaining)} {it.unit}
                  </Td>
                  <Td className="text-right tabular-nums">{price(it.priceBefore)}</Td>
                  <Td className="text-right tabular-nums">{price(it.priceAfter)}</Td>
                  <Td className="text-right tabular-nums">{money(it.amount)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </div>
  );
}

function RepactuationView({ r }: { r: RepactuationResult }) {
  return (
    <div className="space-y-6">
      <Warnings items={r.warnings} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Pedido" value={money(r.requestedAmount)} />
        <Stat label="Analisado" value={money(r.analyzedAmount)} />
        <Stat label="Aprovado" value={money(r.approvedAmount)} />
      </div>
      <Card>
        <CardHeader
          title="Categorias"
          description={`Efeitos a partir de ${formatDay(r.effectsOn)}, até o fim da vigência em ${formatDay(r.contractEndsOn)}. Diferença mensal por posto da versão mais avançada.`}
        />
        <Table>
          <caption className="sr-only">Diferenças por categoria</caption>
          <thead>
            <tr>
              <Th>Categoria</Th>
              <Th>Versões</Th>
              <Th className="text-right">Diferença por posto</Th>
              <Th className="text-right">Meses</Th>
              <Th className="text-right">Pedido</Th>
              <Th className="text-right">Aprovado</Th>
            </tr>
          </thead>
          <tbody>
            {r.categories.map((c) => {
              const latest = c.approved ?? c.analyzed ?? c.proposed;
              return (
                <tr key={c.sheetId}>
                  <Td>
                    {c.category}
                    <span className="block text-xs text-fg-muted">
                      {formatQuantity(c.positions)} posto(s)
                      {c.unitPriceAfter
                        ? ` · preço ${price(c.unitPriceBefore ?? '0')} → ${price(c.unitPriceAfter)}`
                        : ''}
                    </span>
                  </Td>
                  <Td className="text-xs">
                    <Link
                      href={`/contratos/planilhas/${c.sheetId}/comparar?de=${c.base.id}${latest ? `&para=${latest.id}` : ''}`}
                      className="text-primary hover:underline"
                    >
                      v{c.base.version} →{' '}
                      {latest
                        ? `v${latest.version} (${COST_SHEET_VERSION_KINDS[latest.kind]})`
                        : 'sem proposta'}
                    </Link>
                  </Td>
                  <Td className="text-right tabular-nums">
                    {money(c.monthlyPerPositionDifference)}
                  </Td>
                  <Td className="text-right tabular-nums">{formatQuantity(c.remainingMonths)}</Td>
                  <Td className="text-right tabular-nums">{money(c.requestedAmount)}</Td>
                  <Td className="text-right tabular-nums">{money(c.approvedAmount)}</Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

export default async function CalculationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Params>;
}) {
  const [{ id }, p] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<ChangeDetail>(`/v1/contract-changes/${enc(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const label = changeLabel(c);
  const open = CHANGE_OPEN_STATUSES.includes(c.status);
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Gestão contratual' },
        { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
        { label, href: `/contratos/alteracoes/${c.id}` },
        { label: 'Cálculo' },
      ]}
    />
  );
  const header = (
    <PageHeader
      title={`Cálculo do pedido ${label}`}
      description={`${c.type.name} · Contrato ${c.contract.number} · ${c.contract.supplierName}`}
      action={
        <Link href={`/contratos/alteracoes/${c.id}`} className={buttonClass('ghost')}>
          Voltar ao pedido
        </Link>
      }
    />
  );
  const flash = <Flash message={p.ok === 'salvo' ? 'Cálculo gravado no pedido.' : null} />;

  if (c.track === 'repactuacao' || c.track === 'reequilibrio') {
    const rep = await load(() =>
      api<RepactuationResult>(`/v1/contract-changes/${enc(id)}/repactuation`),
    );
    const manage = can(
      me,
      c.track === 'repactuacao'
        ? 'contracts:price_adjustment:manage'
        : 'contracts:rebalancing:manage',
    );
    return (
      <>
        {crumbs}
        {header}
        {flash}
        <p className="mb-6 text-sm text-fg-muted">
          O cálculo compara a planilha de partida com as versões proposta, analisada e aprovada
          ligadas a este pedido.{' '}
          <Link
            href={`/contratos/${c.contract.id}/planilhas`}
            className="font-medium text-primary hover:underline"
          >
            Abrir as planilhas de custo do contrato
          </Link>
          .
        </p>
        {rep.error ? <Problem error={rep.error} /> : <RepactuationView r={rep.data} />}
        {manage && open ? (
          <Card className="mt-6">
            <CardHeader
              title="Gravar o cálculo no pedido"
              description="Cria as alterações identificadas (preço ou valor) com os valores pedido, analisado e aprovado."
            />
            <ActionForm
              action={saveRepactuation}
              hidden={{ id: c.id }}
              submitLabel="Gravar cálculo"
              className="space-y-4 p-5"
            >
              <Field label="Efeitos a partir de *" htmlFor="effectsOn">
                <input
                  id="effectsOn"
                  name="effectsOn"
                  type="date"
                  required
                  defaultValue={rep.data?.effectsOn ?? c.eventsStartOn ?? ''}
                  className={inputClass}
                />
              </Field>
              <Field label="Justificativa" htmlFor="justification">
                <textarea id="justification" name="justification" rows={3} className={inputClass} />
              </Field>
            </ActionForm>
          </Card>
        ) : null}
      </>
    );
  }

  if (c.track !== 'reajuste') {
    return (
      <>
        {crumbs}
        {header}
        <EmptyState
          title="Este pedido não tem cálculo próprio"
          description="O cálculo vale para reajuste, repactuação e reequilíbrio."
        />
      </>
    );
  }

  const [saved, indices] = await Promise.all([
    load(() =>
      api<{ adjustment: PriceAdjustmentResult | null }>(
        `/v1/contract-changes/${enc(id)}/price-adjustment`,
      ),
    ),
    load(() => api<{ items: AdjustmentIndex[] }>('/v1/adjustment-indices')),
  ]);
  const current = saved.data?.adjustment ?? null;
  const method = p.metodo === 'manual' ? 'manual' : 'indice';
  const simulating = Boolean(p.inicio && p.fim && p.efeitos);
  const body = {
    method,
    indexId: method === 'indice' ? p.indice || null : null,
    baseDate: p.database || null,
    periodStartMonth: p.inicio ?? '',
    periodEndMonth: p.fim ?? '',
    effectsOn: p.efeitos ?? '',
    manualPercentage:
      method === 'manual' && p.percentual
        ? p.percentual.replace(/\./g, '').replace(',', '.')
        : null,
    baseAmount: p.base ? p.base.replace(/\./g, '').replace(',', '.') : null,
    justification: p.justificativa || null,
  };
  const sim = simulating
    ? await load(() =>
        api<PriceAdjustmentResult>(`/v1/contract-changes/${enc(id)}/price-adjustment/simulate`, {
          method: 'POST',
          body: JSON.stringify(body),
        }),
      )
    : null;
  const manage = can(me, 'contracts:price_adjustment:manage');
  const activeIndices = (indices.data?.items ?? []).filter((i) => i.active);
  const v = (k: keyof Params, fallback = '') => p[k] ?? fallback;

  return (
    <>
      {crumbs}
      {header}
      {flash}
      <Card className="mb-6">
        <CardHeader
          title="Simular o reajuste"
          description="A simulação não grava nada. Os valores do índice vêm do cadastro de índices, com a fonte de cada mês."
        />
        <form method="get" className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Método" htmlFor="metodo">
            <select id="metodo" name="metodo" defaultValue={method} className={inputClass}>
              <option value="indice">{ADJUSTMENT_METHODS.indice}</option>
              <option value="manual">{ADJUSTMENT_METHODS.manual}</option>
            </select>
          </Field>
          <Field label="Índice" htmlFor="indice">
            <select id="indice" name="indice" defaultValue={v('indice')} className={inputClass}>
              <option value="">Escolha…</option>
              {activeIndices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                  {i.lastMonth ? ` (até ${month(i.lastMonth)})` : ' (sem valores)'}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Mês inicial *" htmlFor="inicio">
            <input
              id="inicio"
              name="inicio"
              type="month"
              defaultValue={v('inicio')}
              className={inputClass}
            />
          </Field>
          <Field label="Mês final *" htmlFor="fim">
            <input
              id="fim"
              name="fim"
              type="month"
              defaultValue={v('fim')}
              className={inputClass}
            />
          </Field>
          <Field label="Efeitos a partir de *" htmlFor="efeitos">
            <input
              id="efeitos"
              name="efeitos"
              type="date"
              defaultValue={v('efeitos')}
              className={inputClass}
            />
          </Field>
          <Field
            label="Data-base"
            htmlFor="database"
            hint="Em branco: a do contrato ou do último reajuste."
          >
            <input
              id="database"
              name="database"
              type="date"
              defaultValue={v('database')}
              className={inputClass}
            />
          </Field>
          <Field label="Percentual (método manual)" htmlFor="percentual" hint="Ex.: 4,25">
            <input
              id="percentual"
              name="percentual"
              inputMode="decimal"
              defaultValue={v('percentual')}
              className={inputClass}
            />
          </Field>
          <Field label="Valor base (contrato sem itens)" htmlFor="base">
            <input
              id="base"
              name="base"
              inputMode="decimal"
              defaultValue={v('base')}
              className={inputClass}
            />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field
              label="Justificativa"
              htmlFor="justificativa"
              hint="Obrigatória no método manual."
            >
              <input
                id="justificativa"
                name="justificativa"
                defaultValue={v('justificativa')}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="flex items-end">
            <button type="submit" className={buttonClass('secondary')}>
              Simular
            </button>
          </div>
        </form>
      </Card>

      {sim?.error ? <Problem error={sim.error} /> : null}
      {sim?.data ? (
        <section aria-labelledby="sim-titulo" className="mb-8 space-y-4">
          <h2 id="sim-titulo" className="text-lg font-semibold text-heading">
            Resultado da simulação
          </h2>
          <AdjustmentView r={sim.data} />
          {manage && open ? (
            <ActionForm
              action={saveAdjustment}
              hidden={{
                id: c.id,
                method,
                indexId: body.indexId ?? '',
                baseDate: body.baseDate ?? '',
                periodStartMonth: body.periodStartMonth,
                periodEndMonth: body.periodEndMonth,
                effectsOn: body.effectsOn,
                manualPercentage: p.percentual ?? '',
                baseAmount: p.base ?? '',
                justification: body.justification ?? '',
              }}
              submitLabel="Gravar este cálculo no pedido"
            />
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="gravado-titulo" className="space-y-4">
        <h2 id="gravado-titulo" className="text-lg font-semibold text-heading">
          Cálculo gravado
        </h2>
        {current ? (
          <>
            <p className="text-sm text-fg-muted">
              {current.calculatedAt ? `Gravado em ${formatDateTime(current.calculatedAt)}.` : ''} Na
              formalização, os novos preços entram no livro de itens e o impacto no livro de
              valores.
            </p>
            <AdjustmentView r={current} />
          </>
        ) : (
          <EmptyState
            title="Nenhum cálculo gravado"
            description="Simule e grave o cálculo para que ele vire as alterações do pedido."
          />
        )}
      </section>
    </>
  );
}
