import { INSPECTION_STATUS, type InspectionSummary } from '@nexmind/contracts';
import { Badge, buttonClass, Card, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { listHref } from '@/lib/form-data';
import {
  INSPECTION_STATUS_TONE,
  MONTHS,
  dayOf,
  formatTime,
  lastDayOf,
  monthGrid,
  shiftMonth,
  todayIso,
} from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { InspectionList } from '../inspection-list';

export const metadata = { title: 'Inspeções · Fiscalização · NexContratos' };

type Params = {
  visao?: string;
  mes?: string;
  situacao?: string;
  minhas?: string;
  atrasadas?: string;
  contrato?: string;
};

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default async function InspectionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const calendar = p.visao === 'calendario';
  const today = todayIso();
  const month = /^\d{4}-\d{2}$/.test(p.mes ?? '') ? p.mes! : today.slice(0, 7);
  const situacao = p.situacao && p.situacao in INSPECTION_STATUS ? p.situacao : '';
  const minhas = p.minhas === '1';
  const atrasadas = p.atrasadas === '1';
  const contrato = /^[0-9a-f-]{36}$/i.test(p.contrato ?? '') ? p.contrato! : '';

  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (minhas) qs.set('mine', 'true');
  if (atrasadas) qs.set('overdue', 'true');
  if (contrato) qs.set('contractId', contrato);
  if (calendar) {
    qs.set('from', `${month}-01`);
    qs.set('to', lastDayOf(month));
  }
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: InspectionSummary[]; total: number }>(`/v1/inspections?${qs}`)),
  ]);

  const keep = {
    visao: calendar ? 'calendario' : undefined,
    mes: calendar ? month : undefined,
    situacao: situacao || undefined,
    minhas: minhas ? '1' : undefined,
    atrasadas: atrasadas ? '1' : undefined,
    contrato: contrato || undefined,
  };
  const href = (change: Record<string, string | undefined>) =>
    listHref('/fiscalizacao/inspecoes', keep, change);
  const filtered = Boolean(situacao || minhas || atrasadas || contrato);
  const [y, m] = month.split('-').map(Number) as [number, number];

  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Inspeções' }]}
      />
      <PageHeader
        title="Inspeções"
        description="Inspeções agendadas, em andamento e realizadas nos contratos que você acompanha."
        action={
          can(me, 'contracts:inspection:perform') ? (
            <Link
              href={`/fiscalizacao/inspecoes/nova${contrato ? `?contrato=${contrato}` : ''}`}
              className={buttonClass('primary')}
            >
              Agendar inspeção
            </Link>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex flex-wrap items-end gap-3" role="search">
          {calendar ? (
            <>
              <input type="hidden" name="visao" value="calendario" />
              <input type="hidden" name="mes" value={month} />
            </>
          ) : null}
          {contrato ? <input type="hidden" name="contrato" value={contrato} /> : null}
          <Field label="Situação" htmlFor="situacao">
            <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
              <option value="">Todas</option>
              {Object.entries(INSPECTION_STATUS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="minhas" value="1" defaultChecked={minhas} />
            Só as minhas
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="atrasadas" value="1" defaultChecked={atrasadas} />
            Só atrasadas
          </label>
          <button type="submit" className={buttonClass('secondary')}>
            Filtrar
          </button>
          {filtered ? (
            <Link
              href={
                calendar
                  ? `/fiscalizacao/inspecoes?visao=calendario&mes=${month}`
                  : '/fiscalizacao/inspecoes'
              }
              className={buttonClass('ghost')}
            >
              Limpar
            </Link>
          ) : null}
        </form>
        <nav aria-label="Modo de exibição" className="flex gap-1">
          <Link
            href={href({ visao: undefined, mes: undefined })}
            aria-current={calendar ? undefined : 'page'}
            className={buttonClass(calendar ? 'ghost' : 'secondary')}
          >
            Lista
          </Link>
          <Link
            href={href({ visao: 'calendario', mes: month })}
            aria-current={calendar ? 'page' : undefined}
            className={buttonClass(calendar ? 'secondary' : 'ghost')}
          >
            Calendário
          </Link>
        </nav>
      </div>

      {result.error ? (
        <Problem error={result.error} />
      ) : calendar ? (
        <Card>
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <Link href={href({ mes: shiftMonth(month, -1) })} className={buttonClass('ghost')}>
              ‹ Anterior
            </Link>
            <h2 className="text-base font-semibold text-heading">
              {MONTHS[m - 1]!.charAt(0).toUpperCase() + MONTHS[m - 1]!.slice(1)} de {y}
            </h2>
            <Link href={href({ mes: shiftMonth(month, 1) })} className={buttonClass('ghost')}>
              Próximo ›
            </Link>
          </div>
          <CalendarMonth month={month} today={today} items={result.data.items} />
        </Card>
      ) : (
        <Card>
          <InspectionList
            items={result.data.items}
            empty={{
              title: 'Nenhuma inspeção encontrada',
              description: filtered
                ? 'Ajuste os filtros.'
                : 'As inspeções agendadas nos seus contratos aparecem aqui.',
            }}
          />
          {result.data.total > result.data.items.length ? (
            <p className="border-t border-line p-4 text-sm text-fg-muted">
              Mostrando {result.data.items.length} de {result.data.total}. Use os filtros para
              encontrar as demais.
            </p>
          ) : null}
        </Card>
      )}
    </>
  );
}

/** Mês em grade (telas largas) e lista por dia (celular), com as inspeções de cada dia. */
function CalendarMonth({
  month,
  today,
  items,
}: {
  month: string;
  today: string;
  items: InspectionSummary[];
}) {
  const byDay = new Map<string, InspectionSummary[]>();
  for (const i of items) {
    const d = dayOf(i.scheduledStart);
    byDay.set(d, [...(byDay.get(d) ?? []), i]);
  }
  const chip = (i: InspectionSummary) => (
    <li key={i.id}>
      <Link
        href={`/fiscalizacao/inspecoes/${i.id}`}
        className="block rounded-md border border-line px-1.5 py-1 text-xs hover:border-primary"
        title={`${i.objective} (contrato ${i.contract.number})`}
      >
        <span className="tabular-nums">{formatTime(i.scheduledStart)}</span> · {i.number}/{i.year}{' '}
        <span className="text-fg-muted">{i.contract.number}</span>
        <span className="mt-0.5 block">
          <Badge tone={i.overdue ? 'critical' : INSPECTION_STATUS_TONE[i.status]}>
            {i.overdue ? 'Atrasada' : INSPECTION_STATUS[i.status]}
          </Badge>
        </span>
      </Link>
    </li>
  );
  const days = [...byDay.keys()].sort();
  return (
    <>
      <table className="hidden w-full table-fixed border-collapse md:table">
        <caption className="sr-only">Inspeções do mês</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((d) => (
              <th
                key={d}
                scope="col"
                className="border-b border-line py-2 text-xs font-medium text-fg-muted"
              >
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week) => (
            <tr key={week[0]!.iso}>
              {week.map((d) => (
                <td
                  key={d.iso}
                  className={`h-28 border border-line p-1 align-top ${d.inMonth ? '' : 'bg-hover/30 text-fg-subtle'}`}
                >
                  <p
                    className={`mb-1 text-xs tabular-nums ${d.iso === today ? 'inline-block rounded-full bg-primary px-1.5 font-semibold text-white' : ''}`}
                    aria-current={d.iso === today ? 'date' : undefined}
                  >
                    {Number(d.iso.slice(8))}
                  </p>
                  <ul className="space-y-1">{(byDay.get(d.iso) ?? []).map(chip)}</ul>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="md:hidden">
        {days.length === 0 ? (
          <p className="p-6 text-center text-sm text-fg-muted">Nenhuma inspeção neste mês.</p>
        ) : (
          <ol className="divide-y divide-line">
            {days.map((d) => (
              <li key={d} className="p-4">
                <h3 className="mb-2 text-sm font-semibold text-heading">
                  {d.slice(8)}/{d.slice(5, 7)}
                  {d === today ? ' · hoje' : ''}
                </h3>
                <ul className="space-y-2">{byDay.get(d)!.map(chip)}</ul>
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  );
}
