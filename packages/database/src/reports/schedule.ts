/**
 * Próxima execução de um agendamento (fase 10, §11.5), no fuso do órgão. Diário: todo dia na
 * hora; semanal: no dia da semana; mensal: no dia do mês (1 a 28); personalizado: a cada N dias
 * a partir da última execução.
 */
export interface ScheduleTiming {
  frequency: 'diario' | 'semanal' | 'mensal' | 'personalizado';
  hour: number;
  weekday?: number | null;
  monthDay?: number | null;
  intervalDays?: number | null;
}

/** Partes da data e hora locais de um instante no fuso. */
function localParts(at: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    h: Number(parts.hour),
    min: Number(parts.minute),
  };
}

/** Instante UTC da hora local `h` do dia local y-m-d no fuso. */
function atLocal(y: number, m: number, d: number, h: number, tz: string): Date {
  // Começa supondo UTC e corrige pelo deslocamento do fuso naquele instante.
  const guess = new Date(Date.UTC(y, m - 1, d, h));
  const p = localParts(guess, tz);
  const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  return new Date(guess.getTime() - (shown - guess.getTime()));
}

export function nextRunAt(
  s: ScheduleTiming,
  after: Date,
  tz = 'America/Sao_Paulo',
  lastRunAt?: Date | null,
): Date {
  const now = localParts(after, tz);
  if (s.frequency === 'personalizado') {
    const base = lastRunAt ?? null;
    if (base) {
      const b = localParts(base, tz);
      const next = new Date(Date.UTC(b.y, b.m - 1, b.d + (s.intervalDays ?? 1)));
      const at = atLocal(
        next.getUTCFullYear(),
        next.getUTCMonth() + 1,
        next.getUTCDate(),
        s.hour,
        tz,
      );
      if (at > after) return at;
    }
  }
  for (let i = 0; i <= 62; i += 1) {
    const day = new Date(Date.UTC(now.y, now.m - 1, now.d + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    const ok =
      s.frequency === 'diario' || s.frequency === 'personalizado'
        ? true
        : s.frequency === 'semanal'
          ? day.getUTCDay() === s.weekday
          : d === s.monthDay;
    if (!ok) continue;
    const at = atLocal(y, m, d, s.hour, tz);
    if (at > after) return at;
  }
  throw new Error('agendamento sem próxima execução');
}
