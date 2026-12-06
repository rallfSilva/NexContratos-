import { describe, expect, it } from 'vitest';
import { nextRunAt } from './schedule.js';

const TZ = 'America/Sao_Paulo';

describe('próxima execução do agendamento', () => {
  it('diário: hoje se a hora não passou, senão amanhã (hora de Brasília)', () => {
    expect(
      nextRunAt(
        { frequency: 'diario', hour: 7 },
        new Date('2026-12-06T09:00:00Z'),
        TZ,
      ).toISOString(),
    ).toBe('2026-12-06T10:00:00.000Z');
    expect(
      nextRunAt(
        { frequency: 'diario', hour: 7 },
        new Date('2026-12-06T10:00:00Z'),
        TZ,
      ).toISOString(),
    ).toBe('2026-12-07T10:00:00.000Z');
  });

  it('semanal no dia da semana e mensal no dia do mês', () => {
    // 2026-12-06 é domingo; segunda (1) às 8h
    expect(
      nextRunAt(
        { frequency: 'semanal', hour: 8, weekday: 1 },
        new Date('2026-12-06T12:00:00Z'),
        TZ,
      ).toISOString(),
    ).toBe('2026-12-07T11:00:00.000Z');
    expect(
      nextRunAt(
        { frequency: 'mensal', hour: 6, monthDay: 5 },
        new Date('2026-12-06T12:00:00Z'),
        TZ,
      ).toISOString(),
    ).toBe('2027-01-05T09:00:00.000Z');
  });

  it('personalizado: a cada N dias depois da última execução', () => {
    const last = new Date('2026-12-01T10:00:00Z');
    expect(
      nextRunAt(
        { frequency: 'personalizado', hour: 7, intervalDays: 10 },
        new Date('2026-12-06T12:00:00Z'),
        TZ,
        last,
      ).toISOString(),
    ).toBe('2026-12-11T10:00:00.000Z');
  });
});
