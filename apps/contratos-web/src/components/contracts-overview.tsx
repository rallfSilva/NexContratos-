import { CONTRACT_LIST_STATUS, type ContractsOverview } from '@nexmind/contracts';
import { Card, CardHeader, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import { formatMoney } from '@/lib/contracts-ui';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1]}/${y!.slice(2)}`;
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Painel com dados reais dos contratos: por secretaria (barras horizontais, uma série), por
 * situação (tabela com atalho para a listagem) e evolução mensal (barras agrupadas, início e
 * fim de vigência, com legenda e tabela). Os números vêm da API; nada é estimado na tela.
 * A largura das barras usa `Number` só para a geometria; os valores exibidos saem do texto
 * decimal.
 */
export function ContractsOverviewPanel({ data }: { data: ContractsOverview }) {
  return (
    <section aria-labelledby="dash-overview" className="mt-6 space-y-6">
      <h2 id="dash-overview" className="text-base font-semibold text-heading">
        Panorama dos contratos
      </h2>
      <div className="grid gap-6 lg:grid-cols-2">
        <BySecretariat data={data} />
        <ByStatus data={data} />
      </div>
      <Monthly data={data} />
    </section>
  );
}

function BySecretariat({ data }: { data: ContractsOverview }) {
  const rows = data.bySecretariat;
  const measure = (g: (typeof rows)[number]) =>
    data.showValues ? Number(g.currentValue ?? '0') : g.count;
  const max = Math.max(1, ...rows.map(measure));
  return (
    <Card>
      <CardHeader
        title="Por secretaria"
        description={
          data.showValues
            ? 'Valor vigente dos contratos vigentes e suspensos.'
            : 'Quantidade de contratos vigentes e suspensos.'
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="Nenhum contrato em execução" />
      ) : (
        <ul className="space-y-3 p-5" data-testid="overview-secretariats">
          {rows.map((g) => {
            const label = `${g.name}: ${plural(g.count, 'contrato', 'contratos')}${
              g.currentValue !== null ? `, ${formatMoney(g.currentValue)}` : ''
            }`;
            const href = g.id ? `/contratos?secretaria=${g.id}` : null;
            return (
              <li key={g.id ?? 'sem-unidade'} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  {href ? (
                    <Link href={href} className="font-medium text-fg hover:underline">
                      {g.name}
                    </Link>
                  ) : (
                    <span className="font-medium text-fg">{g.name}</span>
                  )}
                  <span className="text-fg-muted tabular-nums">
                    {g.currentValue !== null ? formatMoney(g.currentValue) : null}
                    <span className="ml-2 text-fg-subtle">{g.count}</span>
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-r bg-surface-muted" title={label} aria-hidden>
                  <div
                    className="h-2 rounded-r bg-chart-1"
                    style={{ width: `${Math.max(2, (measure(g) / max) * 100)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function ByStatus({ data }: { data: ContractsOverview }) {
  const total = data.byStatus.reduce((t, s) => t + s.count, 0);
  return (
    <Card>
      <CardHeader
        title="Por situação"
        description={`${plural(total, 'contrato', 'contratos')} no seu alcance.`}
      />
      {data.byStatus.length === 0 ? (
        <EmptyState title="Nenhum contrato registrado" />
      ) : (
        <table className="w-full text-sm" data-testid="overview-status">
          <caption className="sr-only">Contratos por situação</caption>
          <thead>
            <tr className="border-b border-line text-left text-fg-muted">
              <th className="px-5 py-2 font-medium">Situação</th>
              <th className="px-5 py-2 text-right font-medium">Contratos</th>
              {data.showValues ? (
                <th className="px-5 py-2 text-right font-medium">Valor vigente</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {data.byStatus.map((s) => (
              <tr key={s.status} className="border-b border-line last:border-0">
                <td className="px-5 py-2">
                  <Link
                    href={`/contratos?situacao=${s.status}`}
                    className="text-primary hover:underline"
                  >
                    {CONTRACT_LIST_STATUS[s.status]}
                  </Link>
                  {s.status === 'expired' ? (
                    <p className="text-xs text-fg-subtle">
                      Fim no passado, sem encerramento nem prorrogação registrados
                    </p>
                  ) : null}
                </td>
                <td className="px-5 py-2 text-right tabular-nums">{s.count}</td>
                {data.showValues ? (
                  <td className="px-5 py-2 text-right tabular-nums">
                    {formatMoney(s.currentValue)}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Monthly({ data }: { data: ContractsOverview }) {
  const months = data.monthly;
  const current = new Date().toISOString().slice(0, 7);
  const max = Math.max(1, ...months.flatMap((m) => [m.started, m.ending]));
  const W = 720;
  const H = 180;
  const top = 12;
  const bottom = 28;
  const plot = H - top - bottom;
  const slot = W / months.length;
  const bar = Math.min(14, (slot - 8) / 2);
  const y = (v: number) => top + plot - (v / max) * plot;
  // Marcas inteiras e igualmente espaçadas (até 5 linhas de grade).
  const step = Math.max(1, Math.ceil(max / 4));
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  return (
    <Card>
      <CardHeader
        title="Evolução mensal"
        description="Contratos que começam e que terminam em cada mês: os últimos 12 meses e os próximos 6."
      />
      <div className="p-5">
        <div className="mb-3 flex flex-wrap gap-4 text-sm text-fg-muted" aria-hidden>
          <span className="inline-flex items-center gap-2">
            <span className="size-3 rounded-sm bg-chart-1" /> Início de vigência
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="size-3 rounded-sm bg-chart-2" /> Fim de vigência
          </span>
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label="Gráfico de barras: contratos que começam e terminam por mês. Os números estão na tabela abaixo."
          data-testid="overview-monthly"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={W} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth={1} />
              <text x={2} y={y(t) - 3} className="fill-fg-subtle text-[10px]">
                {t}
              </text>
            </g>
          ))}
          {months.map((m, i) => {
            const x0 = i * slot + slot / 2 - bar - 1;
            const future = m.month > current;
            return (
              <g key={m.month}>
                {m.started > 0 ? (
                  <path
                    d={roundedBar(x0, y(m.started), bar, top + plot)}
                    className="fill-chart-1"
                  />
                ) : null}
                {m.ending > 0 ? (
                  <path
                    d={roundedBar(x0 + bar + 2, y(m.ending), bar, top + plot)}
                    className="fill-chart-2"
                  />
                ) : null}
                <text
                  x={i * slot + slot / 2}
                  y={H - 10}
                  textAnchor="middle"
                  className={`text-[10px] ${m.month === current ? 'fill-fg font-semibold' : future ? 'fill-fg-subtle italic' : 'fill-fg-muted'}`}
                >
                  {monthLabel(m.month)}
                </text>
                {/* Área de toque maior que as barras, com o resumo do mês. */}
                <rect x={i * slot} y={top} width={slot} height={plot} fill="transparent">
                  <title>
                    {`${monthLabel(m.month)}${future ? ' (previsto)' : ''}: ${plural(m.started, 'início', 'inícios')}, ${plural(m.ending, 'fim', 'fins')} de vigência${
                      m.startedValue !== null && m.started > 0
                        ? `; valor original dos que começam: ${formatMoney(m.startedValue)}`
                        : ''
                    }`}
                  </title>
                </rect>
              </g>
            );
          })}
        </svg>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-fg-muted">Ver os números em tabela</summary>
          <table className="mt-2 w-full">
            <caption className="sr-only">Evolução mensal dos contratos</caption>
            <thead>
              <tr className="border-b border-line text-left text-fg-muted">
                <th className="py-1 font-medium">Mês</th>
                <th className="py-1 text-right font-medium">Começam</th>
                <th className="py-1 text-right font-medium">Terminam</th>
                {data.showValues ? (
                  <th className="py-1 text-right font-medium">Valor original dos que começam</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className="border-b border-line last:border-0">
                  <td className="py-1">
                    {monthLabel(m.month)}
                    {m.month > current ? ' (previsto)' : ''}
                  </td>
                  <td className="py-1 text-right tabular-nums">{m.started}</td>
                  <td className="py-1 text-right tabular-nums">{m.ending}</td>
                  {data.showValues ? (
                    <td className="py-1 text-right tabular-nums">{formatMoney(m.startedValue)}</td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </Card>
  );
}

/** Barra vertical com só o topo arredondado (4px), apoiada na linha de base. */
function roundedBar(x: number, yTop: number, w: number, base: number): string {
  const h = base - yTop;
  const r = Math.min(4, w / 2, h);
  return `M${x},${base} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${base} Z`;
}
