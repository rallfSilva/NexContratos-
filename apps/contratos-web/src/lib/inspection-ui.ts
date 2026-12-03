import type { InspectionResult, InspectionStatus } from '@nexmind/contracts';

type Tone = 'ok' | 'info' | 'warn' | 'critical' | 'neutral';

/** Fuso usado nas telas (o mesmo da API ao filtrar por período). */
export const TZ = 'America/Sao_Paulo';

export const INSPECTION_STATUS_TONE: Record<InspectionStatus, Tone> = {
  agendada: 'info',
  em_andamento: 'warn',
  concluida: 'ok',
  cancelada: 'neutral',
};

export const INSPECTION_RESULT_TONE: Record<InspectionResult, Tone> = {
  conforme: 'ok',
  conforme_com_ressalvas: 'warn',
  nao_conforme: 'critical',
};

export const CONFORMITY_TONE: Record<string, Tone> = {
  conforme: 'ok',
  nao_conforme: 'critical',
  parcialmente_conforme: 'warn',
  nao_aplicavel: 'neutral',
};

const parts = (d: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>;

/** Data civil de hoje no fuso do órgão (`AAAA-MM-DD`). */
export function todayIso(now = new Date()): string {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Soma dias a uma data civil `AAAA-MM-DD`. */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Instante ISO → valor de `<input type="datetime-local">` no fuso do órgão. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const p = parts(new Date(iso));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Valor de `<input type="datetime-local">` (hora do órgão) → instante ISO com deslocamento.
 * Calcula o deslocamento do fuso naquela data, então continua certo se houver horário de verão.
 */
export function fromLocalInput(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const p = parts(new Date(asUtc));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  const offsetMin = Math.round((shown - asUtc) / 60_000);
  const sign = offsetMin <= 0 ? '-' : '+';
  const abs = Math.abs(offsetMin);
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${off}`;
}

/** "10/12/2026 09:00" no fuso do órgão. */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const p = parts(new Date(iso));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** "09:00" no fuso do órgão. */
export function formatTime(iso: string): string {
  const p = parts(new Date(iso));
  return `${p.hour}:${p.minute}`;
}

/** Data civil (no fuso do órgão) em que o instante cai. */
export function dayOf(iso: string): string {
  return todayIso(new Date(iso));
}

export const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/**
 * Semanas do mês (domingo a sábado) para o calendário; dias de fora do mês entram para completar
 * as semanas, marcados com `inMonth: false`.
 */
export function monthGrid(month: string): { iso: string; inMonth: boolean }[][] {
  const first = `${month}-01`;
  const start = new Date(`${first}T12:00:00Z`);
  const lead = start.getUTCDay();
  const weeks: { iso: string; inMonth: boolean }[][] = [];
  let cursor = addDaysIso(first, -lead);
  do {
    const week = Array.from({ length: 7 }, (_, i) => {
      const iso = addDaysIso(cursor, i);
      return { iso, inMonth: iso.startsWith(month) };
    });
    weeks.push(week);
    cursor = addDaysIso(cursor, 7);
  } while (cursor.startsWith(month));
  return weeks;
}

/** Mês `AAAA-MM` deslocado. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** Último dia do mês `AAAA-MM`. */
export function lastDayOf(month: string): string {
  return addDaysIso(`${shiftMonth(month, 1)}-01`, -1);
}

export const SEVERITY_TONE: Record<string, Tone> = {
  baixa: 'neutral',
  media: 'info',
  alta: 'warn',
  critica: 'critical',
};

export const OCCURRENCE_STATUS_TONE: Record<string, Tone> = {
  aberta: 'warn',
  reaberta: 'warn',
  em_analise: 'info',
  aguardando_manifestacao: 'info',
  em_tratamento: 'info',
  resolvida: 'ok',
  encerrada: 'neutral',
  cancelada: 'neutral',
};

export const ACTION_STATUS_TONE: Record<string, Tone> = {
  pendente: 'warn',
  em_andamento: 'info',
  concluida: 'ok',
  cancelada: 'neutral',
};

export const COMMUNICATION_STATUS_TONE: Record<string, Tone> = {
  rascunho: 'neutral',
  aguardando_aprovacao: 'warn',
  aprovada: 'info',
  enviada: 'info',
  recebida: 'info',
  respondida: 'ok',
  prazo_esgotado: 'critical',
  cancelada: 'neutral',
};

export const MEASUREMENT_STATUS_TONE: Record<string, Tone> = {
  rascunho: 'neutral',
  registrada: 'warn',
  atestada: 'ok',
  devolvida: 'critical',
  cancelada: 'neutral',
};
