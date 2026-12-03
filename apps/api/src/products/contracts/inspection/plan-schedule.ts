import type { Periodicity } from '@nexmind/contracts';

/** Quantas inspeções futuras a aprovação de um plano agenda de uma vez. */
export const MAX_SCHEDULED = 12;

const STEP: Record<Periodicity, { days?: number; months?: number } | null> = {
  unica: null,
  semanal: { days: 7 },
  quinzenal: { days: 14 },
  mensal: { months: 1 },
  bimestral: { months: 2 },
  trimestral: { months: 3 },
  semestral: { months: 6 },
  anual: { months: 12 },
  sob_demanda: null,
};

const parse = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return { y, m, d };
};
const fmt = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Data inicial + k meses, com o dia limitado ao fim do mês (31/01 + 1 mês = 28 ou 29/02). */
function addMonths(iso: string, months: number): string {
  const { y, m, d } = parse(iso);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

function addDays(iso: string, days: number): string {
  const { y, m, d } = parse(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Datas das próximas inspeções do cronograma do plano: a partir do início da versão, só as que
 * ainda não passaram (hoje inclusive), até o fim do plano ou do contrato, no máximo `max`.
 * "Sob demanda" não agenda nada; "única" agenda uma só.
 */
export function scheduleDates(input: {
  periodicity: Periodicity;
  startsOn: string;
  endsOn: string | null;
  contractEndsOn: string;
  today: string;
  max?: number;
}): string[] {
  const max = input.max ?? MAX_SCHEDULED;
  const limit =
    input.endsOn && input.endsOn < input.contractEndsOn ? input.endsOn : input.contractEndsOn;
  if (input.periodicity === 'sob_demanda') return [];
  if (input.periodicity === 'unica') {
    const date = input.startsOn < input.today ? input.today : input.startsOn;
    return date <= limit ? [date] : [];
  }
  const step = STEP[input.periodicity]!;
  const dates: string[] = [];
  for (let k = 0; dates.length < max && k < 2000; k++) {
    const date = step.months
      ? addMonths(input.startsOn, k * step.months)
      : addDays(input.startsOn, k * step.days!);
    if (date > limit) break;
    if (date >= input.today) dates.push(date);
  }
  return dates;
}
